export type StemState = {
  enabled: boolean
  solo: boolean
  volume: number
}

export type StemsState = Record<string, StemState>

/** Nom de la piste qui contient le morceau complet, quand les pistes ne sont pas encore séparées. */
export const ORIGINAL_STEM = 'original'

// Ordre d'affichage et libellés. L'ordre détermine aussi les raccourcis 1 à 6.
const STEM_ORDER = ['guitar', 'vocals', 'bass', 'drums', 'piano', 'other', ORIGINAL_STEM]

const STEM_LABELS: Record<string, string> = {
  guitar: 'Guitare',
  vocals: 'Chant',
  bass: 'Basse',
  drums: 'Batterie',
  piano: 'Piano',
  other: 'Autres',
  [ORIGINAL_STEM]: 'Morceau original',
}

export function stemLabel(name: string): string {
  return STEM_LABELS[name] ?? name
}

export function sortStems(names: string[]): string[] {
  const rank = (name: string) => {
    const i = STEM_ORDER.indexOf(name)
    return i === -1 ? STEM_ORDER.length : i
  }
  return [...names].sort((a, b) => rank(a) - rank(b))
}

export type Preset = 'backing' | 'all' | 'guitar-only'

/** État initial : le backing track, c'est-à-dire tout sauf la guitare. */
export function initialStems(names: string[]): StemsState {
  return applyPreset(names, 'backing')
}

export function applyPreset(names: string[], preset: Preset): StemsState {
  const state: StemsState = {}
  for (const name of names) {
    let enabled = true
    if (preset === 'backing') enabled = name !== 'guitar'
    if (preset === 'guitar-only') enabled = name === 'guitar' || name === ORIGINAL_STEM
    state[name] = { enabled, solo: false, volume: 1 }
  }
  return state
}

/** Volume réellement appliqué : si au moins une piste est en solo, seules celles-ci jouent. */
export function effectiveGain(stems: StemsState, name: string): number {
  const stem = stems[name]
  if (!stem) return 0
  const anySolo = Object.values(stems).some((s) => s.solo)
  if (anySolo) return stem.solo ? stem.volume : 0
  return stem.enabled ? stem.volume : 0
}
