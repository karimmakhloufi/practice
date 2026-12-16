import { useCallback, useEffect, useRef, useState } from 'react'
import { Accounts } from './Accounts'
import { api, type Setlist, type Song, type Me, type SongStatus } from './api'
import { formatTime } from './format'
import { Player } from './Player'
import { SeparationSteps } from './SeparationSteps'
import { Setlists, type SetlistRun } from './Setlists'
import { UploadModal, type UploadProgress } from './UploadModal'

const STATUS_LABELS: Record<SongStatus, string> = {
  uploaded: 'Pistes non séparées',
  queued: 'En attente de traitement…',
  // Séparation commencée, en attente d'un GPU tant qu'aucun avancement n'est signalé.
  processing: 'En attente de traitement…',
  ready: 'Pistes prêtes',
  failed: 'Échec de la séparation',
}

/** Libellé du statut, avec l'avancement pendant la séparation. */
function statusLabel(song: Song): string {
  if (song.status === 'processing' && song.progress !== null) {
    return `Traitement en cours… ${song.progress} %`
  }
  return STATUS_LABELS[song.status]
}

const POLL_INTERVAL_MS = 3000

type Props = {
  user: Me
  onLogout: () => void
  /** Connexion de l'admin à la place d'un utilisateur. */
  onImpersonate: (userId: string) => Promise<void>
  /** Retour de l'admin sur son propre compte. */
  onStopImpersonation: () => Promise<void>
}

