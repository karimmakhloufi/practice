import SignalsmithStretch, { type StretchNode } from 'signalsmith-stretch'
import { beatIndexFrom, beatPeriod, downbeatTest, nearestBeat, type BeatGrid } from '../beats'
import { detectDrumsStart } from './drums'

export type StemSource = {
  name: string
  url: string
}

export type CountIn = {
  /** Nombre de clics avant la reprise. */
  beats: number
  /** Grille des temps : la lecture reprend sur un de ses temps, les clics suivent son tempo. */
  grid: BeatGrid
}

/** Grille suivie par le métronome, avec son test des temps forts. */
type Metronome = { beats: number[]; isDownbeat: (index: number) => boolean; withDrums: boolean }

type TimeListener = (time: number) => void
/** Numéro du clic en cours (1, 2, 3…), ou null quand le décompte est fini ou annulé. */
type CountInListener = (beat: number | null) => void

const SAMPLE_RATE = 44100
const TIME_UPDATE_S = 0.05
const GAIN_SMOOTHING_S = 0.015
// Marge avant le premier clic, pour que tout soit programmé à temps sur l'horloge audio.
const SCHEDULE_AHEAD_S = 0.15
// Avance du silence du décompte sur l'heure courante (plus d'un bloc audio de 128 échantillons).
const SILENCE_BACKDATE_S = 0.01
const CLICK_VOLUME = 0.5
// Métronome : clics programmés à l'avance sur l'horloge audio, par petites fenêtres.
const METRONOME_LOOKAHEAD_S = 0.2
const METRONOME_TICK_MS = 25
// Le temps où la batterie entre n'est pas cliqué : sa détection peut tomber un peu après le coup.
const DRUMS_MARGIN_S = 0.1
const DRUMS_STEM = 'drums'

/** Correspondance entre l'horloge audio et la position dans le morceau pendant la lecture. */
type Timeline = {
  /** Heure du contexte audio à laquelle la position « input » est entendue. */
  ctx: number
  input: number
  rate: number
}

