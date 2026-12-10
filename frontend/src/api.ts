export type SongStatus = 'uploaded' | 'queued' | 'processing' | 'ready' | 'failed'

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

  separateSong: (id: string) => request<Song>(`/api/songs/${id}/separate`, { method: 'POST' }),

  audioUrl: (id: string) => `/api/songs/${id}/audio`,

  stemUrl: (id: string, stem: string) => `/api/songs/${id}/stems/${stem}`,
}
