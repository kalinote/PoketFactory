import { createBuilding } from '@/buildings/factory'
import type { Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY } from '@/data/balance'
import { getOrderSpec } from '@/progression/stages'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { getOre, inBounds, isHub, keyOf, makeEmptyGrid } from '@/world/grid'
import { generateMapFromSeed, getObstacle } from '@/world/map'

export function setupStarterFactory(game: GameState, seedOverride: string | null = null) {
  generateMapFromSeed(game, seedOverride !== null ? seedOverride : game.world.mapSeed)
  game.world.grid = makeEmptyGrid()
  game.economy.coins = 120
  game.progress.orderIndex = 0
  game.progress.orderProgress = 0
  game.progress.stageIndex = 0
  game.progress.stageProg = {}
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
    const [cx, cy] = hk.split(',').map(Number)
    distMap.set(hk, 0)
    q.push({ x: cx, y: cy })
  }
  let bestIron = null
  let head = 0
  while (head < q.length) {
    const cur = q[head++]
    const ck = keyOf(cur.x, cur.y)
    const cd = distMap.get(ck) ?? 0
    for (let d = 0; d < 4; d++) {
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
        game.world.grid[cur.y][cur.x] = createBuilding('miner', ns.dir)
      } else {
        const belt = createBuilding('belt', ns.dir)
        game.world.grid[cur.y][cur.x] = belt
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
          !game.world.grid[py][px]
        ) {
          candidates.push({ x: px, y: py, d: Math.abs(dx) + Math.abs(dy) })
        }
      }
    }
    candidates.sort((a, b) => a.d - b.d)
    if (candidates.length >= 2) {
      game.world.grid[candidates[0].y][candidates[0].x] = createBuilding('terminal', 0)
      game.world.grid[candidates[1].y][candidates[1].x] = createBuilding('solar', 0)
    }
  }
  recomputePowerGrid(game)
}
