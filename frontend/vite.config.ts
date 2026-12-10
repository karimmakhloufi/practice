import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// En développement, Vite redirige /api vers le backend FastAPI.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:8000',
    },
  },
})
