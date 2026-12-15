import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

const backend = 'http://127.0.0.1:4410'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts') },
        // native NDI addon (optional dependency): load from node_modules at runtime, never bundle
        external: ['@stagetimerio/grandiose'],
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/preload/index.ts') } } },
  },
  renderer: {
    root: resolve(__dirname, 'src/web'),
    plugins: [react()],
    build: {
      outDir: resolve(__dirname, 'out/web'),
      rollupOptions: { input: { index: resolve(__dirname, 'src/web/index.html') } },
    },
    server: {
      proxy: {
        '/socket.io': { target: backend, ws: true },
        '/api': backend,
        '/media': backend,
      },
    },
  },
})
