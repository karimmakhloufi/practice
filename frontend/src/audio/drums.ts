/**
 * Arrivée de la batterie, repérée sur la piste « drums » séparée par Demucs.
 *
 * On mesure le niveau de la piste par fenêtres de 50 ms. La piste contient souvent un peu de
 * bruit avant l'entrée de la batterie (restes de la séparation) : le seuil est donc relatif aux
 * passages forts de la piste, et il faut plusieurs coups rapprochés pour compter une entrée.
 */

const WINDOW_S = 0.05
// Niveau de référence : passages forts de la piste (95e centile des fenêtres).
const REFERENCE_PERCENTILE = 0.95
// Seuil d'un coup : 12 dB sous le niveau de référence.
const HIT_RATIO = 0.25
// Piste presque vide (environ -60 dB) : pas de batterie dans le morceau.
const SILENT_REFERENCE = 1e-3
// Entrée : au moins 4 coups dans les 2 secondes qui suivent.
const CONFIRM_WINDOWS = Math.round(2 / WINDOW_S)
const CONFIRM_HITS = 4

/** Position (s) de l'arrivée de la batterie, ou null si la piste est vide. */
export function detectDrumsStart(left: Float32Array, right: Float32Array, sampleRate: number): number | null {
  const size = Math.max(1, Math.round(WINDOW_S * sampleRate))
  const count = Math.floor(left.length / size)
  if (count === 0) return null

  const levels = new Float32Array(count)
  for (let w = 0; w < count; w++) {
    let sum = 0
    for (let i = w * size; i < (w + 1) * size; i++) sum += left[i] * left[i] + right[i] * right[i]
    levels[w] = Math.sqrt(sum / (2 * size))
  }

  const sorted = levels.slice().sort()
  const reference = sorted[Math.min(count - 1, Math.floor(REFERENCE_PERCENTILE * count))]
  if (reference < SILENT_REFERENCE) return null
  const threshold = reference * HIT_RATIO

  for (let w = 0; w < count; w++) {
    if (levels[w] < threshold) continue
    let hits = 0
    for (let k = w; k < Math.min(count, w + CONFIRM_WINDOWS); k++) if (levels[k] >= threshold) hits++
    if (hits >= CONFIRM_HITS) return w * WINDOW_S
  }
  return null
}
