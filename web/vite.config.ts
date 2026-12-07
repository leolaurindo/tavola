import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const port = process.env.TAVOLA_PORT ?? '4788'

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5188,
    proxy: {
      '/api': `http://127.0.0.1:${port}`,
    },
  },
})
