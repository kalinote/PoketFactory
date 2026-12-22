// Run with node scripts/benchmark-simulation.ts. Bundle in memory with the same
// alias as the game to exclude TypeScript and dev server overhead from timings.
import { resolve } from 'node:path'
import { rolldown } from 'rolldown'

const root = resolve(import.meta.dirname, '../src')
const bundle = await rolldown({
  input: 'virtual:benchmark',
  resolve: { alias: { '@': root } },
  plugins: [
    {
      name: 'benchmark',
      resolveId(id) {
        return id === 'virtual:benchmark' ? id : null
      },
      load(id) {
        if (id !== 'virtual:benchmark') return null
        return `
      import { createGame } from '@/core/state'
      import { makeEmptyGrid, setBuildingAt } from '@/world/grid'
      import { createBuilding } from '@/buildings/factory'
      import { initEnvTempGrid } from '@/simulation/environment/temperature'
      import { stepSimulation } from '@/simulation/step'
      const game = createGame({random: () => 0.5})
      game.world.grid = makeEmptyGrid()
      initEnvTempGrid(game)
      for (let y=1;y<=40;y+=2) for (let x=1;x<=40;x+=4) {
        const tank = createBuilding('tank',1)
        tank.fluids = {water: 1, steam: 500, o2: 300}
        tank.temp = 40 + y * 2
        const pipe = createBuilding('pipe',1)
        pipe.fluids = {o2: 40}
        const sink = createBuilding('hp_tank',1)
        sink.fluids = {n2: 300}
        setBuildingAt(game, x,y,tank)
        setBuildingAt(game, x+1,y,pipe)
        setBuildingAt(game, x+2,y,sink)
      }
      export function tick(){stepSimulation(game,1/30)}
      `
      },
    },
  ],
})
const { output } = await bundle.generate({ format: 'esm' })
await bundle.close()
const { tick } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
for (let i = 0; i < 120; i++) tick()
const times = []
for (let i = 0; i < 600; i++) {
  const start = performance.now()
  tick()
  times.push(performance.now() - start)
}
times.sort((a, b) => a - b)
console.log(
  JSON.stringify({
    buildings: 600,
    samples: 600,
    medianMs: times[299],
    p95Ms: times[569],
    rssMiB: process.memoryUsage.rss() / 1048576,
  }),
)
