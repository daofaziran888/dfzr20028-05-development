import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@spray/engine': fileURLToPath(new URL('./public/desk/spray/engine.js', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
  },
})