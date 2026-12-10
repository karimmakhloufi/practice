// Types pour signalsmith-stretch, qui n'en fournit pas.
// Voir node_modules/signalsmith-stretch/README.md
declare module 'signalsmith-stretch' {
  export type StretchChange = {
    /**
     * Heure du contexte audio à laquelle appliquer le changement (par défaut : maintenant).
     * Attention : programmer un changement efface tous ceux programmés à partir de maintenant,
     * quelle que soit cette heure.
     */
    output?: number
    active?: boolean
    /** Position dans l'audio source, en secondes. */
    input?: number
    rate?: number
    semitones?: number
    tonalityHz?: number
    formantSemitones?: number
    formantCompensation?: boolean
    formantBaseHz?: number
    /** Boucle désactivée si loopStart === loopEnd. */
    loopStart?: number
    loopEnd?: number
  }

  export interface StretchNode extends AudioWorkletNode {
    /** Position courante dans l'audio source, en secondes. */
    inputTime: number
    schedule(change: StretchChange): Promise<unknown>
    start(when?: number): Promise<unknown>
    stop(when?: number): Promise<unknown>
    /** Un tableau par canal, tous de même longueur. Le second argument liste les buffers à transférer. */
    addBuffers(buffers: Float32Array[], transfer?: Transferable[]): Promise<number>
    dropBuffers(toSeconds?: number): Promise<{ start: number; end: number }>
    latency(): Promise<number>
    configure(config: {
      blockMs?: number | null
      intervalMs?: number
      splitComputation?: boolean
      preset?: 'default' | 'cheaper'
    }): Promise<unknown>
    setUpdateInterval(seconds: number, callback?: (inputTime: number) => void): Promise<unknown>
  }

  export default function SignalsmithStretch(
    context: BaseAudioContext,
    options?: AudioWorkletNodeOptions,
  ): Promise<StretchNode>
}
