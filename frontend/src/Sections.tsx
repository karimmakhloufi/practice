import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { Section, TempoStatus } from './api'
import { formatTime } from './format'
import { sectionAt, SUGGESTED_NAMES } from './sectionList'

const NAMES_LIST_ID = 'section-names'
const MARKER_COLOR = 'rgba(232, 163, 61, 0.95)'

type MarkersProps = {
  /** Élément de wavesurfer qui porte la forme d'onde (sa largeur suit le zoom). */
  wrapper: HTMLElement
  duration: number
  sections: Section[]
}

/**
 * Repères des sections sur la forme d'onde : un trait et le nom en haut. Rendu dans le shadow DOM
 * de wavesurfer, d'où les styles en ligne.
 */
export function SectionMarkers({ wrapper, duration, sections }: MarkersProps) {
  if (duration <= 0) return null
  return createPortal(
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 4 }} aria-hidden="true">
      {sections.map((section, i) => (
        <div
          key={i}
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: `${(section.start / duration) * 100}%`,
            borderLeft: `2px solid ${MARKER_COLOR}`,
          }}
        >
          <span
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              padding: '1px 5px',
              background: MARKER_COLOR,
              color: '#1a1206',
              font: '600 11px system-ui, sans-serif',
              whiteSpace: 'nowrap',
              borderRadius: '0 0 4px 0',
            }}
          >
            {section.name}
          </span>
        </div>
      ))}
    </div>,
    wrapper,
  )
}

type Props = {
  sections: Section[]
  currentTime: number
  /** Ajoute une section à la position de lecture (ou reprend celle qui y commence déjà). */
  onAdd: () => { index: number; name: string } | null
  onRename: (index: number, name: string) => void
  /** Déplace la section à la position de lecture, avec son nom (éventuellement modifié). */
  onMoveHere: (index: number, name: string) => void
  onDelete: (index: number) => void
  /** Lance la lecture au début de la section (après le décompte s'il est activé). */
  onPlay: (index: number) => void
  disabled: boolean
  /** Détection automatique des sections. */
  status: TempoStatus
  /** La détection a besoin de la grille des temps. */
  canDetect: boolean
  onDetect: () => void
}

export function Sections({
  sections,
  currentTime,
  onAdd,
  onRename,
  onMoveHere,
  onDelete,
  onPlay,
  disabled,
  status,
  canDetect,
  onDetect,
}: Props) {
  const detecting = status === 'queued'
  const [editing, setEditing] = useState<number | null>(null)
  const [draft, setDraft] = useState('')
  const current = sectionAt(sections, currentTime)

  const startEditing = (index: number, name: string) => {
    setEditing(index)
    setDraft(name)
  }
  const commit = () => {
    if (editing === null) return
    const name = draft.trim()
    if (name && name !== sections[editing]?.name) onRename(editing, name)
    setEditing(null)
  }

  return (
    <div className="sections">
      <span className="sections-label">Sections</span>
      <datalist id={NAMES_LIST_ID}>
        {SUGGESTED_NAMES.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      {detecting ? (
        <span className="muted">Détection des sections…</span>
      ) : (
        sections.length === 0 && (
          <span className="muted">
            {status === 'failed' ? 'Détection échouée. ' : ''}
            Place la lecture au début d'un passage, puis « + Section ici ».
          </span>
        )
      )}

      {sections.map((section, i) =>
        editing === i ? (
          <span key={i} className="section-chip editing">
            <input
              autoFocus
              list={NAMES_LIST_ID}
              value={draft}
              maxLength={60}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit()
                if (e.key === 'Escape') setEditing(null)
              }}
              aria-label="Nom de la section"
            />
            {/* onMouseDown : agit avant que le champ ne perde le focus et ne se ferme. */}
            <button
              onMouseDown={(e) => {
                e.preventDefault()
                // La liste est retriée : l'index de la section peut changer.
                setEditing(null)
                onMoveHere(i, draft.trim() || section.name)
              }}
              title="Faire commencer la section au temps fort le plus proche de la position de lecture"
            >
              Début ici
            </button>
            <button
              className="danger"
              onMouseDown={(e) => {
                e.preventDefault()
                setEditing(null)
                onDelete(i)
              }}
              aria-label={`Supprimer la section ${section.name}`}
              title="Supprimer la section"
            >
              ✕
            </button>
          </span>
        ) : (
          <span key={i} className={`section-chip ${i === current ? 'current' : ''}`}>
            <button
              className="section-play"
              onClick={() => onPlay(i)}
              disabled={disabled}
              title={`Lire à partir de ${section.name} (après le décompte s'il est activé)`}
            >
              ▶ {section.name} <span className="muted">{formatTime(section.start)}</span>
            </button>
            <button
              className="section-edit"
              onClick={() => startEditing(i, section.name)}
              aria-label={`Modifier la section ${section.name}`}
              title="Renommer, déplacer ou supprimer"
            >
              ✎
            </button>
          </span>
        ),
      )}

      <button
        onClick={() => {
          const added = onAdd()
          if (added) startEditing(added.index, added.name)
        }}
        disabled={disabled}
        title="Nouvelle section au temps fort le plus proche de la position de lecture"
      >
        + Section ici
      </button>
      <button
        onClick={onDetect}
        disabled={detecting || !canDetect}
        title={
          canDetect
            ? "Proposer des sections automatiquement (d'après le chant et les passages qui se répètent). Remplace les sections actuelles."
            : 'Il faut la grille des temps'
        }
      >
        {detecting ? 'Détection…' : 'Détecter'}
      </button>
    </div>
  )
}
