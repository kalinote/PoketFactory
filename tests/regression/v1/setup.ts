import { resetDOM, store } from '../dom'

import { handleEvent } from '@/app/events'
import { game } from '@/app/session'
import { mulberry32 } from '@/core/random'
import { createGame } from '@/core/state'
import type { Building } from '@/core/types/building'
import type { BuildingId } from '@/data/buildings'
import { loadGame } from '@/persistence/local'
import { SAVE_VERSION as GAME_VERSION, SAVE_KEY } from '@/persistence/version'
import { ui } from '@/ui/state'
import { getBuildingAt, getObstacle, getOre, isHub, setBuildingAt } from '@/world/grid'
import assert from 'node:assert'
import { beforeEach } from 'vitest'

const initialUI = { ...ui }

function hasType<K extends BuildingId>(b: Building | null, type: K): b is Building<K> {
  return b?.type === type
}

export function placed<K extends BuildingId>(type: K, x: number, y: number) {
  const b = getBuildingAt(game, x, y)
  if (!hasType(b, type)) throw new Error(`期待 (${x}, ${y}) 为 ${type}，实际为 ${b?.type}`)
  return b
}

export const selectCell = (x: number, y: number) => {
  ui.selectedCell = { x, y }
}

beforeEach(() => {
  Object.assign(game, createGame({ storage: localStorage, emit: handleEvent, random: mulberry32(462) }))
  Object.assign(ui, initialUI, { particles: [], incomeLog: [], cachedWaterTiles: [] })
  resetDOM()
  assert.strictEqual(GAME_VERSION, 1, 'GAME_VERSION === 1')
  store[SAVE_KEY] = JSON.stringify({
    mapSeed: 'F-2026',
    coins: 100,
    orderIndex: 0,
    orderProgress: 0,
    buildings: [],
  })
  assert.ok(loadGame(game))
  for (let y = 5; y < 22; y++) for (let x = 5; x < 22; x++) setBuildingAt(game, x, y, null)
})
export const clearArea = (x0: number, y0: number, w: number, h: number) => {
  for (let dy = 0; dy < h; dy++)
    for (let dx = 0; dx < w; dx++) {
      if (!isHub(game, x0 + dx, y0 + dy)) setBuildingAt(game, x0 + dx, y0 + dy, null)
    }
}
export function findClearRow(startY: number) {
  for (let y = startY; y < 44; y++) {
    let ok = true
    for (let x = 2; x <= 10; x++) {
      if (isHub(game, x, y) || getObstacle(game, x, y) || getOre(game, x, y)) {
        ok = false
        break
      }
    }
    if (ok) return y
  }
  throw new Error('测试地图中找不到连续空地')
}
