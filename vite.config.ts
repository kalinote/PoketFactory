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
      // The independent catalogs and save validator can stay cached between updates.
      // The downloadable build still embeds all code in one document.
      rolldownOptions: offline
        ? undefined
        : {
            output: {
              codeSplitting: {
                groups: [
                  {
                    name: 'game-data',
                    test: /[\\/]src[\\/](?:data[\\/](?:guide[\\/])?[^\\/]+|core[\\/](?:directions|format)|ui[\\/]guide[\\/]waterworks)\.ts$/,
                  },
                  {
                    name: 'art',
                    test: /[\\/]src[\\/](?:rendering[\\/](?:detail|textures|deposits|ground|sprites|surface)|ui[\\/](?:dom|icons))\.ts$/,
                  },
                  { name: 'save-schema', test: /[\\/]node_modules[\\/]valibot[\\/]/ },
                ],
              },
            },
          },
      chunkSizeWarningLimit: 850,
    },
  }
})
