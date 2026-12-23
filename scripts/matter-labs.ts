import type { GameState } from '@/core/types/game'
import { P_ATM_BAR } from '@/data/balance'
import { setAirStock } from '@/simulation/environment/air'
import { molesPerUnit } from '@/simulation/fluid/balance'
import { injectLiquid } from '@/simulation/space/liquid'
import { shell } from '@/world/space/edit'
import { DOWN, UP, gasVolume } from '@/world/space/geometry'
import { at, bottom, build, lab, place } from './z-labs'

// Reproducible initial conditions only. These labs have no per-tick code.
function cover(g: GameState, id: number, temp: number, absolute = P_ATM_BAR) {
  const n = (((gasVolume(g.world, id) * absolute) / P_ATM_BAR) * 298.15) / (temp + 273.15)
  setAirStock(g, id, { n2: n }, temp)
}
function foundation(g: GameState) {
  build(
    g,
    [0, 1, 2].map((i) => ({ action: 'dig', cell: at(i, 0, -1) })),
  )
}
function heat(g: GameState, target: number) {
  const b = place(g, 0, 0, -1, 'smelter')
  if (b.type === 'smelter') b.targetTempC = target
  place(g, 1, 0, -1, 'terminal')
  place(g, 2, 0, -1, 'solar')
}
export function layersLab() {
  const g = lab()
  build(g, [
    ...shell(at(), 1, 1, 1, 'insulated'),
    {
      action: 'panel',
      cell: at(),
      dir: 3,
      material: 'iron',
      fitting: 'outlet',
      opening: 0.02,
      height: 0.1,
      span: 0.1,
    },
    {
      action: 'panel',
      cell: at(),
      dir: 1,
      material: 'iron',
      fitting: 'outlet',
      opening: 0.02,
      height: 0.55,
      span: 0.1,
    },
  ])
  injectLiquid(g, at(), { water: 300, ch3oh: 100, hexadecane: 300 }, 25, 8)
  cover(g, at(), 25, 1.5)
  place(g, -1, 0, 0, 'pipe', 3)
  place(g, 1, 0, 0, 'pipe')
  return g
}
export function distilLab() {
  const g = lab(100)
  foundation(g)
  // Two independent cups joined only by a gas window above the liquid.
  build(g, [
    ...shell(at(), 1, 1, 1, 'insulated'),
    ...shell(at(1), 1, 1, 1, 'iron').filter((p) => p.dir !== 3),
    { action: 'panel', cell: at(), dir: 1, material: 'insulated', fitting: 'valve', height: 0.85 },
    bottom,
  ])
  const feed = { water: 210 / molesPerUnit('water'), ch3oh: 90 / molesPerUnit('ch3oh') }
  injectLiquid(g, at(), feed, 90, 5)
  cover(g, at(), 90)
  cover(g, at(1), 20, 0.8)
  heat(g, 155)
  return g
}
export function castingLab() {
  const g = lab(100)
  foundation(g)
  build(g, [
    ...shell(at(), 1, 1, 1, 'insulated'),
    { ...bottom, opening: 0 },
    {
      action: 'panel',
      cell: at(),
      dir: 1,
      material: 'iron',
      fitting: 'outlet',
      opening: 0.01,
      height: 0.012,
      span: 0.016,
    },
  ])
  injectLiquid(g, at(), { molten_lead: 5 }, 350, 5)
  cover(g, at(), 25, 1.6)
  place(g, 1, 0, 0, 'pipe')
  heat(g, 580)
  return g
}
export function saltLab() {
  const g = lab(100)
  foundation(g)
  build(g, [
    ...shell(at(), 1, 1, 1, 'insulated'),
    { ...bottom, dir: DOWN },
    { action: 'panel', cell: at(), dir: UP, material: 'insulated', fitting: 'valve', opening: 1 },
  ])
  injectLiquid(g, at(), { feso4: 6, water: 4.6 }, 95, 4)
  cover(g, at(), 95)
  heat(g, 275)
  return g
}
export const labs = { layers: layersLab, distil: distilLab, casting: castingLab, salt: saltLab }
