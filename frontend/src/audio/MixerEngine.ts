import SignalsmithStretch, { type StretchNode } from 'signalsmith-stretch'

export type StemSource = {
  name: string
  url: string
}

export type CountIn = {
  /** Nombre de clics avant la reprise. */
  beats: number
  bpm: number
  /** Position du premier temps de la grille (s) : la lecture reprend sur un temps. */
  beatOffset: number
}

type TimeListener = (time: number) => void
/** Numéro du clic en cours (1, 2, 3…), ou null quand le décompte est fini ou annulé. */
type CountInListener = (beat: number | null) => void

const SAMPLE_RATE = 44100
const TIME_UPDATE_S = 0.05
const GAIN_SMOOTHING_S = 0.015
// Marge avant le premier clic, pour que tout soit programmé à temps sur l'horloge audio.
const SCHEDULE_AHEAD_S = 0.15
const CLICK_VOLUME = 0.5

/**
 * Moteur de lecture multipiste.
 *
 * Toutes les pistes (stéréo) sont chargées dans UN SEUL nœud Signalsmith Stretch à 2 × N canaux :
 * elles sont ralenties et transposées ensemble, donc restent synchronisées à l'échantillon près. Le signal est ensuite redécoupé piste par piste pour
 * appliquer un volume à chacune, puis remixé en stéréo.
 *
 *   [Stretch 2N canaux] → [Splitter] → (L,R) piste 1 → [Gain] ┐
 *                                    → (L,R) piste 2 → [Gain] ├→ [Master] → sortie
 *                                    → …                      ┘
 *
 * Mémoire : l'audio est décodé en entier (environ 85 Mo par piste pour 4 minutes).
 */
export class MixerEngine {
  readonly duration: number
  readonly stemNames: string[]

  private readonly ctx: AudioContext
  private readonly node: StretchNode
  private readonly gains: Map<string, GainNode>
  private readonly listeners = new Set<TimeListener>()
  private readonly endListeners = new Set<() => void>()
  private readonly countInListeners = new Set<CountInListener>()
  private readonly clickOut: GainNode

  // Décompte en cours : clics programmés, minuteurs de l'affichage, heure de reprise de la musique.
  private countInClicks: OscillatorNode[] = []
  private countInTimers: number[] = []
  private musicStartsAt: number | null = null

  private playing = false
  private position = 0
  private rate = 1
  private semitones = 0
  private disposed = false

  private constructor(
    ctx: AudioContext,
    node: StretchNode,
    gains: Map<string, GainNode>,
    duration: number,
  ) {
    this.ctx = ctx
    this.node = node
    this.gains = gains
    this.duration = duration
    this.stemNames = [...gains.keys()]

    // Les clics du décompte ne passent pas par le mixer ni par le ralenti.
    this.clickOut = ctx.createGain()
    this.clickOut.gain.value = CLICK_VOLUME
    this.clickOut.connect(ctx.destination)

    void node.setUpdateInterval(TIME_UPDATE_S, (time) => this.onNodeTime(time))
  }

  /** Télécharge et décode toutes les pistes, puis prépare le graphe audio. */
  static async load(
    sources: StemSource[],
    options: { signal?: AbortSignal; onProgress?: (loaded: number, total: number) => void } = {},
  ): Promise<MixerEngine> {
    const { signal, onProgress } = options
    const ctx = new AudioContext({ sampleRate: SAMPLE_RATE })
    try {
      // Décodage piste par piste pour limiter le pic de mémoire.
      const channels: Float32Array[] = []
      onProgress?.(0, sources.length)
      for (const [i, source] of sources.entries()) {
        const response = await fetch(source.url, { signal })
        if (!response.ok) throw new Error(`Piste « ${source.name} » introuvable (${response.status})`)
        const audio = await ctx.decodeAudioData(await response.arrayBuffer())
        const left = audio.getChannelData(0).slice()
        const right = audio.numberOfChannels > 1 ? audio.getChannelData(1).slice() : left.slice()
        channels.push(left, right)
        onProgress?.(i + 1, sources.length)
      }
      signal?.throwIfAborted()

      // Toutes les pistes doivent avoir la même longueur.
      const length = Math.max(...channels.map((c) => c.length))
      const padded = channels.map((c) => {
        if (c.length === length) return c
        const out = new Float32Array(length)
        out.set(c)
        return out
      })

      const node = await SignalsmithStretch(ctx, {
        // Une entrée laissée non connectée : avec 0 entrée, la bibliothèque plante pendant la pause.
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [padded.length],
      })
      // Transfert (sans copie) des données vers le thread audio.
      await node.addBuffers(
        padded,
        padded.map((c) => c.buffer),
      )
      signal?.throwIfAborted()

      const splitter = ctx.createChannelSplitter(padded.length)
      const master = ctx.createGain()
      node.connect(splitter)
      master.connect(ctx.destination)

      const gains = new Map<string, GainNode>()
      sources.forEach((source, i) => {
        const stereo = ctx.createChannelMerger(2)
        splitter.connect(stereo, 2 * i, 0)
        splitter.connect(stereo, 2 * i + 1, 1)
        const gain = ctx.createGain()
        stereo.connect(gain)
        gain.connect(master)
        gains.set(source.name, gain)
      })

      return new MixerEngine(ctx, node, gains, length / ctx.sampleRate)
    } catch (error) {
      void ctx.close()
      throw error
    }
  }

  get isPlaying(): boolean {
    return this.playing
  }

  get currentTime(): number {
    return this.position
  }

