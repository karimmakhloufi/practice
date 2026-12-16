import { useState } from 'react'
import type { Setlist, Song } from './api'
import { formatTime } from './format'

/** Setlist en cours de lecture : index du morceau joué dans sa liste. */
export type SetlistRun = { setlistId: string; index: number }

type Props = {
  setlists: Setlist[]
  songs: Song[]
  selectedId: string | null
  onSelect: (id: string | null) => void
  onCreate: (name: string) => void
  onRename: (setlist: Setlist, name: string) => void
  onDelete: (setlist: Setlist) => void
  /** Nouvelle liste complète des morceaux, dans l'ordre de lecture. */
  onChangeSongs: (setlist: Setlist, songIds: string[]) => void
  /** Lecture de la setlist à partir du morceau d'index donné. */
  onPlay: (setlist: Setlist, index: number) => void
  onOpenSong: (songId: string) => void
  run: SetlistRun | null
}

/** Setlists : création, choix des morceaux et de leur ordre, lecture de tout à la suite. */
export function Setlists({
  setlists,
  songs,
  selectedId,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  onChangeSongs,
  onPlay,
  onOpenSong,
  run,
}: Props) {
  const [newName, setNewName] = useState('')
  const selected = setlists.find((s) => s.id === selectedId) ?? null

  const create = () => {
    const name = newName.trim()
    if (!name) return
    onCreate(name)
    setNewName('')
  }

  if (selected === null) {
    return (
      <div className="setlists">
        <form
          className="setlist-new"
          onSubmit={(e) => {
            e.preventDefault()
            create()
          }}
        >
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nom de la setlist"
            maxLength={100}
            aria-label="Nom de la nouvelle setlist"
          />
          <button type="submit" disabled={!newName.trim()}>
            Créer
          </button>
        </form>
        <ul className="song-list">
          {setlists.map((setlist) => (
            <li key={setlist.id} className="song-item">
              <button className="song" onClick={() => onSelect(setlist.id)}>
                <span className="song-title">
                  {run?.setlistId === setlist.id && '▶ '}
                  {setlist.name}
                </span>
                <span className="muted">
                  {setlist.song_ids.length} morceau{setlist.song_ids.length > 1 ? 'x' : ''} ·{' '}
                  {formatTime(totalDuration(setlist, songs))}
                </span>
              </button>
            </li>
          ))}
          {setlists.length === 0 && <li className="muted">Aucune setlist pour l'instant.</li>}
        </ul>
      </div>
    )
  }

  const ids = selected.song_ids
  const byId = new Map(songs.map((s) => [s.id, s]))
  const playingIndex = run?.setlistId === selected.id ? run.index : null
  const move = (index: number, delta: number) => {
    const next = [...ids]
    const [moved] = next.splice(index, 1)
    next.splice(index + delta, 0, moved)
    onChangeSongs(selected, next)
  }

  return (
    <div className="setlists">
      <div className="setlist-header">
        <button className="setlist-back" onClick={() => onSelect(null)} aria-label="Toutes les setlists">
          ←
        </button>
        <h2 className="setlist-name">{selected.name}</h2>
        <button
          className="setlist-tool"
          onClick={() => {
            const name = window.prompt('Nouveau nom de la setlist', selected.name)?.trim()
            if (name) onRename(selected, name)
          }}
          title="Renommer"
          aria-label="Renommer la setlist"
        >
          ✎
        </button>
        <button
          className="setlist-tool danger"
          onClick={() => onDelete(selected)}
          title="Supprimer la setlist"
          aria-label="Supprimer la setlist"
        >
          ×
        </button>
      </div>

      <p className="muted setlist-summary">
        {ids.length} morceau{ids.length > 1 ? 'x' : ''} · durée totale {formatTime(totalDuration(selected, songs))}
      </p>

      <button className="primary" disabled={ids.length === 0} onClick={() => onPlay(selected, 0)}>
        ▶ Tout lire
      </button>
      <p className="muted setlist-hint">
        Chaque morceau part du début avec le décompte, et avec ses dernières pistes activées.
      </p>

      <ol className="setlist-songs">
        {ids.map((id, index) => {
          const song = byId.get(id)
          return (
            <li key={`${id}-${index}`} className={index === playingIndex ? 'playing' : ''}>
              <button
                className="setlist-song"
                onClick={() => onOpenSong(id)}
                title="Ouvrir le morceau"
                disabled={!song}
              >
                <span className="setlist-index">{index === playingIndex ? '▶' : index + 1}</span>
                <span className="setlist-title">{song?.title ?? 'Morceau supprimé'}</span>
                {song && <span className="muted setlist-duration">{formatTime(song.duration_s)}</span>}
              </button>
              <span className="setlist-actions">
                <button onClick={() => onPlay(selected, index)} title="Lire la setlist à partir d'ici">
                  ▶
                </button>
                <button onClick={() => move(index, -1)} disabled={index === 0} aria-label="Monter">
                  ↑
                </button>
                <button onClick={() => move(index, 1)} disabled={index === ids.length - 1} aria-label="Descendre">
                  ↓
                </button>
                <button
                  className="danger"
                  onClick={() => onChangeSongs(selected, ids.filter((_, i) => i !== index))}
                  aria-label="Retirer de la setlist"
                >
                  ×
                </button>
              </span>
            </li>
          )
        })}
        {ids.length === 0 && <li className="muted">Ajoute des morceaux ci-dessous.</li>}
      </ol>

      <select
        value=""
        onChange={(e) => {
          if (e.target.value) onChangeSongs(selected, [...ids, e.target.value])
        }}
        aria-label="Ajouter un morceau à la setlist"
        disabled={songs.length === 0}
      >
        <option value="">+ Ajouter un morceau…</option>
        {songs.map((song) => (
          <option key={song.id} value={song.id}>
            {song.title}
            {song.artist ? ` — ${song.artist}` : ''}
          </option>
        ))}
      </select>
    </div>
  )
}

function totalDuration(setlist: Setlist, songs: Song[]): number {
  const byId = new Map(songs.map((s) => [s.id, s]))
  return setlist.song_ids.reduce((total, id) => total + (byId.get(id)?.duration_s ?? 0), 0)
}
