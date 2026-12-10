import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type Song, type SongStatus } from './api'
import { formatTime } from './format'
import { Player } from './Player'
import { UploadModal, type UploadProgress } from './UploadModal'

const STATUS_LABELS: Record<SongStatus, string> = {
  uploaded: 'Pistes non séparées',
  queued: 'En attente de séparation…',
  processing: 'Séparation en cours…',
  ready: 'Pistes prêtes',
  failed: 'Échec de la séparation',
}

/** Libellé du statut, avec l'avancement pendant la séparation. */
function statusLabel(song: Song): string {
  if (song.status === 'processing' && song.progress !== null) {
    return `Séparation en cours… ${song.progress} %`
  }
  return STATUS_LABELS[song.status]
}

const POLL_INTERVAL_MS = 3000

export default function App() {
  const [songs, setSongs] = useState<Song[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [upload, setUpload] = useState<UploadProgress | null>(null)
  const uploadAbort = useRef<AbortController | null>(null)
  const uploading = upload !== null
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

  // Tant qu'une séparation ou une analyse est en cours, on rafraîchit la liste régulièrement.
  const busy = songs.some(
    (s) =>
      s.status === 'queued' ||
      s.status === 'processing' ||
      s.tempo_status === 'queued' ||
      s.sections_status === 'queued' ||
      s.lyrics_status === 'queued',
  )
  useEffect(() => {
    if (!busy) return
    const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [busy, refresh])

  const onUpload = async (file: File) => {
    const abort = new AbortController()
    uploadAbort.current = abort
    setUpload({ fileName: file.name, sent: 0, total: file.size })
    setError(null)
    try {
      const song = await api.uploadSong(file, {
        signal: abort.signal,
        onProgress: (sent, total) => setUpload({ fileName: file.name, sent, total }),
      })
      await refresh()
      setSelectedId(song.id)
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    } finally {
      uploadAbort.current = null
      setUpload(null)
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

  const onSongUpdate = useCallback((updated: Song) => {
    setSongs((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
  }, [])

  const onDelete = async (song: Song) => {
    if (!window.confirm(`Supprimer « ${song.title} » et ses pistes ?`)) return
    setError(null)
    try {
      await api.deleteSong(song.id)
      if (selectedId === song.id) setSelectedId(null)
      setSongs((prev) => prev.filter((s) => s.id !== song.id))
    } catch (e) {
      setError((e as Error).message)
    }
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
            <li key={song.id} className="song-item">
              <button
                className={`song ${song.id === selectedId ? 'active' : ''}`}
                onClick={() => setSelectedId(song.id)}
              >
                <span className="song-title">{song.title}</span>
                <span className="muted">
                  {song.artist ?? 'Artiste inconnu'} · {formatTime(song.duration_s)}
                </span>
                <span className={`status status-${song.status}`}>{statusLabel(song)}</span>
              </button>
              <button
                className="song-delete"
                onClick={() => void onDelete(song)}
                title="Supprimer le morceau"
                aria-label={`Supprimer ${song.title}`}
              >
                ×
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
                <p className="muted">{statusLabel(selected)}</p>
                {selected.status === 'processing' && (
                  <div
                    className={`progress ${selected.progress === null ? 'indeterminate' : ''}`}
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={selected.progress ?? undefined}
                  >
                    <div
                      className="progress-bar"
                      style={selected.progress === null ? undefined : { width: `${selected.progress}%` }}
                    />
                  </div>
                )}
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

      {upload && <UploadModal progress={upload} onCancel={() => uploadAbort.current?.abort()} />}
    </div>
  )
}
