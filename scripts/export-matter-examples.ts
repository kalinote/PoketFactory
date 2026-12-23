import { writeFile } from 'node:fs/promises'
import { createServer } from 'vite'
import type { GameState } from '@/core/types/game'

const server = await createServer({
  cacheDir: 'node_modules/.vite-matter-export',
  server: { middlewareMode: true, hmr: false, watch: null },
  logLevel: 'error',
})
try {
  const { labs } = await server.ssrLoadModule('/scripts/matter-labs.ts')
  const { encodeSaveString } = await server.ssrLoadModule('/src/persistence/codec/encode.ts')
  const { decodeBody } = await server.ssrLoadModule('/src/persistence/codec/decode.ts')
  const { decodeEnvelope } = await server.ssrLoadModule('/src/persistence/codec/envelope.ts')
  const { spatialBalance } = await server.ssrLoadModule('/src/simulation/fluid/balance.ts')
  for (const [name, start] of Object.entries(labs as Record<string, () => GameState>)) {
    const game = start()
    const code = await encodeSaveString(game)
    const restored = decodeBody(await decodeEnvelope(code)).candidate
    const stock = (g: GameState) => JSON.stringify(spatialBalance(g, g.world.space.liquids.keys()))
    if (stock(game) !== stock(restored) || game.world.space.panels.size !== restored.world.space.panels.size)
      throw Error(name + ' 导出后库存或热量不符')
    await writeFile('docs/examples/mat-' + name + '.txt', code + '\n')
    console.log(name, code.length)
  }
} finally {
  await server.close()
}
