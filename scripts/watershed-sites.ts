// Test-only arrangements. No scenario loader exists in the application.
import type { GameState } from '@/core/types/game'
import { cellId, liquidAt, siteOf } from '@/world/space/geometry'
import type { Edit, FaceEdit } from '@/world/space/edit'
import { initializeWatershed } from '@/world/watershed'
import { sandbox } from './empty-site'
import { build, lab, place } from './z-labs'
import { createBuilding } from '@/buildings/factory'
import { setBuildingAt } from '@/world/grid'

export function river(liters = 1000) {
  const g = sandbox(liters)
  initializeWatershed(g, 'new')
  return g
}
export const dig = (x: number, y: number, z: number): Edit => ({ action: 'dig', cell: cellId(x, y, z) })
export const channelGate: FaceEdit = {
  action: 'panel',
  cell: cellId(26, 33, -1),
  dir: 0,
  material: 'iron',
  fitting: 'wall',
}
export function earthworks(g: GameState, open = true) {
  const pit: Edit[] = []
  for (let y = 30; y <= 32; y++) for (let x = 25; x <= 28; x++) pit.push(dig(x, y, -1), dig(x, y, -2))
  const pool = build(g, pit)
  const ditch = open ? build(g, [dig(26, 33, -1), dig(26, 34, -1)]) : null
  return { pool, ditch }
}
export function pondStock(g: GameState) {
  let sum = 0
  for (let y = 30; y <= 32; y++)
    for (let x = 25; x <= 28; x++)
      for (let z = -2; z <= 0; z++) sum += liquidAt(g.world.space, cellId(x, y, z))
  return sum
}
export function dam(g: GameState) {
  const panels: FaceEdit[] = []
  for (const id of g.world.space.liquids.keys()) {
    const p = siteOf(id)
    if (p.x === 41 && p.y >= 36)
      panels.push({ action: 'panel', cell: id, dir: 1, material: 'iron', fitting: 'wall' })
  }
  build(g, panels)
  return panels
}

export function original(tunnel: boolean) {
  const g = lab()
  place(g, 5, 14, 0, 'pump')
  place(g, 6, 14, 0, 'tank')
  place(g, 5, 13, 0, 'terminal')
  place(g, 6, 13, 0, 'solar')
  if (tunnel) build(g, [dig(19, 34, -2)])
  const marker = createBuilding('placeholder', 0)
  marker.missing = ['removed_v1']
  setBuildingAt(g, 16, 20, marker)
  g.economy.coins = 217
  g.world.space.enabled = true
  return g
}
