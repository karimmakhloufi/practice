import type { BeatGrid } from './beats'

export type SongStatus = 'uploaded' | 'queued' | 'processing' | 'ready' | 'failed'
/** Passage nommé du morceau (intro, couplet 1…), de son début au début de la suivante. */
export type Section = { name: string; start: number }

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
  created_at: string
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  if (!response.ok) {
    let message = `Erreur ${response.status}`
    try {
      const body = await response.json()
      if (typeof body.detail === 'string') message = body.detail
    } catch {
      // Réponse sans JSON : on garde le message générique.
    }
    throw new Error(message)
  }
  return response.json() as Promise<T>
}

export const api = {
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

  deleteSong: async (id: string) => {
    const response = await fetch(`/api/songs/${id}`, { method: 'DELETE' })
    if (!response.ok) throw new Error(`Suppression impossible (erreur ${response.status})`)
  },

  separateSong:(id: string) => request<Song>(`/api/songs/${id}/separate`, { method: 'POST' }),

  analyzeSong: (id: string) => request<Song>(`/api/songs/${id}/analyze`, { method: 'POST' }),

  /** Relance la détection des sections : ses propositions remplaceront les sections actuelles. */
  detectSections: (id: string) => request<Song>(`/api/songs/${id}/sections/detect`, { method: 'POST' }),

  /**
   * Enregistre des réglages du morceau. grid : grille réglée à la main, ou null pour revenir à
   * la grille détectée. beatsPerBar : signature, appliquée après la grille (qui est regroupée).
   * sections : liste complète, qui remplace l'ancienne.
   */
  updateSong: (id: string, change: { grid?: BeatGrid | null; beatsPerBar?: number; sections?: Section[] }) => {
    const body: Record<string, unknown> = {}
    if (change.grid !== undefined) {
      body.beats = change.grid?.beats ?? null
      body.downbeats = change.grid?.downbeats ?? null
    }
    if (change.beatsPerBar !== undefined) body.beats_per_bar = change.beatsPerBar
    if (change.sections !== undefined) body.sections = change.sections
    return request<Song>(`/api/songs/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  },

  audioUrl: (id: string) => `/api/songs/${id}/audio`,

  stemUrl: (id: string, stem: string) => `/api/songs/${id}/stems/${stem}`,
}
