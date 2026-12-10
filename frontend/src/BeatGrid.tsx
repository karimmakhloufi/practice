import { createPortal } from 'react-dom'
import { firstDownbeatTime, meanBpm, type BeatGrid } from './beats'

/** Décalage de la grille par les flèches (s), et avec Maj pour un réglage fin. */
export const NUDGE_S = 0.01
export const FINE_NUDGE_S = 0.001

/** Niveaux de zoom de la forme d'onde, en pixels par seconde (0 : morceau entier). */
export const ZOOM_LEVELS = [0, 25, 50, 100, 200, 400]

// En dessous de cet écart, les traits se confondent : on n'affiche plus que les temps forts.
const MIN_BEAT_SPACING_PX = 12

const BEAT_COLOR = 'rgba(56, 189, 248, 0.55)'
const DOWNBEAT_COLOR = 'rgba(255, 59, 48, 0.9)'

type OverlayProps = {
  /** Élément de wavesurfer qui porte la forme d'onde (sa largeur suit le zoom). */
  wrapper: HTMLElement
  duration: number
  grid: BeatGrid
  pxPerSec: number
}

/**
 * Traits des temps par-dessus la forme d'onde, comme les clics du métronome : rouges sur les
 * temps forts, bleus sur les autres, avec un repère sur le premier temps du morceau.
 *
 * Les positions sont en pourcentage de la durée, donc suivent le zoom sans recalcul. Le rendu se
 * fait dans le shadow DOM de wavesurfer : les styles sont en ligne, la feuille de style n'y entre pas.
 */
export function BeatGridOverlay({ wrapper, duration, grid, pxPerSec }: OverlayProps) {
  const bpm = meanBpm(grid.beats)
  if (duration <= 0 || bpm === null) return null
  const beat = 60 / bpm
  const showBeats = beat * pxPerSec >= MIN_BEAT_SPACING_PX
  const showBars = beat * grid.beatsPerBar * pxPerSec >= MIN_BEAT_SPACING_PX
  const downbeats = new Set(grid.downbeats)
  const first = firstDownbeatTime(grid)

  const lines = []
  for (const [k, time] of grid.beats.entries()) {
    if (time < 0) continue
    if (time > duration) break
    const downbeat = downbeats.has(k)
    if (time !== first && !(downbeat ? showBars : showBeats)) continue
    const x = `${(time / duration) * 100}%`
    lines.push(
      <line
        key={k}
        x1={x}
        x2={x}
        y1="0"
        y2="100%"
        stroke={downbeat ? DOWNBEAT_COLOR : BEAT_COLOR}
        strokeWidth={downbeat ? 1.5 : 1}
      />,
    )
  }

  return createPortal(
    <svg
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 3,
        overflow: 'visible',
      }}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {lines}
      {/* Repère du premier temps fort : triangle en haut du trait. */}
      {first !== null && (
        <svg x={`${(first / duration) * 100}%`} y="0" overflow="visible">
          <polygon points="-6,0 6,0 0,8" fill={DOWNBEAT_COLOR} />
        </svg>
      )}
    </svg>,
    wrapper,
  )
}

type ControlsProps = {
  grid: BeatGrid
  /** La grille diffère de la grille détectée. */
  modified: boolean
  zoom: number
  onZoom: (level: number) => void
  onNudge: (seconds: number) => void
  onDownbeatHere: () => void
  onReset: () => void
}

export function BeatGridControls({ grid, modified, zoom, onZoom, onNudge, onDownbeatHere, onReset }: ControlsProps) {
  return (
    <div className="beat-grid">
      <span className="zoom">
        Zoom
        <button onClick={() => onZoom(zoom - 1)} disabled={zoom <= 0} aria-label="Dézoomer">
          −
        </button>
        <button onClick={() => onZoom(zoom + 1)} disabled={zoom >= ZOOM_LEVELS.length - 1} aria-label="Zoomer">
          +
        </button>
      </span>

      <span className="grid-adjust">
        Grille
        <button
          onClick={(e) => onNudge(-(e.shiftKey ? FINE_NUDGE_S : NUDGE_S))}
          title="Décaler la grille plus tôt de 10 ms (Maj : 1 ms), ou touche ←"
        >
          ◀
        </button>
        <button
          onClick={(e) => onNudge(e.shiftKey ? FINE_NUDGE_S : NUDGE_S)}
          title="Décaler la grille plus tard de 10 ms (Maj : 1 ms), ou touche →"
        >
          ▶
        </button>
        <button
          onClick={onDownbeatHere}
          title="Le temps le plus proche de la position de lecture devient un temps fort (début de mesure). Seules les mesures de ce passage sont recalées."
        >
          Temps fort ici
        </button>
        <span className="muted">1er temps fort : {firstDownbeatTime(grid)?.toFixed(3) ?? '—'} s</span>
        {/* Toujours présent (masqué si inutile) : la ligne ne bouge pas quand il apparaît. */}
        <button
          className="link"
          onClick={onReset}
          title="Revenir à la grille détectée"
          style={{ visibility: modified ? 'visible' : 'hidden' }}
        >
          Grille détectée
        </button>
      </span>
    </div>
  )
}
