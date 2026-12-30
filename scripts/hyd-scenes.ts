// Bench fixtures only. Load through benchmark-z.ts with hyd-empty,
// hyd-bank, hyd-towers, hyd-control (hyd-local on older builds), hyd-still.
import { workshopColumn } from './column'
import { addGrain } from '@/simulation/space/particles'
import { groupOf } from '@/simulation/fluid/liquids'
import { faceKey, panelAt } from '@/world/space/geometry'
import { screenLoad } from '@/world/space/links'
import { CELL_L } from '@/data/scale'
import { getOre, getObstacle, isHub } from '@/world/grid'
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
  if (name === 'proc-reflux' || name === 'proc-reflux-eight') {
    let left = name === 'proc-reflux' ? 1 : 8
    for (let y = 12; y < 40; y += 4)
      for (let x = 9; x < 41; x += 5) {
        if (
          Array.from({ length: 6 }, (_, i) => [x + (i % 3), y + Math.floor(i / 3)] as const).some(
            ([a, b]) => getOre(g, a, b) || getObstacle(g, a, b) || isHub(g, a, b),
          )
        )
          continue
        workshopColumn(g, x - 14, y - 20)
        if (!--left) return g
      }
    throw Error('多级接触仓场地不足')
  }
  if (name === 'hyd-empty') return g
  if (name === 'hyd-bank') {
    dam(g)
    for (let i = 0; i < 30 * 180; i++) stepLiquids(g, 1 / 30)
    return g
  }
  const process = ['proc-single', 'proc-eight', 'proc-still', 'proc-screens'].includes(name)
  const still = name === 'hyd-still' || process
  if (!still && !['hyd-towers', 'hyd-control', 'hyd-local', 'proc-control'].includes(name)) throw Error(name)
  let left = name === 'proc-single' ? 1 : name === 'proc-eight' ? 8 : still ? 64 : 8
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
      if (process) {
        const screen = name === 'proc-screens',
          quiet = name === 'proc-still'
        build(g, [
          ...shell(at(), 2, 2, 2),
          ...[0, 1].map((j) => ({
            action: 'panel' as const,
            cell: at(0, j),
            dir: 1 as const,
            material: 'iron' as const,
            fitting: screen
              ? ('sieve' as const)
              : quiet
                ? ('wall' as const)
                : j
                  ? ('baffle' as const)
                  : ('diffuser' as const),
            height: j ? 0.75 : 0.25,
            span: 0.5,
          })),
          ...[0, 1].map((j) => ({
            action: 'panel' as const,
            cell: at(0, j, 1),
            dir: 1 as const,
            material: 'iron' as const,
            fitting: 'wall' as const,
          })),
        ])
        for (const j of [0, 1]) {
          for (const i of [0, 1])
            addLiquid(
              s,
              at(i, j),
              { water: CELL_L * (quiet || screen ? 0.5 : i ? 0.2 : 0.8) },
              quiet || screen || i ? 25 : 65,
            )
          if (screen) {
            const id = at(0, j)
            addGrain(s, id, {
              key: 'feso4',
              group: groupOf('water'),
              amount: 1,
              um: 240,
              temp: 25,
              face: faceKey(s, id, 1),
            })
            screenLoad(s, panelAt(s, id, 1)!)
          }
        }
      } else if (still) {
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
        if (name === 'hyd-control' || name === 'proc-control')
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
        if (name === 'proc-control' && pump.control) {
          const nodes = (g.world.space.nodes ??= [])
          const id = nodes.length + 1
          nodes.push(
            { id, op: 'test', sensor: { ...pump.control }, inputs: [] },
            { id: id + 1, op: 'delay', inputs: [id], seconds: 5 },
            { id: id + 2, op: 'valid', inputs: [id] },
            { id: id + 3, op: 'not', inputs: [id + 2] },
          )
          pump.control.logic = id + 1
          pump.control.trip = id + 3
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
