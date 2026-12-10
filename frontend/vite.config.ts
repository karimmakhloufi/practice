import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// En développement, Vite redirige /api vers le backend FastAPI.
// Dans Docker Compose, API_PROXY_TARGET vaut http://api:8000.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': process.env.API_PROXY_TARGET ?? 'http://localhost:8000',
    },
  },
})
