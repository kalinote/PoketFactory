import { isContainer } from '@/buildings/guards'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { Fitting } from '@/core/types/space'
import { PIPE_CAP_L } from '@/data/balance'
import { CELL_L } from '@/data/scale'
import { getLiquidTotal, syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { addLiquid } from '@/simulation/space/matter'
import { shell, type FaceEdit } from '@/world/space/edit'
import { buildingAt, panelAt, UP } from '@/world/space/geometry'
import { drySite } from '../../scripts/metric-sites'
import { at, build, place } from './z-helpers'

export function column(x: number, z = 0, levels = 4) {
  return shell(at(x, 0, z), 1, 1, levels).filter((p) => p.dir !== UP)
}

export function port(x: number, dir: 1 | 3, fitting: Fitting = 'tap', z = 0): FaceEdit {
  return { action: 'panel', fitting, cell: at(x, 0, z), dir, material: 'iron', height: 0 }
}

export function fillColumn(g: GameState, x: number, depth: number, z = 0, fluid = 'water', temp = 25) {
  for (let k = 0; k < depth; k++)
    addLiquid(g.world.space, at(x, 0, z + k), { [fluid]: Math.min(1, depth - k) * CELL_L }, temp)
}

export function pipeAt(g: GameState, id: number) {
  const b = buildingAt(g.world, id)
  if (!isContainer(b)) throw Error('缺少管段 ' + id)
  return b
}

export function charge(g: GameState, id: number, map: Amounts = { water: PIPE_CAP_L }, temp = 25) {
  const b = pipeAt(g, id)
  b.fluids = { ...map }
  b.temp = temp
  syncLegacyFluidFields(b)
  return b
}

export function row(left = 1, right = 0, unit: 'pipe' | 'hydro_turbine' | 'valve' = 'pipe', primed = false) {
  const g = drySite()
  build(g, [...column(0, 0, Math.max(4, Math.ceil(left) + 1)), ...column(4), port(0, 1), port(4, 3)])
  const a = place(g, 1, 0, 0, 'pipe'),
    b = place(g, 2, 0, 0, unit),
    d = place(g, 3, 0, 0, 'pipe')
  if (a.type !== 'pipe' || d.type !== 'pipe') throw Error()
  const s = g.world.space
  fillColumn(g, 0, left)
  fillColumn(g, 4, right)
  if (primed) for (const x of [1, 2, 3]) if (isContainer(buildingAt(g.world, at(x)))) charge(g, at(x))
  const source = panelAt(s, at(), 1)!,
    target = panelAt(s, at(4), 3)!
  const total = () => [a, b, d].reduce((n, p) => n + (isContainer(p) ? getLiquidTotal(p.fluids) : 0), 0)
  return { g, s, source, target, a, b, d, total }
}

export function siphon(g = drySite()) {
  build(g, [
    ...column(0),
    ...column(4),
    port(0, 1, 'outlet'),
    port(4, 3, 'inlet'),
    ...[1, 2, 3].map((x): FaceEdit => ({
      action: 'panel',
      cell: at(x),
      dir: UP,
      material: 'iron',
      fitting: x === 2 ? 'wall' : 'pipe',
    })),
    { action: 'panel', cell: at(2, -1), dir: UP, material: 'iron', fitting: 'wall' },
    { action: 'dig', cell: at(1, 1, -1) },
  ])
  const s = g.world.space
  fillColumn(g, 0, 0.9)
  addLiquid(s, at(1, 1, -1), { water: 2000 }, 25)
  const ids = [at(1), at(1, 0, 1), at(2, 0, 1), at(3, 0, 1), at(3)]
  for (const x of [1, 3]) place(g, x, 0, 0, 'pipe')
  for (const x of [1, 2, 3]) place(g, x, 0, 1, 'pipe')
  const pump = place(g, 1, 1, 0, 'pump', 0)
  place(g, 1, 2, 0, 'terminal')
  if (pump.type !== 'pump') throw Error()
  const source = panelAt(s, at(), 1)!,
    target = panelAt(s, at(4), 3)!
  const total = () => ids.reduce((n, id) => n + getLiquidTotal(pipeAt(g, id).fluids), 0)
  return { g, s, source, target, ids, pump, total }
}
