export type SongStatus = 'uploaded' | 'queued' | 'processing' | 'ready' | 'failed'
export type TempoStatus = 'none' | 'queued' | 'done' | 'failed'

export type Song = {
  id: string
  title: string
  artist: string | null
  duration_s: number | null
  status: SongStatus
  stems: string[]
  error: string | null
  tempo_status: TempoStatus
  /** Tempo utilisé (réglable). Les temps tombent à beat_offset + k × 60 / bpm. */
  bpm: number | null
  bpm_detected: number | null
  beat_offset: number | null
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

  /** bpm à null : retour au tempo détecté. */
  setBpm: (id: string, bpm: number | null) =>
    request<Song>(`/api/songs/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bpm }),
    }),

  audioUrl: (id: string) => `/api/songs/${id}/audio`,

  stemUrl: (id: string, stem: string) => `/api/songs/${id}/stems/${stem}`,
}
