// node scripts/export-z-examples.ts
// Regenerate each public map through the game codec and check it before writing.
import { writeFile } from 'node:fs/promises'
import { createServer } from 'vite'
import type { GameState } from '@/core/types/game'

const server = await createServer({
  cacheDir: 'node_modules/.vite-z-export',
  server: { middlewareMode: true, hmr: false, watch: null },
  logLevel: 'error',
})
try {
  const { pondLab, tankLab, boilerLab } = await server.ssrLoadModule('/scripts/z-labs.ts')
  const { encodeSaveString } = await server.ssrLoadModule('/src/persistence/codec/encode.ts')
  const { decodeBody } = await server.ssrLoadModule('/src/persistence/codec/decode.ts')
  const { decodeEnvelope } = await server.ssrLoadModule('/src/persistence/codec/envelope.ts')
  const { stepSimulation } = await server.ssrLoadModule('/src/simulation/step.ts')
  async function save(name: string, game: GameState) {
    const code: string = await encodeSaveString(game)
    const { candidate } = decodeBody(await decodeEnvelope(code))
    if (
      candidate.world.space.panels.size !== game.world.space.panels.size ||
      candidate.world.space.liquids.size !== game.world.space.liquids.size
    )
      throw Error(name + ' 读档不一致')
    await writeFile('docs/examples/z-' + name + '.txt', code + '\n')
    console.log(name, code.length)
  }
  await save('pool', pondLab())
  await save('tank', tankLab())
  const g = boilerLab()
  await save('boiler', g)
  for (let i = 0; i < 77 * 30; i++) stepSimulation(g, 1 / 30)
  await save('running', g)
} finally {
  await server.close()
}
