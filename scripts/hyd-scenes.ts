// Bench fixtures only. Load through benchmark-z.ts with hyd-empty,
// hyd-bank, hyd-towers, hyd-control (hyd-local on older builds), hyd-still.
import { CELL_L } from '@/data/scale'
import { getObstacle, isHub } from '@/world/grid'
import { shell } from '@/world/space/edit'
import { cellId, UP } from '@/world/space/geometry'
import { addLiquid } from '@/simulation/space/matter'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { stepLiquids } from '@/simulation/space/liquid'
import { dam } from './watershed-sites'
import { build, place } from './z-labs'
import { metricSite } from './metric-sites'

export function waterScene(name: string) {
  const g = metricSite()
  const s = g.world.space
  if (name === 'hyd-empty') return g
  if (name === 'hyd-bank') {
    dam(g)
    for (let i = 0; i < 30 * 180; i++) stepLiquids(g, 1 / 30)
    return g
  }
  const still = name === 'hyd-still'
  if (!still && !['hyd-towers', 'hyd-control', 'hyd-local'].includes(name)) throw Error(name)
  let left = still ? 64 : 8
  const width = still ? 2 : 5
  const depth = still ? 2 : 3
  for (let y = 8; y < 44; y += depth + 1)
    for (let x = 6; x < 43; x += width + 1) {
      let clear = true
      for (let u = x; u < x + width; u++)
        for (let v = y; v < y + depth; v++) {
          if (getObstacle(g, u, v) || isHub(g, u, v)) clear = false
        }
      if (!clear) continue
      const at = (i = 0, j = 0, z = 0) => cellId(x + i, y + j, z)
      if (still) {
        build(g, shell(at(), 2, 2, 2))
        for (const i of [0, 1]) for (const j of [0, 1]) addLiquid(s, at(i, j), { water: CELL_L / 2 }, 25)
      } else {
        // A gravity leg east through the upper and lower tank walls.
        // A separate, pumped westbound leg returns the collected liquid.
        build(g, [
          ...[0, 4].flatMap((i) => shell(at(i), 1, 1, 4).filter((p) => p.dir !== UP)),
          { action: 'panel', cell: at(), dir: 1, material: 'iron', height: 0, fitting: 'outlet' },
          { action: 'panel', cell: at(4), dir: 3, material: 'iron', height: 0, fitting: 'inlet' },
          { action: 'panel', cell: at(4), dir: 2, material: 'iron', height: 0, fitting: 'pipe' },
          { action: 'panel', cell: at(), dir: 2, material: 'iron', height: 0, fitting: 'inlet' },
        ])
        for (let z = 0; z < 3; z++) addLiquid(s, at(0, 0, z), { water: CELL_L * (z === 2 ? 0.7 : 1) }, 25)
        addLiquid(s, at(4), { water: CELL_L * 0.92 }, 25)
        const x0 = x - 14,
          y0 = y - 20
        for (let i = 1; i <= 3; i++) place(g, x0 + i, y0, 0, 'pipe')
        for (let i = 0; i <= 4; i++) place(g, x0 + i, y0 + 1, 0, 'pipe')
        place(g, x0 + 4, y0 + 2, 0, 'terminal')
        place(g, x0 + 3, y0 + 2, 0, 'solar')
        const pump = place(g, x0 + 4, y0, 0, 'pump', 2)
        if (pump.type !== 'pump') throw Error(name)
        if (name === 'hyd-control')
          pump.control = {
            x,
            y,
            signal: 'depth',
            probe: { kind: 'cell', z: 1 },
            low: 1.65,
            high: 1.8,
            above: false,
            running: true,
          }
        if (name === 'hyd-local')
          pump.control = { x: x + 1, y, signal: 'pressure', low: 0.1, high: 0.5, above: false, running: true }
      }
      if (!--left) {
        recomputePowerGrid(g)
        return g
      }
    }
  throw Error('基准地图空间不足')
}