export default function App({ user, onLogout, onImpersonate, onStopImpersonation }: Props) {
  const [accountsOpen, setAccountsOpen] = useState(false)
  const [songs, setSongs] = useState<Song[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [upload, setUpload] = useState<UploadProgress | null>(null)
  const uploadAbort = useRef<AbortController | null>(null)
  const uploading = upload !== null
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<'songs' | 'setlists'>('songs')
  const [setlists, setSetlists] = useState<Setlist[]>([])
  const [selectedSetlistId, setSelectedSetlistId] = useState<string | null>(null)
  // Setlist en lecture. token : change à chaque morceau lancé, pour que le lecteur le joue
  // (même s'il revient deux fois de suite).
  const [run, setRun] = useState<(SetlistRun & { token: number }) | null>(null)
  const runToken = useRef(0)
  // Sur mobile, une seule colonne : la bibliothèque ou le lecteur. Le lecteur reste monté quand
  // la bibliothèque est affichée (simplement caché) : la lecture continue.
  const [libraryShown, setLibraryShown] = useState(false)

  useEffect(() => {
    api.listSetlists().then(setSetlists, (e: Error) => setError(e.message))
  }, [])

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
      setLibraryShown(false)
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

  /** Exécute une action sur les setlists et affiche son erreur éventuelle. */
  const withError = async (action: () => Promise<void>) => {
    setError(null)
    try {
      await action()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const replaceSetlist = (updated: Setlist) =>
    setSetlists((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))

  const runSetlist = run ? setlists.find((s) => s.id === run.setlistId) : undefined

  /** Lance la setlist à partir du morceau d'index donné ; au-delà du dernier, la lecture s'arrête. */
  const playSetlistAt = (setlist: Setlist, index: number) => {
    const songId = setlist.song_ids[index]
    if (songId === undefined) {
      setRun(null)
      return
    }
    setSelectedId(songId)
    setLibraryShown(false)
    runToken.current += 1
    setRun({ setlistId: setlist.id, index, token: runToken.current })
  }

  const nextInSetlist = () => {
    if (run && runSetlist) playSetlistAt(runSetlist, run.index + 1)
  }

  // Fin d'un morceau de la setlist : on enchaîne sur le suivant.
  const onSongEnded = () => {
    if (run && runSetlist && runSetlist.song_ids[run.index] === selectedId) nextInSetlist()
  }

  // N : morceau suivant pendant une setlist.
  useEffect(() => {
    if (!run) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === 'n' || event.key === 'N') nextInSetlist()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  /** Ouvre un morceau à la main : la setlist en cours s'arrête. */
  const openSong = (id: string) => {
    setRun(null)
    setSelectedId(id)
    setLibraryShown(false)
  }

  const onDelete = async (song: Song) => {
    if (!window.confirm(`Supprimer « ${song.title} » et ses pistes ?`)) return
    setError(null)
    try {
      await api.deleteSong(song.id)
      if (selectedId === song.id) {
        setSelectedId(null)
        setRun(null)
      }
      setSongs((prev) => prev.filter((s) => s.id !== song.id))
      // Le serveur l'a retiré des setlists.
      setSetlists(await api.listSetlists())
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div className={`layout ${selected && !libraryShown ? 'show-main' : 'show-library'}`}>
      <aside className="library">
        <header className="library-header">
          <h1>Practice</h1>
          <span className="account">
            <span className="muted">{user.username}</span>
            {user.role === 'admin' && (
              <button className="link" onClick={() => setAccountsOpen(true)}>
                Comptes
              </button>
            )}
            <button className="link" onClick={onLogout}>
              Déconnexion
            </button>
          </span>
        </header>

        {user.impersonator && (
          <div className="impersonation" role="status">
            <span>
              Connecté à la place de <strong>{user.username}</strong>
            </span>
            <button
              onClick={() => void onStopImpersonation().catch((e: Error) => setError(e.message))}
            >
              Revenir à mon compte
            </button>
          </div>
        )}

        <div className="upload-row">
          <a className="download-link" href="https://spotidown.app/" target="_blank" rel="noopener noreferrer">
            Télécharger un morceau ↗
          </a>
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
        </div>

        {error && <p className="error">{error}</p>}

        {/* Mobile : retour au lecteur sans rouvrir le morceau (une setlist en cours continue). */}
        {selected && (
          <button className="back-to-player" onClick={() => setLibraryShown(false)}>
            <span>
              Lecteur : <strong>{selected.title}</strong>
            </span>
            <span aria-hidden>→</span>
          </button>
        )}

        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'songs'} className={tab === 'songs' ? 'on' : ''} onClick={() => setTab('songs')}>
            Morceaux
          </button>
          <button
            role="tab"
            aria-selected={tab === 'setlists'}
            className={tab === 'setlists' ? 'on' : ''}
            onClick={() => setTab('setlists')}
          >
            Setlists
          </button>
        </div>

        {tab === 'setlists' && (
          <Setlists
            setlists={setlists}
            songs={songs}
            selectedId={selectedSetlistId}
            onSelect={setSelectedSetlistId}
            onCreate={(name) =>
              void withError(async () => {
                const created = await api.createSetlist(name)
                setSetlists((prev) => [...prev, created])
                setSelectedSetlistId(created.id)
              })
            }
            onRename={(setlist, name) =>
              void withError(async () => replaceSetlist(await api.updateSetlist(setlist.id, { name })))
            }
            onDelete={(setlist) => {
              if (!window.confirm(`Supprimer la setlist « ${setlist.name} » ? Les morceaux sont conservés.`)) return
              void withError(async () => {
                await api.deleteSetlist(setlist.id)
                setSetlists((prev) => prev.filter((s) => s.id !== setlist.id))
                setSelectedSetlistId(null)
                if (run?.setlistId === setlist.id) setRun(null)
              })
            }}
            onChangeSongs={(setlist, songIds) => {
              // Affiché tout de suite, remplacé par la réponse du serveur.
              replaceSetlist({ ...setlist, song_ids: songIds })
              void withError(async () => replaceSetlist(await api.updateSetlist(setlist.id, { songIds })))
            }}
            onPlay={playSetlistAt}
            onOpenSong={openSong}
            run={run}
          />
        )}

        {tab === 'songs' && (
          <ul className="song-list">
            {songs.map((song) => (
              <li key={song.id} className="song-item">
                <button
                  className={`song ${song.id === selectedId ? 'active' : ''}`}
                  onClick={() => openSong(song.id)}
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
        )}
      </aside>

      <main className="main">
        {selected ? (
          <>
            <button className="back-to-library" onClick={() => setLibraryShown(true)}>
              ← Bibliothèque
            </button>
            {run && runSetlist && (
              <section className="setlist-bar">
                <span>
                  Setlist <strong>{runSetlist.name}</strong> · {run.index + 1}/{runSetlist.song_ids.length}
                </span>
                <span className="muted">
                  {run.index + 1 < runSetlist.song_ids.length
                    ? `Ensuite : ${songs.find((s) => s.id === runSetlist.song_ids[run.index + 1])?.title ?? '?'}`
                    : 'Dernier morceau'}
                </span>
                <span className="setlist-bar-actions">
                  <button onClick={nextInSetlist} title="Morceau suivant (N)">
                    {run.index + 1 < runSetlist.song_ids.length ? '⏭ Suivant' : '⏹ Terminer'}
                  </button>
                  <button onClick={() => setRun(null)} title="Quitter la setlist (la lecture continue)">
                    Quitter
                  </button>
                </span>
              </section>
            )}
            <Player
              song={selected}
              onSongUpdate={onSongUpdate}
              autoPlay={run?.token}
              onEnded={onSongEnded}
              separation={
                selected.status !== 'ready' && (
                  <div className="stems">
                    {selected.status === 'queued' || selected.status === 'processing' ? (
                      <SeparationSteps song={selected} />
                    ) : (
                      <p className="muted">{STATUS_LABELS[selected.status]}</p>
                    )}
                    {selected.status === 'failed' && selected.error && (
                      <pre className="error">{selected.error}</pre>
                    )}
                    {(selected.status === 'uploaded' || selected.status === 'failed') && (
                      <button onClick={() => void onSeparate(selected.id)}>
                        Séparer les pistes (chant, guitare, basse, batterie, piano, autres)
                      </button>
                    )}
                  </div>
                )
              }
            />
          </>
        ) : (
          <p className="muted empty">Importe un morceau ou choisis-en un dans la liste.</p>
        )}
      </main>

      {upload && <UploadModal progress={upload} onCancel={() => uploadAbort.current?.abort()} />}
      {accountsOpen && (
        <Accounts me={user} onImpersonate={onImpersonate} onClose={() => setAccountsOpen(false)} />
      )}
    </div>
  )
}
