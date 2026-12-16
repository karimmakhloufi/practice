import type { BeatGrid } from './beats'
import type { StemsState } from './stems'

export type SongStatus = 'uploaded' | 'queued' | 'processing' | 'ready' | 'failed'
/** Passage nommé du morceau (intro, couplet 1…), de son début au début de la suivante. */
export type Section = { name: string; start: number }

/** Ligne de paroles : temps (s) de début et de fin du chant, null si inconnus. */
export type LyricsLine = { start: number | null; end: number | null; text: string }

/**
 * Paroles trouvées sur LRCLIB. timing : synced (temps de ligne fiables), approximate (paroles
 * brutes réparties sur le chant), none (pas de temps). aligned : calées sur la piste vocale.
 */
export type Lyrics = {
  source: string
  id: number
  timing: 'synced' | 'approximate' | 'none'
  aligned: boolean
  lines: LyricsLine[]
}

export type LyricsStatus = 'none' | 'queued' | 'done' | 'not_found' | 'failed'

export type TempoStatus = 'none' | 'queued' | 'done' | 'failed'

export type Song = {
  id: string
  title: string
  artist: string | null
  duration_s: number | null
  status: SongStatus
  stems: string[]
  error: string | null
  /** Avancement de la séparation en cours (0 à 100), null hors séparation. */
  progress: number | null
  tempo_status: TempoStatus
  /** Position (s) de chaque temps, croissante (réglable) : le tempo peut varier. */
  beats: number[] | null
  beats_detected: number[] | null
  /** Index dans beats des temps forts (débuts de mesure). */
  downbeats: number[] | null
  downbeats_detected: number[] | null
  /** Signature : nombre de temps par mesure (4 pour 4/4, par défaut). */
  beats_per_bar: number
  /** Sections, par début croissant. */
  sections: Section[]
  /** Détection automatique des sections. */
  sections_status: TempoStatus
  lyrics: Lyrics | null
  lyrics_status: LyricsStatus
  /** Décalage (s) ajouté aux temps des paroles, réglé par l'utilisateur. */
  lyrics_offset: number
  /** Dernier réglage du mixer, par piste. */
  mix: StemsState
  created_at: string
}

/** Morceaux à lire à la suite, dans l'ordre de song_ids. */
export type Setlist = { id: string; name: string; song_ids: string[]; created_at: string }

export type UserRole = 'admin' | 'user'
export type User = { id: string; username: string; role: UserRole; created_at: string }
/** Utilisateur connecté. impersonator : admin connecté à sa place, sinon null. */
export type Me = User & { impersonator: string | null }

/** Lien d'invitation ou de réinitialisation : le jeton n'est montré qu'une fois. */
export type InvitationLink = { token: string; kind: 'invite' | 'reset'; expires_at: string }
/** Ce que la page du lien affiche. username : compte dont on change le mot de passe. */
export type InvitationInfo = { kind: 'invite' | 'reset'; username: string | null }

/** Adresse complète d'un lien d'invitation, à envoyer soi-même. */
export const invitationUrl = (token: string) => `${window.location.origin}/invitation/${token}`

/** Émis quand la session a expiré ou a été fermée : l'appli revient à l'écran de connexion. */
export const UNAUTHORIZED_EVENT = 'practice:unauthorized'

const jsonBody = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json()
    if (typeof body.detail === 'string') return body.detail
  } catch {
    // Réponse sans JSON : on garde le message générique.
  }
  return fallback
}

/** Vérifie la réponse ; une session expirée renvoie à l'écran de connexion. */
async function check(response: Response, fallback = `Erreur ${response.status}`): Promise<Response> {
  if (response.status === 401 && !response.url.includes('/api/auth/')) {
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
  }
  if (!response.ok) throw new Error(await errorMessage(response, fallback))
  return response
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await check(await fetch(path, init))
  return response.json() as Promise<T>
}

async function send(path: string, init: RequestInit, fallback: string): Promise<void> {
  await check(await fetch(path, init), fallback)
}

