export type SongStatus = 'uploaded' | 'queued' | 'processing' | 'ready' | 'failed'

export type Song = {
  id: string
  title: string
  artist: string | null
  duration_s: number | null
  status: SongStatus
  stems: string[]
  error: string | null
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

  uploadSong: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<Song>('/api/songs', { method: 'POST', body: form })
  },

  separateSong: (id: string) => request<Song>(`/api/songs/${id}/separate`, { method: 'POST' }),

  audioUrl: (id: string) => `/api/songs/${id}/audio`,

  stemUrl: (id: string, stem: string) => `/api/songs/${id}/stems/${stem}`,
}
