import type { CSSProperties } from 'react'
import type { Lyrics as LyricsData, LyricsLine, LyricsStatus } from './api'

/** Réglage du décalage des paroles, en secondes. */
const LYRICS_NUDGE_S = 0.1
// Ligne sans fin connue : durée supposée, au plus jusqu'à la ligne suivante.
const DEFAULT_LINE_S = 3
// Lignes affichées avant et après la ligne en cours.
const BEFORE = 1
const AFTER = 2

type Props = {
  lyrics: LyricsData | null
  status: LyricsStatus
  /** Décalage (s) ajouté aux temps des paroles. */
  offset: number
  currentTime: number
  onSeek: (time: number) => void
  onOffset: (offset: number) => void
  onFetch: () => void
}

/** Index de la dernière ligne commencée à `time` (-1 avant la première). */
function currentLine(lines: LyricsLine[], time: number, offset: number): number {
  let current = -1
  lines.forEach((line, i) => {
    if (line.start !== null && line.start + offset <= time) current = i
  })
  return current
}

/** Avancement du chant dans la ligne, de 0 à 1. */
function lineProgress(lines: LyricsLine[], i: number, time: number, offset: number): number {
  const line = lines[i]
  if (line.start === null) return 0
  const next = lines[i + 1]?.start ?? null
  const end = line.end ?? Math.min(line.start + DEFAULT_LINE_S, next ?? Infinity)
  if (end <= line.start) return 1
  return Math.min(1, Math.max(0, (time - offset - line.start) / (end - line.start)))
}

/**
 * Paroles en karaoké : la ligne chantée se remplit au fil du chant, entre la précédente et les
 * suivantes. Un clic sur une ligne y déplace la lecture.
 */
export function Lyrics({ lyrics, status, offset, currentTime, onSeek, onOffset, onFetch }: Props) {
  const searching = status === 'queued'
  const timed = lyrics !== null && lyrics.timing !== 'none'

  let body
  if (searching && lyrics === null) {
    body = <p className="muted">Recherche des paroles…</p>
  } else if (lyrics === null) {
    body = (
      <p className="muted">
        {status === 'not_found'
          ? 'Paroles introuvables sur LRCLIB pour ce titre et cet artiste.'
          : status === 'failed'
            ? 'La recherche des paroles a échoué.'
            : 'Pas encore de paroles.'}
      </p>
    )
  } else if (!timed) {
    // Sans temps : toutes les paroles, à lire.
    body = (
      <div className="lyrics-plain">
        {lyrics.lines.map((line, i) => (
          <p key={i}>{line.text}</p>
        ))}
      </div>
    )
  } else {
    const lines = lyrics.lines
    const current = currentLine(lines, currentTime, offset)
    const first = Math.max(0, current - BEFORE)
    const last = Math.min(lines.length, Math.max(current, 0) + AFTER + 1)
    body = (
      <div className="karaoke">
        {current < 0 && <p className="karaoke-line waiting">♪</p>}
        {lines.slice(first, last).map((line, k) => {
          const i = first + k
          const progress = i === current ? lineProgress(lines, i, currentTime, offset) : i < current ? 1 : 0
          return (
            <button
              key={i}
              className={`karaoke-line ${i === current ? 'current' : i < current ? 'past' : 'next'}`}
              onClick={() => line.start !== null && onSeek(Math.max(0, line.start + offset))}
              title="Lire à partir de cette ligne"
            >
              <span className="karaoke-text" style={{ '--progress': `${progress * 100}%` } as CSSProperties}>
                {line.text}
              </span>
            </button>
          )
        })}
      </div>
    )
  }

  return (
    <section className="lyrics">
      <div className="lyrics-header">
        <span className="lyrics-label">Paroles</span>
        {lyrics?.timing === 'approximate' && (
          <span className="muted" title="Paroles sans temps sur LRCLIB : les lignes sont réparties sur le chant">
            synchronisation approximative
          </span>
        )}
        {lyrics !== null && lyrics.timing === 'synced' && !lyrics.aligned && (
          <span className="muted" title="Les paroles seront calées sur le chant après la séparation des pistes">
            pas encore calées sur le chant
          </span>
        )}
        {timed && (
          <span className="lyrics-offset">
            <button onClick={() => onOffset(offset - LYRICS_NUDGE_S)} title="Afficher les paroles plus tôt">
              − tôt
            </button>
            <span className="muted">
              {offset > 0 ? '+' : ''}
              {offset.toFixed(1)} s
            </span>
            <button onClick={() => onOffset(offset + LYRICS_NUDGE_S)} title="Afficher les paroles plus tard">
              tard +
            </button>
          </span>
        )}
        <button
          className="link"
          onClick={onFetch}
          disabled={searching}
          title="Chercher à nouveau les paroles sur LRCLIB et les caler sur le chant"
        >
          {searching ? 'Recherche…' : 'Rechercher à nouveau'}
        </button>
        {lyrics !== null && (
          <a className="muted lyrics-source" href="https://lrclib.net" target="_blank" rel="noreferrer">
            LRCLIB
          </a>
        )}
      </div>
      {body}
    </section>
  )
}
