import type { Section } from './api'
import { nearestBeat } from './beats'

/** Noms proposés : le premier qui n'est pas encore pris sert de nom par défaut. */
export const SUGGESTED_NAMES = [
  'Intro',
  'Couplet 1',
  'Pré-refrain 1',
  'Refrain 1',
  'Couplet 2',
  'Pré-refrain 2',
  'Refrain 2',
  'Bridge',
  'Solo',
  'Couplet 3',
  'Refrain 3',
  'Outro',
]

// Deux sections à moins de 10 ms l'une de l'autre commencent au même endroit.
const SAME_START_S = 0.01

/** Nom par défaut d'une nouvelle section, selon les noms déjà pris. */
export function nextSectionName(sections: Section[]): string {
  const taken = new Set(sections.map((s) => s.name))
  return SUGGESTED_NAMES.find((name) => !taken.has(name)) ?? `Section ${sections.length + 1}`
}

/** Index de la section qui contient `time` (-1 avant la première). */
export function sectionAt(sections: Section[], time: number): number {
  let current = -1
  sections.forEach((s, i) => {
    if (s.start <= time + SAME_START_S) current = i
  })
  return current
}

/** Index de la section qui commence à `start`, ou -1. */
export function sectionStartingAt(sections: Section[], start: number): number {
  return sections.findIndex((s) => Math.abs(s.start - start) < SAME_START_S)
}

export const sortSections = (sections: Section[]) => [...sections].sort((a, b) => a.start - b.start)

// Une section à moins de 2 ms d'un temps est posée dessus (les débuts sont arrondis à la ms).
const ON_BEAT_S = 0.002

/**
 * Sections après un changement de grille : une section posée sur un temps le suit. Si la grille
 * garde le même nombre de temps (décalage, temps fort ici), c'est le même temps ; sinon (×2, ÷2,
 * tempo fixe, nouvelle détection), le temps le plus proche de la nouvelle grille. Une section qui
 * n'est pas sur un temps ne bouge pas. Même calcul que follow_beats de l'API (app/sections.py).
 * Renvoie le même tableau si rien ne change.
 */
export function followGrid(sections: Section[], old: number[], next: number[]): Section[] {
  if (sections.length === 0 || old.length === 0 || next.length === 0) return sections
  let changed = false
  const moved = sections.map((section) => {
    const i = nearestBeat(old, section.start)
    if (Math.abs(old[i] - section.start) > ON_BEAT_S) return section
    const start = old.length === next.length ? next[i] : next[nearestBeat(next, section.start)]
    if (start === section.start) return section
    changed = true
    return { ...section, start: Math.max(0, start) }
  })
  return changed ? sortSections(moved) : sections
}
