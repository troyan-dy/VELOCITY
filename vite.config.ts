import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  build: {
    assetsInlineLimit: 256_000,
    modulePreload: false,
    chunkSizeWarningLimit: 950,
    target: 'es2022',
  },
})
