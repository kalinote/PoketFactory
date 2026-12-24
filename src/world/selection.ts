import type { Box } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Panel } from '@/core/types/space'
import { needsDrain } from './placement'
import { COSTS } from '@/data/buildings'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { getBuildingAt, isHub, setBuildingAt } from './grid'
import { cellId, faceKey, FACES, ground, heightOf, panelAt, siteOf, UP } from './space/geometry'
import { editSpace } from './space/edit'
import { exposure } from './space/exposure'

export function getBoxBounds(box: Box) {
  return {
    minX: Math.min(box.x1, box.x2),
    maxX: Math.max(box.x1, box.x2),
    minY: Math.min(box.y1, box.y2),
    maxY: Math.max(box.y1, box.y2),
  }
}

export const groups = ['building', 'wall', 'floor', 'roof'] as const
export type Group = (typeof groups)[number]
export function panelGroup(p: Panel) {
  return p.dir < UP ? 'wall' : p.dir === UP ? 'roof' : 'floor'
}

// The box owns the selected storey, including both sides of its perimeter.
// Shared edges are counted once. A slab belongs to the level that built it.
export function targetsInBox(game: GameState, box: Box, single?: Panel | null) {
  const { minX, maxX, minY, maxY } = getBoxBounds(box)
  const { level, space } = game.world
  if (single)
    return { buildings: [], panels: panelAt(space, single.cell, single.dir) === single ? [single] : [] }
  const buildings = []
  const panels = new Set<Panel>()
  for (let y = minY; y <= maxY; y++)
    for (let x = minX; x <= maxX; x++) {
      const b = getBuildingAt(game, x, y)
      if (b && !isHub(game, x, y)) buildings.push({ x, y, b })
      if (!space.panels.size) continue
      const id = cellId(x, y, level)
      for (const d of FACES) {
        const p = panelAt(space, id, d)
        if (p && heightOf(p.cell) === level) panels.add(p)
      }
    }
  return { buildings, panels: [...panels] }
}
export type DemolitionTargets = ReturnType<typeof targetsInBox>
export function filterTargets(all: DemolitionTargets, excluded: ReadonlySet<Group>): DemolitionTargets {
  return {
    buildings: excluded.has('building') ? [] : all.buildings,
    panels: all.panels.filter((p) => !excluded.has(panelGroup(p))),
  }
}

// Validate supports against the final layout. Removing an appliance and
// its bracket together is legal, removing a neighbouring support may not be.
function withoutMachines(game: GameState, { buildings }: DemolitionTargets) {
  if (!buildings.length) return game
  const w = game.world
  const grid = w.grid.map((row) => row.slice())
  for (const { x, y } of buildings) grid[y]![x] = null
  if (!w.level) return { ...game, world: { ...w, grid } }
  const levels = new Map(w.space.levels)
  levels.set(w.level, { ...w, grid })
  return { ...game, world: { ...ground(w), space: { ...w.space, levels } } }
}

export function previewDemolition(game: GameState, targets: DemolitionTargets) {
  const { buildings, panels } = targets
  const count = buildings.length + panels.length
  const edits = panels.map(({ cell, dir }) => ({ action: 'remove' as const, cell, dir }))
  const warning = exposure(game, edits)
  const machineRefund = game.runtime.creativeMode ? 0 : buildings.reduce((n, { b }) => n + COSTS[b.type], 0)
  const fail = (error: string) => ({
    count,
    error,
    warning,
    totalRefund: 0,
    draft: undefined,
    signature: undefined,
  })
  if (!count) return fail('请选择要拆除的项目')
  if (buildings.some(({ b }) => needsDrain(game, b))) return fail('请先排空管道、储罐和设备缓冲')
  const result = edits.length ? editSpace(withoutMachines(game, targets), edits, true) : null
  if (result && !result.ok) return fail(result.reason)
  const totalRefund = machineRefund - (result?.cost ?? 0)
  const signature = JSON.stringify([
    game.world.level,
    game.runtime.creativeMode,
    totalRefund,
    warning,
    buildings.map(({ x, y, b }) => [x, y, b.type]),
    panels.map((p) => [faceKey(game.world.space, p.cell, p.dir), p.material, p.fitting]),
  ])
  return { count, totalRefund, error: '', warning, draft: result?.draft, signature }
}

// All writes happen after validation. Only the panel map and heat ledger
// change in a removal-only spatial draft; keep the live grids and media.
export function demolishTargets(game: GameState, targets: DemolitionTargets, expected?: string) {
  const plan = previewDemolition(game, targets)
  if (plan.error || (expected !== undefined && plan.signature !== expected)) {
    game.emit({ type: 'toast', message: plan.error || '现场已变化，请核对新预览' })
    return null
  }
  const { count, totalRefund, draft } = plan
  const { buildings, panels } = targets
  if (
    buildings.some(({ x, y, b }) => getBuildingAt(game, x, y) !== b) ||
    panels.some((p) => panelAt(game.world.space, p.cell, p.dir) !== p)
  )
    return null
  if (draft) {
    const s = game.world.space
    s.panels = draft.space.panels
    Object.assign(s.ledger, draft.space.ledger)
    s.revision++
  }
  for (const { x, y } of buildings) setBuildingAt(game, x, y, null)
  game.economy.coins += totalRefund
  if (buildings.length) recomputePowerGrid(game)
  if (draft) game.emit({ type: 'terrain' })
  for (const { x, y } of buildings) {
    game.emit({ type: 'removed', x, y })
    game.emit({ type: 'spark', x: x + 0.5, y: y + 0.5, color: '#f87171' })
  }
  const points = [...buildings, ...panels.map((p) => siteOf(p.cell))]
  game.emit({
    type: 'float',
    x: points.reduce((n, p) => n + p.x + 0.5, 0) / count,
    y: points.reduce((n, p) => n + p.y + 0.5, 0) / count,
    text: game.runtime.creativeMode ? `拆除 ${count}` : `+$${totalRefund}`,
    color: '#34d399',
  })
  game.emit({ type: 'demolish' })
  game.emit({ type: 'save' })
  game.emit({ type: 'hud' })
  return { count, totalRefund }
}

// Existing machinery commands address equipment only.
export function demolishBox(game: GameState, box: Box) {
  const { buildings } = targetsInBox(game, box)
  return buildings.length ? demolishTargets(game, { buildings, panels: [] }) : null
}