export const api = {
  /** Utilisateur connecté ; null sans session valide. */
  me: async (): Promise<Me | null> => {
    const response = await fetch('/api/auth/me')
    if (response.status === 401) return null
    return (await check(response)).json() as Promise<Me>
  },

  login: (username: string, password: string) =>
    request<Me>('/api/auth/login', jsonBody('POST', { username, password })),

  logout: () => send('/api/auth/logout', { method: 'POST' }, 'Déconnexion impossible'),

  getInvitation: (token: string) => request<InvitationInfo>(`/api/auth/invitations/${token}`),

  /** Crée le compte (invitation) ou change le mot de passe (réinitialisation), puis connecte. */
  acceptInvitation: (token: string, password: string, username?: string) =>
    request<Me>(`/api/auth/invitations/${token}`, jsonBody('POST', { username, password })),

  /** L'admin revient sur son propre compte. */
  stopImpersonation: () => request<Me>('/api/auth/impersonation/stop', { method: 'POST' }),

  listUsers: () => request<User[]>('/api/admin/users'),

  createInvitation: (role: UserRole) =>
    request<InvitationLink>('/api/admin/invitations', jsonBody('POST', { role })),

  createResetLink: (userId: string) =>
    request<InvitationLink>(`/api/admin/users/${userId}/reset`, { method: 'POST' }),

  /** Connecte l'admin à la place de l'utilisateur (sa session est remplacée). */
  impersonate: (userId: string) => request<Me>(`/api/admin/users/${userId}/impersonate`, { method: 'POST' }),

  deleteUser: (userId: string) =>
    send(`/api/admin/users/${userId}`, { method: 'DELETE' }, 'Suppression impossible'),

  listSongs: () => request<Song[]>('/api/songs'),

  getSong: (id: string) => request<Song>(`/api/songs/${id}`),

  /** Envoi par XMLHttpRequest : fetch ne donne pas l'avancement de l'envoi. */
  uploadSong: (
    file: File,
    { onProgress, signal }: { onProgress?: (sent: number, total: number) => void; signal?: AbortSignal } = {},
  ) =>
    new Promise<Song>((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', '/api/songs')
      xhr.responseType = 'json'
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress?.(event.loaded, event.total)
      }
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(xhr.response as Song)
          return
        }
        if (xhr.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
        const detail = (xhr.response as { detail?: unknown } | null)?.detail
        reject(new Error(typeof detail === 'string' ? detail : `Erreur ${xhr.status}`))
      }
      xhr.onerror = () => reject(new Error("Échec de l'envoi : serveur injoignable"))
      xhr.onabort = () => reject(new DOMException('Import annulé', 'AbortError'))
      signal?.addEventListener('abort', () => xhr.abort(), { once: true })

      const form = new FormData()
      form.append('file', file)
      xhr.send(form)
    }),

  deleteSong: (id: string) => send(`/api/songs/${id}`, { method: 'DELETE' }, 'Suppression impossible'),

  separateSong:(id: string) => request<Song>(`/api/songs/${id}/separate`, { method: 'POST' }),

  analyzeSong: (id: string) => request<Song>(`/api/songs/${id}/analyze`, { method: 'POST' }),

  /** Relance la recherche des paroles sur internet et leur calage sur le chant. */
  fetchLyrics: (id: string) => request<Song>(`/api/songs/${id}/lyrics/fetch`, { method: 'POST' }),

  /** Relance la détection des sections : ses propositions remplaceront les sections actuelles. */
  detectSections: (id: string) => request<Song>(`/api/songs/${id}/sections/detect`, { method: 'POST' }),

  /**
   * Enregistre des réglages du morceau. grid : grille réglée à la main, ou null pour revenir à
   * la grille détectée. beatsPerBar : signature, appliquée après la grille (qui est regroupée).
   * sections : liste complète, qui remplace l'ancienne. lyricsOffset : décalage des paroles.
   * mix : réglage du mixer, piste par piste.
   */
  updateSong: (
    id: string,
    change: {
      grid?: BeatGrid | null
      beatsPerBar?: number
      sections?: Section[]
      lyricsOffset?: number
      mix?: StemsState
    },
  ) => {
    const body: Record<string, unknown> = {}
    if (change.grid !== undefined) {
      body.beats = change.grid?.beats ?? null
      body.downbeats = change.grid?.downbeats ?? null
    }
    if (change.beatsPerBar !== undefined) body.beats_per_bar = change.beatsPerBar
    if (change.sections !== undefined) body.sections = change.sections
    if (change.lyricsOffset !== undefined) body.lyrics_offset = change.lyricsOffset
    if (change.mix !== undefined) body.mix = change.mix
    return request<Song>(`/api/songs/${id}`, jsonBody('PATCH', body))
  },

  listSetlists: () => request<Setlist[]>('/api/setlists'),

  createSetlist: (name: string) => request<Setlist>('/api/setlists', jsonBody('POST', { name })),

  /** name : nouveau nom. songIds : liste complète des morceaux, dans l'ordre de lecture. */
  updateSetlist: (id: string, change: { name?: string; songIds?: string[] }) =>
    request<Setlist>(`/api/setlists/${id}`, jsonBody('PATCH', { name: change.name, song_ids: change.songIds })),

  deleteSetlist: (id: string) =>
    send(`/api/setlists/${id}`, { method: 'DELETE' }, 'Suppression impossible'),

  audioUrl: (id: string) => `/api/songs/${id}/audio`,

  stemUrl: (id: string, stem: string) => `/api/songs/${id}/stems/${stem}`,
}
