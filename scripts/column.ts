import type { Face, Fitting } from '@/core/types/space'
import type { GameState } from '@/core/types/game'
import { setAirStock } from '@/simulation/environment/air'
import { molesPerUnit } from '@/simulation/fluid/balance'
import { shell, type Edit, type FaceEdit } from '@/world/space/edit'
import { DOWN, UP, panelAt, gasVolume } from '@/world/space/geometry'
import { at, build, bottom, place } from './z-labs'
import { drySite, metricSite } from './metric-sites'
import { addLiquid } from '@/simulation/space/matter'
import { stepLiquids } from '@/simulation/space/liquid'
import { stepSpatialHeat } from '@/simulation/space/thermal'
import { stepMedia } from '@/simulation/environment/media'
import { startProcess } from '@/simulation/space/process'
import { faceKey } from '@/world/space/geometry'
import { plateCapacity } from '@/data/structure'
export const H = at(),
  T = at(0, 0, 1),
  V = at(1, 0, 1),
  B = at(1),
  C = at(1, 0, 2),
  R = at(0, 0, 2),
  P = at(2, 0, 2),
  D = at(2, 0, 1),
  K = at(0, 1, 1),
  L = at(0, 1)
export const train = [H, T, V, B, C, R, P, K, L, D]
export const panel = (cell: number, dir: Face, fitting: Fitting, opening = 1, height = 0): FaceEdit => ({
  cell,
  dir,
  fitting,
  action: 'panel',
  opening,
  height,
  material: 'insulated',
})
export function column(
  reflux = 0,
  bypass = 0,
  light = 'ch3oh',
  heavy = 'water',
  N = 2500,
  g = drySite(),
  offset = 0,
) {
  const s = g.world.space
  const edits: Edit[] = train.flatMap((id) => shell(id, 1, 1, 1, 'insulated'))
  edits.push(
    { ...panel(H, UP, 'diffuser', 1), porosity: 1, pore: 8000 },
    { ...panel(T, 1, 'baffle', 1 - bypass * 0.85, 0.55), span: 0.9 },
    panel(H, 1, 'valve', bypass, 0.9),
    panel(B, UP, 'riser', bypass, 0.2),
    { ...panel(V, UP, 'diffuser'), porosity: 1, pore: 8000 },
    panel(C, 3, 'spill', reflux),
    panel(C, 1, 'spill', 0.0032),
    panel(T, 2, 'spill', 1, 0.001),
    panel(L, 0, 'valve', 0, 0),
    ...[R, P, K].map((cell) => ({ action: 'remove' as const, cell, dir: DOWN as Face })),
    { ...panel(H, DOWN, 'wall'), material: 'copper' },
    ...[UP, 0, 2].map((dir) => ({ ...panel(C, dir as Face, 'wall'), material: 'copper' as const })),
  )
  build(g, offset ? edits.map((e) => ({ ...e, cell: e.cell + offset })) : edits)
  addLiquid(
    s,
    H + offset,
    { [heavy]: (0.7 * N) / molesPerUnit(heavy), [light]: (0.3 * N) / molesPerUnit(light) },
    90,
  )
  for (const id of train) {
    const t = id === H ? 90 : id === T || id === V || id === B ? 75 : 20
    setAirStock(g, id + offset, { n2: ((gasVolume(g.world, id + offset) * 298.15) / (273.15 + t)) * 0.08 }, t)
  }
  return g
}
export function observe(g: GameState, goal = 375) {
  const s = g.world.space
  const m = startProcess(g, C, faceKey(s, C, 1), faceKey(s, C, 3), goal)
  if (!m) throw Error('无法确定计量边界')
  return m
}
// A playable benchmark with actual heat transfer to the environment.
// Only initial stock and plate temperatures are set. No per-tick controls.
export function workshopColumn(g = metricSite(), dx = 0, dy = 0) {
  const offset = at(dx, dy) - H
  build(
    g,
    [0, 1, 2].map((i) => ({ action: 'dig', cell: at(dx + i, dy, -1) })),
  )
  column(0.012, 0, 'ch3oh', 'water', 2500, g, offset)
  build(g, [{ ...bottom, cell: H + offset }])
  const heater = place(g, dx, dy, -1, 'smelter')
  if (heater.type === 'smelter') heater.targetTempC = 120
  place(g, dx + 1, dy, -1, 'terminal')
  place(g, dx + 2, dy, -1, 'solar')
  const s = g.world.space
  for (const d of [0, 2, UP] as const) panelAt(s, C + offset, d)!.temp = 10
  if (!s.process) startProcess(g, C + offset, faceKey(s, C + offset, 1), faceKey(s, C + offset, 3), 125)
  return g
}
// Fixed test boundaries for comparative runs only.
export function tick(g: GameState, dt = 1 / 30, cooling = true, power = 2700, cold = 10) {
  const s = g.world.space
  s.elapsed += dt
  const bot = panelAt(s, H, DOWN)!
  const q = Math.min(power * dt, Math.max(0, (170 - bot.temp) * plateCapacity(s.scale, bot)))
  bot.temp += q / plateCapacity(s.scale, bot)
  let out = 0
  if (cooling)
    for (const d of [0, 2, UP] as const) {
      const p = panelAt(s, C, d)!
      out += (p.temp - cold) * plateCapacity(s.scale, p)
      p.temp = cold
    }
  stepLiquids(g, dt)
  stepSpatialHeat(g, dt)
  stepMedia(g, dt)
  return { q, out }
}
