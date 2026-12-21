import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

export function legacyGame(): Plugin {
  const id = 'virtual:factory'
  return {
    name: 'factory:legacy',
    resolveId(source) {
      if (source === id) return '\0' + id
    },
    load(source) {
      if (source !== '\0' + id) return
      const read = (path: string) => {
        this.addWatchFile(resolve(path))
        return readFileSync(path, 'utf8')
      }
      const manifest: { js: string[]; css: string[] } = JSON.parse(read('manifest.json'))
      for (const kind of ['css', 'js'] as const) {
        for (const file of readdirSync('src/' + kind)) {
          if (!file.startsWith('.') && !manifest[kind].includes('src/' + kind + '/' + file))
            throw new Error('Unlisted module ' + file)
        }
      }
      return [...manifest.css.map((file) => "import '/" + file + "'"), ...manifest.js.map(read)].join('\n')
    },
  }
}
