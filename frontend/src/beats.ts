/**
 * Grille des temps d'un morceau, au tempo éventuellement variable.
 *
 * Un morceau joué sans clic accélère ou ralentit : on garde la position de chaque temps plutôt
 * qu'un tempo unique. Les temps forts (débuts de mesure) tombent tous les `beatsPerBar` temps
 * (4 en 4/4, la signature par défaut), par sections :
 * leur position dans la suite des temps peut changer en cours de morceau (mesure plus courte,
 * temps ajouté ou sauté par la détection).
 *
 * Tous les réglages de la grille sont des fonctions pures qui renvoient une nouvelle grille.
 */

export type BeatGrid = {
  /** Position (s) de chaque temps, croissante. */
  beats: number[]
  /** Index dans beats des temps forts, croissants. */
  downbeats: number[]
  /** Signature : nombre de temps par mesure (4 pour 4/4). */
  beatsPerBar: number
}

export const DEFAULT_BEATS_PER_BAR = 4
/** Signatures proposées (temps par mesure, à la noire). */
export const BEATS_PER_BAR_CHOICES = [2, 3, 4, 5, 6, 7]

const roundMs = (t: number) => Math.round(t * 1000) / 1000
const mod = (a: number, b: number) => ((a % b) + b) % b

/** Index du premier temps à `time` ou après (beats.length s'il n'y en a pas). */
export function beatIndexFrom(beats: number[], time: number): number {
  let lo = 0
  let hi = beats.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (beats[mid] < time) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Index du temps le plus proche de `time` (-1 si la grille est vide). */
export function nearestBeat(beats: number[], time: number): number {
  const i = beatIndexFrom(beats, time)
  if (i === 0) return beats.length > 0 ? 0 : -1
  if (i === beats.length) return i - 1
  return time - beats[i - 1] <= beats[i] - time ? i - 1 : i
}

/** Durée du temps n° i : écart avec le suivant (ou le précédent pour le dernier). */
export function beatPeriod(beats: number[], i: number): number {
  if (beats.length < 2) return 0
  return i + 1 < beats.length ? beats[i + 1] - beats[i] : beats[i] - beats[i - 1]
}

/** Débuts de section : temps forts qui ne tombent pas une mesure après le précédent. */
export function barStarts(downbeats: number[], beatsPerBar: number): number[] {
  return downbeats.filter((d, n) => n === 0 || downbeats[n - 1] !== d - beatsPerBar)
}

/**
 * Temps forts tous les `beatsPerBar` temps, en partant de chaque début de section, jusqu'au début
 * de la suivante. La première section s'étend aussi vers l'arrière. Jamais deux temps forts
 * consécutifs : une mesure d'un seul temps avant une nouvelle section est rattachée à la
 * précédente (qui compte alors un temps de plus). Même calcul que fill_bars de l'API (app/bars.py).
 */
export function fillBars(starts: number[], count: number, beatsPerBar: number): number[] {
  const downbeats: number[] = []
  starts.forEach((start, n) => {
    // Le dernier temps fort d'une section tombe au moins 2 temps avant la suivante.
    const end = n + 1 < starts.length ? starts[n + 1] - 1 : count
    for (let i = n === 0 ? start % beatsPerBar : start; i < end; i += beatsPerBar) downbeats.push(i)
  })
  return downbeats
}

/**
 * Test « ce temps est-il un temps fort ? », y compris pour un index négatif (temps imaginaires
 * avant le premier, utilisés par le décompte) : on prolonge alors la première section.
 */
export function downbeatTest(grid: BeatGrid): (index: number) => boolean {
  const set = new Set(grid.downbeats)
  const first = grid.downbeats[0] ?? 0
  return (i) => (i >= 0 ? set.has(i) : mod(i - first, grid.beatsPerBar) === 0)
}

/** Position du temps fort le plus proche de `time`, ou null s'il n'y en a pas. */
export function nearestDownbeatTime(grid: BeatGrid, time: number): number | null {
  let best: number | null = null
  for (const d of grid.downbeats) {
    const t = grid.beats[d]
    if (best === null || Math.abs(t - time) < Math.abs(best - time)) best = t
  }
  return best
}

/** Position du premier temps fort du morceau (à partir de 0 s), ou null. */
export function firstDownbeatTime(grid: BeatGrid): number | null {
  const d = grid.downbeats.find((i) => grid.beats[i] >= 0)
  return d === undefined ? null : grid.beats[d]
}

/** Tempo moyen sur toute la grille. */
export function meanBpm(beats: number[]): number | null {
  if (beats.length < 2) return null
  return (60 * (beats.length - 1)) / (beats[beats.length - 1] - beats[0])
}

const RANGE_WINDOW = 8

/**
 * Plage de tempo du morceau : tempo moyen sur des fenêtres de 8 temps, du 5e au 95e centile
 * (les extrêmes viennent souvent d'un temps mal placé).
 */
export function tempoRange(beats: number[]): [number, number] | null {
  if (beats.length <= RANGE_WINDOW) return null
  const local: number[] = []
  for (let i = 0; i + RANGE_WINDOW < beats.length; i++) {
    local.push((60 * RANGE_WINDOW) / (beats[i + RANGE_WINDOW] - beats[i]))
  }
  local.sort((a, b) => a - b)
  const at = (q: number) => local[Math.min(local.length - 1, Math.floor(q * local.length))]
  return [at(0.05), at(0.95)]
}

/** Deux grilles identiques ? */
export function sameGrid(a: BeatGrid | null, b: BeatGrid | null): boolean {
  if (a === null || b === null) return a === b
  return (
    a.beatsPerBar === b.beatsPerBar &&
    a.beats.length === b.beats.length &&
    a.downbeats.length === b.downbeats.length &&
    a.beats.every((t, i) => t === b.beats[i]) &&
    a.downbeats.every((d, i) => d === b.downbeats[i])
  )
}

/** Toute la grille décalée (s). */
export function shiftGrid(grid: BeatGrid, seconds: number): BeatGrid {
  return { ...grid, beats: grid.beats.map((t) => roundMs(t + seconds)) }
}

/**
 * Le temps le plus proche de `time` devient un temps fort, dans sa section seulement : les
 * mesures de cette section sont recalées, les autres sections ne bougent pas.
 */
export function downbeatAt(grid: BeatGrid, time: number): BeatGrid {
  const i = nearestBeat(grid.beats, time)
  if (i < 0) return grid
  const bar = grid.beatsPerBar
  const starts = barStarts(grid.downbeats, bar)
  if (starts.length === 0) return { ...grid, downbeats: fillBars([i], grid.beats.length, bar) }

  // Section qui contient le temps (avant le premier début : la première, qui s'étend en arrière).
  let n = 0
  while (n + 1 < starts.length && starts[n + 1] <= i) n++
  // Nouveau début : au plus près de l'ancien, sans empiéter sur la section précédente.
  const lower = Math.max(starts[n] - (bar - 1), n > 0 ? starts[n - 1] + 1 : 0)
  const start = lower + mod(i - lower, bar)
  const next = starts.with(n, start)
  return { ...grid, downbeats: fillBars(next, grid.beats.length, bar) }
}

/** Un temps sur deux (tempo détecté deux fois trop rapide). Chaque section garde son premier temps fort. */
export function halveGrid(grid: BeatGrid): BeatGrid {
  const starts = barStarts(grid.downbeats, grid.beatsPerBar)
  const sectionStart = (i: number) => {
    let start = starts[0] ?? 0
    for (const s of starts) if (s <= i) start = s
    return start
  }
  const newIndex = new Map<number, number>()
  const beats: number[] = []
  grid.beats.forEach((t, i) => {
    if (mod(i - sectionStart(i), 2) !== 0) return
    newIndex.set(i, beats.length)
    beats.push(t)
  })
  const newStarts = starts.map((s) => newIndex.get(s) ?? 0)
  return { ...grid, beats, downbeats: fillBars(newStarts, beats.length, grid.beatsPerBar) }
}

/** Un temps ajouté au milieu de chaque temps (tempo détecté deux fois trop lent). */
export function doubleGrid(grid: BeatGrid): BeatGrid {
  const beats: number[] = []
  grid.beats.forEach((t, i) => {
    beats.push(t)
    if (i + 1 < grid.beats.length) beats.push(roundMs((t + grid.beats[i + 1]) / 2))
  })
  const starts = barStarts(grid.downbeats, grid.beatsPerBar).map((s) => 2 * s)
  return { ...grid, beats, downbeats: fillBars(starts, beats.length, grid.beatsPerBar) }
}

/**
 * Grille à tempo fixe jusqu'à `duration`, calée sur le premier temps fort de la grille actuelle
 * (tempo saisi, tapé, ou ajusté à ±1).
 */
export function fixedGrid(grid: BeatGrid | null, bpm: number, duration: number, beatsPerBar: number): BeatGrid {
  const period = 60 / bpm
  const anchor = (grid && (firstDownbeatTime(grid) ?? grid.beats[0])) ?? 0
  const before = Math.floor(anchor / period + 1e-9)
  const start = anchor - before * period
  const beats: number[] = []
  for (let t = start; t <= duration; t = start + beats.length * period) beats.push(roundMs(t))
  return { beats, downbeats: fillBars([before], beats.length, beatsPerBar), beatsPerBar }
}
