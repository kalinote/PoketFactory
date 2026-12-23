import { game } from '@/app/session'
import { atmospherePreset, AREA } from '@/data/atmosphere'
import { COLS } from '@/data/balance'
import { setupStarterFactory } from '@/world/starter'
import { makeEmptyGrid } from '@/world/grid'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { stepSimulation } from '@/simulation/step'
import { emitGas, setAirStock } from '@/simulation/environment/air'
import { encodeSaveString } from '@/persistence/codec/encode'
import { serializeGame } from '@/persistence/json/serialize'
import { ui } from '@/ui/state'
import { centerCamera } from '@/rendering/camera'

const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))

// The normal renderer runs throughout. Pause its automatic time advancement
// and drive the real simulation ourselves at 30 Hz, timing just the ticks.
export async function benchmark() {
  const rows = []
  for (const scenario of ['idle', 'one', 'sixteen', 'dense']) {
    const map = atmospherePreset()
    if (scenario === 'dense') map.base.opening = 0
    setupStarterFactory(game, 'F-2026', map)
    game.runtime.paused = true
    game.world.grid = makeEmptyGrid()
    recomputePowerGrid(game)
    if (!ui.airView) document.getElementById('btnAirView')!.click()
    centerCamera(1)
    const vents =
      scenario === 'one'
        ? [23 * COLS + 23]
        : scenario === 'sixteen'
          ? Array.from({ length: 16 }, (_, i) => (5 + Math.floor(i / 4) * 12) * COLS + 5 + (i % 4) * 12)
          : []
    if (scenario === 'dense') {
      for (let i = 0; i < AREA; i++)
        setAirStock(game, i, { n2: 2700, o2: 600, co2: 60 + (i % 100), ar: 180 + (i % 80) }, 25 + (i % 30))
    }
    function step() {
      for (const id of vents) emitGas(game, id % COLS, Math.floor(id / COLS), { co2: 1 }, 50, 80)
      stepSimulation(game, 1 / 30)
    }
    for (let i = 0; i < 60; i++) step()
    await nextFrame()
    const times: number[] = []
    const start = await nextFrame()
    let elapsed = 0,
      frames = 0
    while (times.length < 90) {
      elapsed = (await nextFrame()) - start
      frames++
      while (times.length < 90 && times.length < Math.floor((elapsed * 30) / 1000)) {
        const t = performance.now()
        step()
        times.push(performance.now() - t)
      }
    }
    times.sort((a, b) => a - b)
    const json = JSON.stringify(serializeGame(game))
    rows.push({
      scenario,
      meanMs: +(times.reduce((a, b) => a + b) / times.length).toFixed(3),
      p95Ms: times[Math.floor(times.length * 0.95)],
      fps: +((1000 * frames) / elapsed).toFixed(1),
      cells: game.world.media.size,
      jsonBytes: new TextEncoder().encode(json).length,
      pfChars: (await encodeSaveString(game)).length,
    })
  }
  return rows
}
