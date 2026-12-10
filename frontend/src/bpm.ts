import { useRef } from 'react'

export const MIN_BPM = 30
export const MAX_BPM = 300

/** Nouvelle valeur, fonction de la valeur courante, ou null pour revenir au tempo détecté. */
export type BpmChange = number | null | ((current: number) => number)

const TAP_RESET_MS = 2000
const TAP_MAX = 8

export function clampBpm(value: number): number {
  return Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, value)) * 10) / 10
}

export function formatBpm(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

/** Tap tempo : renvoie une fonction à appeler à chaque tape, qui donne le tempo dès 3 tapes. */
export function useTapTempo(onBpm: (bpm: number) => void): () => void {
  const taps = useRef<number[]>([])
  return () => {
    const now = performance.now()
    const last = taps.current.at(-1)
    if (last !== undefined && now - last > TAP_RESET_MS) taps.current = []
    taps.current = [...taps.current, now].slice(-TAP_MAX)
    if (taps.current.length < 3) return
    const span = taps.current[taps.current.length - 1] - taps.current[0]
    onBpm(clampBpm(60000 / (span / (taps.current.length - 1))))
  }
}
