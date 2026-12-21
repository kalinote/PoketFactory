import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig(({ mode }) => {
  const offline = mode === 'single'
  return {
    base: './',
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { port: 5173, strictPort: true },
    plugins: [offline && viteSingleFile({ outputFileName: '口袋自动化工厂.html' })],
    build: {
      target: 'es2022',
      outDir: offline ? 'release' : 'dist',
      sourcemap: !offline,
      chunkSizeWarningLimit: 850,
    },
  }
})
