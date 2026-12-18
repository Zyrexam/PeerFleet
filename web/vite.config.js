import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    proxy: {
      '/ws': { target: 'ws://localhost:3000', ws: true },
      '/config': 'http://localhost:3000',
    },
  },
})