type ScheduledClick = { osc: OscillatorNode; when: number }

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
  /**
   * Arrivée de la batterie (s) : le métronome s'arrête là. null : pas de piste batterie (pistes
   * non séparées) ou piste vide, le métronome joue alors tout le morceau.
   */
  readonly drumsStart: number | null

  private readonly ctx: AudioContext
  private readonly node: StretchNode
  private readonly gains: Map<string, GainNode>
  private readonly listeners = new Set<TimeListener>()
  private readonly endListeners = new Set<() => void>()
  private readonly countInListeners = new Set<CountInListener>()
  private readonly clickOut: GainNode
  private readonly metronomeOut: GainNode

  // Décompte en cours : clics programmés, minuteurs de l'affichage, heure de reprise de la musique.
  private countInClicks: OscillatorNode[] = []
  private countInTimers: number[] = []
  private musicStartsAt: number | null = null

  // Métronome : grille suivie (null : coupé), clics déjà programmés, fin de la fenêtre programmée.
  private metronome: Metronome | null = null
  private metronomeClicks: ScheduledClick[] = []
  private metronomeUntil = 0
  private metronomeTimer: number | undefined
  private timeline: Timeline | null = null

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
    drumsStart: number | null,
  ) {
    this.ctx = ctx
    this.node = node
    this.gains = gains
    this.duration = duration
    this.drumsStart = drumsStart
    this.stemNames = [...gains.keys()]

    // Les clics du décompte ne passent pas par le mixer ni par le ralenti.
    this.clickOut = ctx.createGain()
    this.clickOut.gain.value = CLICK_VOLUME
    this.clickOut.connect(ctx.destination)
    this.metronomeOut = ctx.createGain()
    this.metronomeOut.gain.value = CLICK_VOLUME
    this.metronomeOut.connect(ctx.destination)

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
      // Avant le transfert, qui rend les données illisibles ici.
      const drumsIndex = sources.findIndex((source) => source.name === DRUMS_STEM)
      const drumsStart =
        drumsIndex === -1 ? null : detectDrumsStart(padded[2 * drumsIndex], padded[2 * drumsIndex + 1], ctx.sampleRate)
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

      return new MixerEngine(ctx, node, gains, length / ctx.sampleRate, drumsStart)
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

    const gridBeats = countIn?.grid.beats ?? []
    if (!countIn || countIn.beats <= 0 || gridBeats.length < 2) {
      const now = this.ctx.currentTime
      void this.node.schedule({ active: true, input: start, rate: this.rate, semitones: this.semitones, output: now })
      this.setTimeline({ ctx: now, input: start, rate: this.rate })
      this.emitTime(start)
      return
    }

    // Reprise sur le temps de la grille le plus proche, pour que la musique tombe sur le temps
    // qui suit le dernier clic. Avant le premier temps (silence de début), c'est le premier temps.
    // Les clics suivent le tempo local de la grille, qui peut varier au fil du morceau.
    const k = Math.max(nearestBeat(gridBeats, start), beatIndexFrom(gridBeats, 0))
    const musicStart = Math.min(gridBeats[k], this.duration)
    const isDownbeat = downbeatTest(countIn.grid)

    const interval = beatPeriod(gridBeats, k) / this.rate
    const firstClick = this.ctx.currentTime + SCHEDULE_AHEAD_S
    const musicAt = firstClick + countIn.beats * interval
    for (let i = 0; i < countIn.beats; i++) {
      // Accent sur les temps forts de la grille (le premier temps du morceau en est un).
      const accent = isDownbeat(k - countIn.beats + i)
      this.countInClicks.push(this.scheduleClick(firstClick + i * interval, accent))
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

    // Silence pendant le décompte, même si la musique jouait encore (section lancée en pleine
    // lecture). Signalsmith Stretch efface tout changement programmé à partir de maintenant quand
    // on en programme un nouveau : un silence daté de maintenant serait effacé par la reprise
    // programmée juste après, et la musique continuerait. Il est donc daté d'un peu avant.
    void this.node.schedule({ active: false, output: this.ctx.currentTime - SILENCE_BACKDATE_S })
    void this.node.schedule({
      active: true,
      input: musicStart,
      rate: this.rate,
      semitones: this.semitones,
      output: musicAt,
    })
    this.setTimeline({ ctx: musicAt, input: musicStart, rate: this.rate })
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
    this.setTimeline(null)
    this.emitTime(this.position)
  }

  async toggle(countIn?: CountIn): Promise<void> {
    if (this.playing) this.pause()
    else await this.play(countIn)
  }

  seek(time: number): void {
    if (this.disposed) return
    this.position = Math.min(Math.max(0, time), this.duration)
    if (this.playing) {
      const at = this.changeTime()
      void this.node.schedule({ input: this.position, output: at })
      this.setTimeline({ ctx: at, input: this.position, rate: this.rate })
    }
    this.emitTime(this.position)
  }

  setRate(rate: number): void {
    this.rate = rate
    if (this.disposed) return
    const at = this.changeTime()
    const timeline = this.timeline
    if (!timeline) {
      void this.node.schedule({ rate, output: at })
      return
    }
    // Position explicite : le moteur de ralenti et le métronome repartent du même point.
    const input = timeline.input + (at - timeline.ctx) * timeline.rate
    void this.node.schedule({ rate, input, output: at })
    this.setTimeline({ ctx: at, input, rate })
  }

  setSemitones(semitones: number): void {
    this.semitones = semitones
    if (!this.disposed) void this.node.schedule({ semitones, output: this.changeTime() })
  }

  /**
   * Métronome calé sur la grille des temps (null : coupé). Sans withDrums, il s'arrête à l'arrivée
   * de la batterie (drumsStart) ; il joue tout le morceau si elle est inconnue.
   */
  setMetronome(grid: BeatGrid | null, withDrums = false): void {
    if (this.disposed) return
    this.metronome =
      grid && grid.beats.length > 0 ? { beats: grid.beats, isDownbeat: downbeatTest(grid), withDrums } : null
    this.restartMetronome()
  }

  setMetronomeVolume(value: number): void {
    if (this.disposed) return
    this.metronomeOut.gain.setTargetAtTime(value * CLICK_VOLUME, this.ctx.currentTime, GAIN_SMOOTHING_S)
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
    this.setTimeline(null)
    this.listeners.clear()
    this.endListeners.clear()
    this.countInListeners.clear()
    this.node.disconnect()
    await this.ctx.close()
  }

  /**
   * Heure à laquelle appliquer un changement de lecture. Pendant un décompte, c'est la reprise de la
   * musique : un changement programmé plus tôt remplacerait la reprise et lancerait la musique tout de suite.
   */
  private changeTime(): number {
    return Math.max(this.ctx.currentTime, this.musicStartsAt ?? 0)
  }

  private setTimeline(timeline: Timeline | null): void {
    this.timeline = timeline
    this.restartMetronome()
  }

  /** Annule les clics à venir et reprogramme le métronome à partir de maintenant. */
  private restartMetronome(): void {
    const now = this.ctx.currentTime
    this.metronomeClicks = this.metronomeClicks.filter(({ osc, when }) => {
      if (when <= now) return true
      stopOscillator(osc)
      return false
    })
    this.metronomeUntil = now

    const running = this.timeline !== null && this.metronome !== null
    if (running && this.metronomeTimer === undefined) {
      this.metronomeTimer = window.setInterval(() => this.scheduleMetronome(), METRONOME_TICK_MS)
    } else if (!running && this.metronomeTimer !== undefined) {
      window.clearInterval(this.metronomeTimer)
      this.metronomeTimer = undefined
    }
    if (running) this.scheduleMetronome()
  }

  /** Programme les clics des temps qui tombent dans la prochaine fenêtre. */
  private scheduleMetronome(): void {
    const timeline = this.timeline
    const grid = this.metronome
    if (!timeline || !grid || timeline.rate <= 0) return

    const now = this.ctx.currentTime
    // Jamais dans le passé : un temps manqué (onglet ralenti) est sauté plutôt que joué en retard.
    const from = Math.max(this.metronomeUntil, timeline.ctx, now)
    const to = now + METRONOME_LOOKAHEAD_S
    if (to <= from) return
    this.metronomeUntil = to
    this.metronomeClicks = this.metronomeClicks.filter(({ when }) => when > now - 0.1)

    const inputAt = (t: number) => timeline.input + (t - timeline.ctx) * timeline.rate
    // Au début de la lecture, la position tombe souvent pile sur un temps : une petite tolérance
    // évite qu'une erreur d'arrondi le fasse sauter. Ensuite, les fenêtres se suivent sans chevauchement.
    const inputFrom = inputAt(from) - (from === timeline.ctx ? 1e-6 : 0)
    const inputTo = inputAt(to)
    const stopAtDrums = this.drumsStart !== null && !grid.withDrums
    const end = Math.min(this.duration, stopAtDrums ? this.drumsStart! - DRUMS_MARGIN_S : Infinity)
    for (let k = beatIndexFrom(grid.beats, inputFrom); k < grid.beats.length; k++) {
      const beat = grid.beats[k]
      if (beat >= inputTo || beat > end) break
      const when = timeline.ctx + (beat - timeline.input) / timeline.rate
      this.metronomeClicks.push({ osc: this.scheduleClick(when, grid.isDownbeat(k), this.metronomeOut), when })
    }
  }

  private scheduleClick(when: number, accent: boolean, output: AudioNode = this.clickOut): OscillatorNode {
    const osc = this.ctx.createOscillator()
    osc.frequency.value = accent ? 1600 : 1000
    const envelope = this.ctx.createGain()
    envelope.gain.setValueAtTime(0, when)
    envelope.gain.linearRampToValueAtTime(accent ? 1 : 0.7, when + 0.002)
    envelope.gain.exponentialRampToValueAtTime(0.001, when + 0.06)
    osc.connect(envelope).connect(output)
    osc.start(when)
    osc.stop(when + 0.07)
    return osc
  }

  private cancelCountIn(): void {
    if (this.musicStartsAt === null) return
    this.countInTimers.forEach((timer) => window.clearTimeout(timer))
    // stop() avant l'heure de départ : le clic ne sera jamais joué.
    this.countInClicks.forEach(stopOscillator)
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

function stopOscillator(osc: OscillatorNode): void {
  try {
    osc.stop()
  } catch {
    // Déjà arrêté : rien à faire.
  }
}
