import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  server: {
    proxy: {
      '/ws': { target: 'ws://localhost:3000', ws: true },
      '/config': 'http://localhost:3000',
    },
  },
  test: {
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
})
