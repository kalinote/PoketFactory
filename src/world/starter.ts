import type { AirMap } from '@/core/types/air'
import { createBuilding } from '@/buildings/factory'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import type { Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY } from '@/data/balance'
import { getOrderSpec } from '@/progression/stages'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import {
  getBuildingAt,
  getObstacle,
  getOre,
  inBounds,
  isHub,
  keyOf,
  makeEmptyGrid,
  parseKey,
  setBuildingAt,
} from '@/world/grid'
import { placeRuins } from './ruins'
import { generateMapFromSeed } from '@/world/map'

export function setupStarterFactory(
  game: GameState,
  seedOverride: string | null = null,
  atmosphere?: AirMap,
  rivers = false,
  version: 1 | 2 = rivers ? 2 : 1,
) {
  generateMapFromSeed(
    game,
    seedOverride !== null ? seedOverride : game.world.mapSeed,
    atmosphere,
    rivers,
    version,
  )
  game.world.grid = makeEmptyGrid()
  game.economy.coins = 120
  game.progress.orderIndex = 0
  game.progress.orderProgress = 0
  game.progress.stageIndex = 0
  game.progress.stageProg = {}
  game.progress.studies = undefined
  game.progress.activePerks = []
  game.progress.pendingPerkChoices = []
  game.progress.freeContracts = []
  game.progress.selectedContractIdx = 0
  game.economy.deliveredFluids = {}
  game.economy.hubFluidCoinFrac = 0
  game.progress.currentOrder = getOrderSpec(0)
  game.emit({ type: 'reset-view' })
  game.economy.deliveredCounts = {}

  // Find shortest path from any Iron Ore tile to the Hub via BFS
  const distMap = new Map<string, number>()
  const nextStep = new Map<string, Position & { dir: number }>()
  const q: Position[] = []
  for (const hk of game.world.hubTiles) {
    const [cx, cy] = parseKey(hk)
    distMap.set(hk, 0)
    q.push({ x: cx, y: cy })
  }
  let bestIron = null
  let head = 0
  while (head < q.length) {
    const cur = requiredAt(q, head++)
    const ck = keyOf(cur.x, cur.y)
    const cd = distMap.get(ck) ?? 0
    for (const d of DIRECTIONS) {
      const nx = cur.x + DX[d]
      const ny = cur.y + DY[d]
      const nk = keyOf(nx, ny)
      if (!inBounds(nx, ny) || game.world.obstacles[nk] || distMap.has(nk)) continue
      distMap.set(nk, cd + 1)
      nextStep.set(nk, { x: cur.x, y: cur.y, dir: (d + 2) % 4 })
      if (game.world.ores[nk] === 'iron_ore' && !bestIron && cd + 1 >= 2) {
        bestIron = { x: nx, y: ny }
      }
      if (!game.world.hubTiles.has(nk)) q.push({ x: nx, y: ny })
    }
  }

  if (bestIron) {
    let cur = bestIron
    let stepIdx = 0
    while (cur && !game.world.hubTiles.has(keyOf(cur.x, cur.y)) && stepIdx < 20) {
      const ns = nextStep.get(keyOf(cur.x, cur.y))
      if (!ns) break
      if (stepIdx === 0) {
        setBuildingAt(game, cur.x, cur.y, createBuilding('miner', ns.dir))
      } else {
        const belt = createBuilding('belt', ns.dir)
        setBuildingAt(game, cur.x, cur.y, belt)
        if (stepIdx === 1) {
          belt.item = {
            temp: AMBIENT_TEMP,
            type: 'iron_ore',
            progress: 0.35,
            fromDir: (ns.dir + 2) % 4,
            moved: false,
          }
        }
      }
      cur = { x: ns.x, y: ns.y }
      stepIdx++
    }
    // Place a starter Solar + Wireless Terminal near the starter Miner so it runs immediately
    const candidates = []
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const px = bestIron.x + dx
        const py = bestIron.y + dy
        if (
          inBounds(px, py) &&
          !isHub(game, px, py) &&
          !getObstacle(game, px, py) &&
          !getOre(game, px, py) &&
          !getBuildingAt(game, px, py)
        ) {
          candidates.push({ x: px, y: py, d: Math.abs(dx) + Math.abs(dy) })
        }
      }
    }
    candidates.sort((a, b) => a.d - b.d)
    const [first, second] = candidates
    if (first && second) {
      setBuildingAt(game, first.x, first.y, createBuilding('terminal', 0))
      setBuildingAt(game, second.x, second.y, createBuilding('solar', 0))
    }
  }
  if (version === 2) placeRuins(game)
  recomputePowerGrid(game)
}
