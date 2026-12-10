import { useCallback, useEffect, useState } from 'react'
import { api, type Song, type SongStatus } from './api'
import { formatTime } from './format'
import { Player } from './Player'

const STATUS_LABELS: Record<SongStatus, string> = {
  uploaded: 'Pistes non séparées',
  queued: 'En attente de séparation…',
  processing: 'Séparation en cours…',
  ready: 'Pistes prêtes',
  failed: 'Échec de la séparation',
}

const POLL_INTERVAL_MS = 3000

export default function App() {
  const [songs, setSongs] = useState<Song[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setSongs(await api.listSongs())
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Tant qu'une séparation est en cours, on rafraîchit la liste régulièrement.
  const busy = songs.some(
    (s) => s.status === 'queued' || s.status === 'processing' || s.tempo_status === 'queued',
  )
  useEffect(() => {
    if (!busy) return
    const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [busy, refresh])

  const onUpload = async (file: File) => {
    setUploading(true)
    setError(null)
    try {
      const song = await api.uploadSong(file)
      await refresh()
      setSelectedId(song.id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setUploading(false)
    }
  }

  const onSeparate = async (id: string) => {
    setError(null)
    try {
      await api.separateSong(id)
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const selected = songs.find((s) => s.id === selectedId) ?? null

  const onSongUpdate = (updated: Song) => {
    setSongs((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
  }

  return (
    <div className="layout">
      <aside className="library">
        <h1>Practice</h1>

        <label className={`upload ${uploading ? 'disabled' : ''}`}>
          {uploading ? 'Import en cours…' : '+ Importer un morceau'}
          <input
            type="file"
            accept=".mp3,.flac,.wav,.ogg,.m4a,audio/*"
            disabled={uploading}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void onUpload(file)
            }}
          />
        </label>

        {error && <p className="error">{error}</p>}

        <ul className="song-list">
          {songs.map((song) => (
            <li key={song.id}>
              <button
                className={`song ${song.id === selectedId ? 'active' : ''}`}
                onClick={() => setSelectedId(song.id)}
              >
                <span className="song-title">{song.title}</span>
                <span className="muted">
                  {song.artist ?? 'Artiste inconnu'} · {formatTime(song.duration_s)}
                </span>
                <span className={`status status-${song.status}`}>{STATUS_LABELS[song.status]}</span>
              </button>
            </li>
          ))}
          {songs.length === 0 && <li className="muted">Aucun morceau pour l'instant.</li>}
        </ul>
      </aside>

      <main className="main">
        {selected ? (
          <>
            <Player song={selected} onSongUpdate={onSongUpdate} />

            {selected.status !== 'ready' && (
              <section className="stems">
                <h3>Séparation des pistes</h3>
                <p className="muted">{STATUS_LABELS[selected.status]}</p>
                {selected.status === 'failed' && selected.error && (
                  <pre className="error">{selected.error}</pre>
                )}
                {(selected.status === 'uploaded' || selected.status === 'failed') && (
                  <button onClick={() => void onSeparate(selected.id)}>
                    Séparer les pistes (chant, guitare, basse, batterie, piano, autres)
                  </button>
                )}
              </section>
            )}
          </>
        ) : (
          <p className="muted empty">Importe un morceau ou choisis-en un dans la liste.</p>
        )}
      </main>
    </div>
  )
}