  onTime(listener: TimeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onEnded(listener: () => void): () => void {
    this.endListeners.add(listener)
    return () => this.endListeners.delete(listener)
  }

  onCountIn(listener: CountInListener): () => void {
    this.countInListeners.add(listener)
    return () => this.countInListeners.delete(listener)
  }

  /**
   * Lance la lecture, éventuellement après un décompte.
   *
   * Avec décompte, la lecture reprend sur le temps de la grille le plus proche de la position
   * courante, pour que les clics tombent en rythme avec la musique. Les clics suivent le tempo
   * réellement entendu, donc la vitesse de lecture.
   */
  async play(countIn?: CountIn): Promise<void> {
    if (this.disposed || this.playing) return
    if (this.ctx.state === 'suspended') await this.ctx.resume()

    let start = this.position
    if (start >= this.duration - 0.01) start = 0
    this.position = start
    this.playing = true

    if (!countIn || countIn.beats <= 0 || countIn.bpm <= 0) {
      void this.node.schedule({ active: true, input: start, rate: this.rate, semitones: this.semitones })
      this.emitTime(start)
      return
    }

    // Reprise sur le temps de la grille le plus proche, pour que la musique tombe sur le temps
    // qui suit le dernier clic. Au tout début du morceau, c'est le premier temps.
    const beatSeconds = 60 / countIn.bpm
    const k = Math.round((start - countIn.beatOffset) / beatSeconds)
    const musicStart = Math.min(countIn.beatOffset + k * beatSeconds, this.duration)

    const interval = beatSeconds / this.rate
    const firstClick = this.ctx.currentTime + SCHEDULE_AHEAD_S
    const musicAt = firstClick + countIn.beats * interval
    for (let i = 0; i < countIn.beats; i++) {
      this.scheduleClick(firstClick + i * interval, i % 4 === 0)
      this.countInTimers.push(
        window.setTimeout(() => this.emitCountIn(i + 1), (firstClick + i * interval - this.ctx.currentTime) * 1000),
      )
    }
    this.countInTimers.push(
      window.setTimeout(() => {
        this.musicStartsAt = null
        this.countInClicks = []
        this.countInTimers = []
        this.emitCountIn(null)
      }, (musicAt - this.ctx.currentTime) * 1000),
    )
    this.musicStartsAt = musicAt

    void this.node.schedule({
      active: true,
      input: musicStart,
      rate: this.rate,
      semitones: this.semitones,
      output: musicAt,
    })
    this.emitTime(start)
  }

  pause(): void {
    if (this.disposed || !this.playing) return
    const counting = this.musicStartsAt !== null && this.ctx.currentTime < this.musicStartsAt
    this.cancelCountIn()
    // Pendant le décompte, la musique n'a pas commencé : on garde la position de départ.
    if (!counting) this.position = Math.min(Math.max(0, this.node.inputTime), this.duration)
    this.playing = false
    void this.node.schedule({ active: false })
    this.emitTime(this.position)
  }

  async toggle(countIn?: CountIn): Promise<void> {
    if (this.playing) this.pause()
    else await this.play(countIn)
  }

  seek(time: number): void {
    if (this.disposed) return
    this.position = Math.min(Math.max(0, time), this.duration)
    if (this.playing) void this.node.schedule({ input: this.position })
    this.emitTime(this.position)
  }

  setRate(rate: number): void {
    this.rate = rate
    if (!this.disposed) void this.node.schedule({ rate })
  }

  setSemitones(semitones: number): void {
    this.semitones = semitones
    if (!this.disposed) void this.node.schedule({ semitones })
  }

  setStemGain(name: string, value: number): void {
    const gain = this.gains.get(name)
    if (!gain || this.disposed) return
    gain.gain.setTargetAtTime(value, this.ctx.currentTime, GAIN_SMOOTHING_S)
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.playing = false
    this.cancelCountIn()
    this.listeners.clear()
    this.endListeners.clear()
    this.countInListeners.clear()
    this.node.disconnect()
    await this.ctx.close()
  }

  private scheduleClick(when: number, accent: boolean): void {
    const osc = this.ctx.createOscillator()
    osc.frequency.value = accent ? 1600 : 1000
    const envelope = this.ctx.createGain()
    envelope.gain.setValueAtTime(0, when)
    envelope.gain.linearRampToValueAtTime(accent ? 1 : 0.7, when + 0.002)
    envelope.gain.exponentialRampToValueAtTime(0.001, when + 0.06)
    osc.connect(envelope).connect(this.clickOut)
    osc.start(when)
    osc.stop(when + 0.07)
    this.countInClicks.push(osc)
  }

  private cancelCountIn(): void {
    if (this.musicStartsAt === null) return
    this.countInTimers.forEach((timer) => window.clearTimeout(timer))
    // stop() avant l'heure de départ : le clic ne sera jamais joué.
    this.countInClicks.forEach((osc) => {
      try {
        osc.stop()
      } catch {
        // Déjà arrêté : rien à faire.
      }
    })
    this.countInTimers = []
    this.countInClicks = []
    this.musicStartsAt = null
    this.emitCountIn(null)
  }

  private emitCountIn(beat: number | null): void {
    this.countInListeners.forEach((listener) => listener(beat))
  }

  private onNodeTime(time: number): void {
    if (!this.playing) return
    if (time >= this.duration) {
      this.pause()
      this.position = this.duration
      this.emitTime(this.duration)
      this.endListeners.forEach((listener) => listener())
      return
    }
    // Juste après un décompte, la position peut être légèrement négative (avant le début).
    this.position = Math.max(0, time)
    this.emitTime(this.position)
  }

  private emitTime(time: number): void {
    this.listeners.forEach((listener) => listener(time))
  }
}
