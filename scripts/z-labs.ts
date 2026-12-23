// Reproducible saves. These use the same edit, pressure, placement and
// inventory calls as play. The simulation has no dependency on this file.
import { sandbox as lab } from '@/world/space/sandbox'
export { lab }
import type { GameState } from '@/core/types/game'
import { setAirStock } from '@/simulation/environment/air'
import { stepMedia } from '@/simulation/environment/media'
import { stepLiquids, injectLiquid } from '@/simulation/space/liquid'
import type { BuildingId } from '@/data/buildings'
import { getBuildingAt } from '@/world/grid'
import { placeAt } from '@/world/placement'
import { editSpace, shell, type Edit, type FaceEdit } from '@/world/space/edit'
import { cellId, DOWN, UP, siteOf } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'

export function injectWater(g: GameState, id: number, liters: number, temp: number, absolute: number) {
  return injectLiquid(g, id, { water: liters }, temp, absolute)
}
export const at = (x = 0, y = 0, z = 0) => cellId(14 + x, 20 + y, z)
export function build(g: GameState, edits: Edit[]) {
  const result = editSpace(g, edits)
  if (!result.ok) throw Error(result.reason + ' ' + result.cell)
  return result
}
export function place(g: GameState, x: number, y: number, z: number, type: BuildingId, d = 1) {
  const view = atLevel(g, z)
  if (!placeAt(view, 14 + x, 20 + y, type, d)) throw Error('无法安装 ' + type + ' ' + [x, y, z])
  return getBuildingAt(view, 14 + x, 20 + y)!
}
// Isothermal controls isolate the fluid solvers. The three imported saves
// continue with the full simulation, including heat and machinery.
export function settle(g: GameState, seconds: number, dt = 1 / 30) {
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    stepLiquids(g, dt)
    stepMedia(g, dt)
  }
}
export function feed(g: GameState, id: number, n: number, rate = 300, dt = 1 / 30) {
  for (let i = 0; i < 300 / dt && n > 1e-7; i++) {
    n -= injectWater(g, id, Math.min(n, rate * dt), 25, 12)
    settle(g, dt, dt)
  }
  if (n > 1e-6) throw Error('未注入 ' + n + ' L')
}
export function pool(dx = 0) {
  const ids: number[] = []
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 2; j++)
      for (let z = -2; z <= -1; z++) if (!(i === 2 && j === 1)) ids.push(at(dx + i, j, z))
  return ids
}
export function pondLab() {
  const g = lab()
  build(
    g,
    pool().map((cell) => ({ action: 'dig', cell })),
  )
  feed(g, at(1, 1), 7500, 600)
  settle(g, 45)
  return g
}
export function tankLab() {
  const g = lab()
  build(g, [
    ...shell(at(), 3, 3, 4),
    { action: 'panel', cell: at(1, 1, 3), dir: UP, material: 'iron', fitting: 'valve', opening: 0 },
    { action: 'panel', cell: at(), dir: 3, material: 'iron', fitting: 'inlet' },
    {
      action: 'panel',
      cell: at(2, 1),
      dir: 1,
      material: 'iron',
      fitting: 'outlet',
      height: 0.05,
      opening: 0,
    },
  ])
  feed(g, at(), 18000)
  settle(g, 60)
  place(g, -1, 0, 0, 'pipe')
  place(g, 3, 1, 0, 'tank')
  return g
}

export const bottom: FaceEdit = {
  action: 'panel',
  cell: at(),
  dir: DOWN,
  material: 'copper',
  fitting: 'heat',
}
export const inlet: FaceEdit = {
  action: 'panel',
  cell: at(),
  dir: 3,
  material: 'insulated',
  fitting: 'inlet',
  opening: 0.0065,
}
export const outlet: FaceEdit = {
  action: 'panel',
  cell: at(0, 0, 2),
  dir: 1,
  material: 'insulated',
  fitting: 'outlet',
  opening: 0.55,
}
export const relief: FaceEdit = {
  action: 'panel',
  cell: at(0, 0, 2),
  dir: UP,
  material: 'insulated',
  fitting: 'valve',
  opening: 0,
}

export function boilerLab(start = 12, supply = true, reserve = 650) {
  const g = lab()
  const edits: Edit[] = []
  for (let i = 0; i < 3; i++) {
    edits.push({ action: 'dig', cell: at(i, 0, -1) })
    for (let y = 0; y <= 1; y++)
      if (i || y)
        edits.push({ action: 'panel', cell: at(i, y, 2), dir: DOWN, material: 'insulated', fitting: 'wall' })
  }
  build(g, [
    ...edits,
    ...shell(at(), 1, 1, 3, 'insulated'),
    ...shell(at(-2), 1, 1, 1, 'insulated').filter((p) => p.dir !== UP),
    { action: 'panel', cell: at(-2), dir: 1, material: 'insulated', fitting: 'pipe' },
    bottom,
    { ...inlet, opening: supply ? inlet.opening : 0 },
    outlet,
    relief,
  ])
  injectWater(g, at(-2), reserve, 25, 10)
  injectWater(g, at(), start, 25, 10)
  const heater = place(g, 0, 0, -1, 'smelter')
  if (heater.type === 'smelter') heater.targetTempC = 430
  place(g, 1, 0, -1, 'terminal')
  place(g, 2, 0, -1, 'solar')
  if (reserve) place(g, -2, 0, 0, 'pump')
  place(g, -1, 0, 0, 'pipe')
  place(g, -2, 1, 0, 'terminal')
  place(g, -1, 1, 0, 'solar')
  place(g, 1, 0, 2, 'turbine')
  place(g, 2, 0, 2, 'vent')
  place(g, 0, 1, 2, 'terminal')
  place(g, 1, 1, 2, 'intake')
  place(g, 2, 1, 2, 'vent')
  return g
}

export function mixedLab() {
  // 24 columns, each with a full bottom cell and a partially filled upper
  // cell. A miscible pair, dissolved salt and an immiscible phase share
  // the same volume. Open six roof plates at the end of the warm-up.
  const g = lab(),
    panels = shell(cellId(12, 16, 0), 6, 4, 2, 'insulated')
  build(g, panels)
  const ids: number[] = []
  for (let x = 12; x < 18; x++)
    for (let y = 16; y < 20; y++) {
      const bottom = cellId(x, y, 0),
        top = cellId(x, y, 1)
      setAirStock(g, bottom, {}, 25)
      if (injectLiquid(g, bottom, { water: 500, ch3oh: 300, feso4: 100, hexadecane: 100 }, 25, 5) < 999.999)
        throw Error('混液初态缺料')
      injectLiquid(g, top, { water: 180, ch3oh: 80, hexadecane: 40 }, 25, 5)
      ids.push(top)
    }
  // First displace ambient gas with the liquid. Only then equalise all
  // sealed headspaces so the last pour cannot pre-compress an adjacent one.
  for (const id of ids) setAirStock(g, id, { n2: 1120, o2: 280 }, 25)
  const holes = panels
    .filter((p) => p.dir === UP && siteOf(p.cell).y === 16)
    .map((p) => ({ action: 'remove' as const, cell: p.cell, dir: p.dir }))
  return { g, ids, holes }
}
