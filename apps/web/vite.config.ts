import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [vue()],
  server: {
    // Dev runs web and server on separate ports; in production the server
    // serves both. Photo URLs (/api/...) are same-origin, so proxy them here.
    proxy: { '/api': 'http://localhost:3001' },
  },
})
