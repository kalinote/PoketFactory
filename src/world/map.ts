import { METRIC } from '@/data/scale'
import { generateChannel, initializeWatershed } from './watershed'
import { createSpace, ground } from './space/geometry'
import { atmospherePreset, createAtmosphere } from '@/data/atmosphere'
import type { ItemId } from '@/data/items'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import { hashSeed, mulberry32, randomSeedString } from '@/core/random'
import type { Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { COLS, DX, DY, HUB_SIZE, ROWS } from '@/data/balance'
import { BIOMES } from '@/data/biomes'
import { initEnvTempGrid } from '@/simulation/environment/temperature'
import { inBounds, keyOf, parseKey } from '@/world/grid'

import { validateSeed } from './seed'

export function generateMapFromSeed(
  game: GameState,
  seedStr: string,
  atmosphere = atmospherePreset(),
  rivers = false,
  version: 1 | 2 = rivers ? 2 : 1,
) {
  game.world = ground(game.world)
  // Fresh playable worlds have hydrology. Planar seeds are also used to
  // rebuild the underlying terrain *before* decoding historical saves.
  game.world.space = createSpace(rivers ? METRIC : 'legacy')
  game.world.mapVersion = version === 2 ? 2 : undefined
  game.world.mapSeed = validateSeed((seedStr || '').trim() || randomSeedString(game))
  game.emit({ type: 'terrain' })
  const rng = mulberry32(hashSeed(game.world.mapSeed))

  game.world.currentBiome = BIOMES[Math.floor(rng() * BIOMES.length)] ?? BIOMES[0]
  game.world.hubTiles = new Set<string>()
  game.world.ores = {}
  game.world.obstacles = {}

  // 1. Place 4x4 Hub near center of 48x48 map
  const hx = Math.floor((COLS - HUB_SIZE) / 2) - 1 + Math.floor(rng() * 3) // 21..23
  const hy = Math.floor((ROWS - HUB_SIZE) / 2) - 1 + Math.floor(rng() * 3) // 21..23
  const hubCx = hx + (HUB_SIZE - 1) / 2,
    hubCy = hy + (HUB_SIZE - 1) / 2
  game.world.hubOrigin = { x: hx, y: hy }
  for (let dy = 0; dy < HUB_SIZE; dy++) {
    for (let dx = 0; dx < HUB_SIZE; dx++) {
      game.world.hubTiles.add(keyOf(hx + dx, hy + dy))
    }
  }

  const isNearHub = (x: number, y: number, pad = 2) =>
    x >= hx - pad && x <= hx + HUB_SIZE - 1 + pad && y >= hy - pad && y <= hy + HUB_SIZE - 1 + pad
  const distToHub = (x: number, y: number) => Math.hypot(x - hubCx, y - hubCy)

  // Compact organic blob grower (prefers frontier tiles with more blob neighbors for smooth shapes)
  const growOrganicBlob = (
    sx: number,
    sy: number,
    targetSize: number,
    canUse: (x: number, y: number) => boolean,
    onAdd: (x: number, y: number) => void,
  ) => {
    const cells = [{ x: sx, y: sy }]
    const inBlob = new Set([keyOf(sx, sy)])
    onAdd(sx, sy)
    for (let iter = 0; iter < targetSize * 8 && cells.length < targetSize; iter++) {
      const cands = []
      for (const c of cells) {
        for (const d of DIRECTIONS) {
          const nx = c.x + DX[d],
            ny = c.y + DY[d]
          const nk = keyOf(nx, ny)
          if (!inBounds(nx, ny) || inBlob.has(nk) || !canUse(nx, ny)) continue
          let adj = 0
          for (const dd of DIRECTIONS) {
            if (inBlob.has(keyOf(nx + DX[dd], ny + DY[dd]))) adj++
          }
          cands.push({ x: nx, y: ny, k: nk, w: adj >= 2 ? 5 : 1 })
        }
      }
      if (!cands.length) break
      let totW = 0
      for (const cd of cands) totW += cd.w
      let pick = rng() * totW
      let chosen = requiredAt(cands, 0)
      for (const cd of cands) {
        pick -= cd.w
        if (pick <= 0) {
          chosen = cd
          break
        }
      }
      inBlob.add(chosen.k)
      onAdd(chosen.x, chosen.y)
      cells.push({ x: chosen.x, y: chosen.y })
    }
    return cells
  }

  // 2. Water generation: 1 guaranteed starter lake + 1 meandering outer river + 4-5 distributed lakes
  const waterCenters = []
  const canPlaceWater = (x: number, y: number, hubPad = 4) =>
    inBounds(x, y) && !isNearHub(x, y, hubPad) && !game.world.obstacles[keyOf(x, y)]

  // 2a. Guaranteed starter lake (dist 7.5..12 from Hub) for accessible early steam/cooling
  const starterWaterAngle = rng() * Math.PI * 2
  for (let tries = 0; tries < 60; tries++) {
    const ang = starterWaterAngle + (rng() - 0.5) * 0.9
    const r = 8 + rng() * 4
    const sx = Math.round(hubCx + Math.cos(ang) * r)
    const sy = Math.round(hubCy + Math.sin(ang) * r)
    if (!canPlaceWater(sx, sy, 4)) continue
    const sz = 10 + Math.floor(rng() * 5) // 10..14 tiles
    growOrganicBlob(
      sx,
      sy,
      sz,
      (x, y) => canPlaceWater(x, y, 4),
      (x, y) => {
        game.world.obstacles[keyOf(x, y)] = 'water'
      },
    )
    waterCenters.push({ x: sx, y: sy })
    break
  }

  // 2b. Meandering outer river across one outer flank (keeps >= 12 tiles from Hub)
  const riverHorizontal = rng() < 0.5
  const riverSide = rng() < 0.5 ? -1 : 1
  const riverBaseOffset = riverSide * (14 + rng() * 5)
  const riverPhase = rng() * Math.PI * 2
  const riverAmp = 2.5 + rng() * 2.5
  const riverStart = 3 + Math.floor(rng() * 6)
  const riverEnd = (riverHorizontal ? COLS : ROWS) - 4 - Math.floor(rng() * 6)
  for (let t = riverStart; t <= riverEnd; t++) {
    const wave = Math.sin(t * 0.19 + riverPhase) * riverAmp
    const cx = riverHorizontal ? t : Math.round(hubCx + riverBaseOffset + wave)
    const cy = riverHorizontal ? Math.round(hubCy + riverBaseOffset + wave) : t
    const halfW = Math.sin(t * 0.35 + riverPhase) > 0.3 ? 1 : 0
    for (let o = -halfW; o <= 1; o++) {
      const wx = riverHorizontal ? cx : cx + o
      const wy = riverHorizontal ? cy + o : cy
      if (inBounds(wx, wy) && distToHub(wx, wy) >= 11 && !game.world.hubTiles.has(keyOf(wx, wy))) {
        game.world.obstacles[keyOf(wx, wy)] = 'water'
      }
    }
  }

  // 2c. Distributed outer organic lakes (4..5 lakes spread across sectors)
  const extraLakes = 4 + Math.floor(rng() * 2)
  for (let l = 0; l < extraLakes; l++) {
    const sectorAng = (l / extraLakes) * Math.PI * 2 + rng() * 0.8
    for (let tries = 0; tries < 50; tries++) {
      const ang = sectorAng + (rng() - 0.5) * 1.1
      const r = 13 + rng() * 11
      const sx = Math.max(2, Math.min(COLS - 3, Math.round(hubCx + Math.cos(ang) * r)))
      const sy = Math.max(2, Math.min(ROWS - 3, Math.round(hubCy + Math.sin(ang) * r)))
      if (!canPlaceWater(sx, sy, 6)) continue
      if (waterCenters.some((wc) => Math.hypot(wc.x - sx, wc.y - sy) < 9)) continue
      const sz = 10 + Math.floor(rng() * 9) // 10..18 tiles
      growOrganicBlob(
        sx,
        sy,
        sz,
        (x, y) => canPlaceWater(x, y, 5),
        (x, y) => {
          game.world.obstacles[keyOf(x, y)] = 'water'
        },
      )
      waterCenters.push({ x: sx, y: sy })
      break
    }
  }

  // 3. Natural Rock outcrops/ridges (10..14 compact formations, clear of Hub & water shorelines)
  const isAdjacentToWater = (x: number, y: number) => {
    for (const d of DIRECTIONS) {
      if (game.world.obstacles[keyOf(x + DX[d], y + DY[d])] === 'water') return true
    }
    return false
  }
  const rockClusters = 10 + Math.floor(rng() * 5)
  for (let r = 0; r < rockClusters; r++) {
    for (let tries = 0; tries < 40; tries++) {
      const rx = 1 + Math.floor(rng() * (COLS - 2))
      const ry = 1 + Math.floor(rng() * (ROWS - 2))
      if (isNearHub(rx, ry, 5) || game.world.obstacles[keyOf(rx, ry)] || isAdjacentToWater(rx, ry)) continue
      const sz = 2 + Math.floor(rng() * 4) // 2..5 tiles
      growOrganicBlob(
        rx,
        ry,
        sz,
        (x, y) => !isNearHub(x, y, 5) && !game.world.obstacles[keyOf(x, y)] && !isAdjacentToWater(x, y),
        (x, y) => {
          game.world.obstacles[keyOf(x, y)] = 'rock'
        },
      )
      break
    }
  }

  // Keep historic seeds byte-for-byte on their original RNG path. New
  // deposits grow around the actual banks, never as scattered relocations.
  if (version === 2) generateChannel(game.world)

  // 4. Compute reachable open tiles from Hub via BFS + distance to nearest water tile
  const reachable = new Set<string>()
  const queue: Position[] = []
  for (const hk of game.world.hubTiles) {
    const [cx, cy] = parseKey(hk)
    for (const d of DIRECTIONS) {
      const nx = cx + DX[d],
        ny = cy + DY[d]
      const k = keyOf(nx, ny)
      if (inBounds(nx, ny) && !game.world.hubTiles.has(k) && !game.world.obstacles[k] && !reachable.has(k)) {
        reachable.add(k)
        queue.push({ x: nx, y: ny })
      }
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const cur = requiredAt(queue, head)
    for (const d of DIRECTIONS) {
      const nx = cur.x + DX[d],
        ny = cur.y + DY[d]
      const k = keyOf(nx, ny)
      if (inBounds(nx, ny) && !game.world.hubTiles.has(k) && !game.world.obstacles[k] && !reachable.has(k)) {
        reachable.add(k)
        queue.push({ x: nx, y: ny })
      }
    }
  }

  // Multi-source BFS from all water tiles to compute waterDist[y][x]
  const waterDist = Array.from({ length: ROWS }, () => new Array<number>(COLS).fill(999))
  const wq: Position[] = []
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (game.world.obstacles[keyOf(x, y)] === 'water') {
        requiredAt(waterDist, y)[x] = 0
        wq.push({ x, y })
      }
    }
  }
  for (let h = 0; h < wq.length; h++) {
    const cur = requiredAt(wq, h)
    const nd = requiredAt(requiredAt(waterDist, cur.y), cur.x) + 1
    for (const d of DIRECTIONS) {
      const nx = cur.x + DX[d],
        ny = cur.y + DY[d]
      if (inBounds(nx, ny) && (waterDist[ny]?.[nx] ?? 999) > nd) {
        requiredAt(waterDist, ny)[nx] = nd
        wq.push({ x: nx, y: ny })
      }
    }
  }

  // 5. Tiered & Spaced Ore Vein Generation (Starter Ring + Mid Industrial Ring + Outer Rich Mega-Veins)
  const veinCenters: (Position & { type: string })[] = []
  const previous = new Set<string>()
  const hasForeignOreNeighbor = (x: number, y: number, oreType: ItemId) => {
    for (const d of DIRECTIONS) {
      const key = keyOf(x + DX[d], y + DY[d])
      if (previous.has(key)) return true
      const ot = game.world.ores[key]
      if (ot && ot !== oreType) return true
    }
    return false
  }

  const placeSingleVein = (
    oreType: ItemId,
    minSize: number,
    maxSize: number,
    opts: {
      minDist?: number
      maxDist?: number
      minSpacing?: number
      targetAngle?: number | null
      angleSpread?: number
      maxWaterDist?: number
    } = {},
  ) => {
    const {
      minDist = 4.5,
      maxDist = 99,
      minSpacing = 5.5,
      targetAngle = null,
      angleSpread = Math.PI,
      maxWaterDist = 999,
    } = opts
    for (let tries = 0; tries < 140; tries++) {
      let ox, oy
      if (targetAngle !== null) {
        const ang = targetAngle + (rng() - 0.5) * angleSpread
        const r = minDist + rng() * Math.max(1, Math.min(maxDist, 24) - minDist)
        ox = Math.max(1, Math.min(COLS - 2, Math.round(hubCx + Math.cos(ang) * r)))
        oy = Math.max(1, Math.min(ROWS - 2, Math.round(hubCy + Math.sin(ang) * r)))
      } else {
        ox = 1 + Math.floor(rng() * (COLS - 2))
        oy = 1 + Math.floor(rng() * (ROWS - 2))
      }
      const k = keyOf(ox, oy)
      if (!reachable.has(k) || game.world.ores[k] || isNearHub(ox, oy, 3)) continue
      const dHub = distToHub(ox, oy)
      if (dHub < minDist || dHub > maxDist) continue
      if ((waterDist[oy]?.[ox] ?? 999) > maxWaterDist) continue
      if (hasForeignOreNeighbor(ox, oy, oreType)) continue
      const spacingRelax = tries > 90 ? minSpacing * 0.72 : minSpacing
      if (veinCenters.some((vc) => Math.hypot(vc.x - ox, vc.y - oy) < spacingRelax)) continue

      const sz = minSize + Math.floor(rng() * (maxSize - minSize + 1))
      const cells = growOrganicBlob(
        ox,
        oy,
        sz,
        (x, y) =>
          reachable.has(keyOf(x, y)) &&
          !game.world.ores[keyOf(x, y)] &&
          !isNearHub(x, y, 3) &&
          !hasForeignOreNeighbor(x, y, oreType),
        (x, y) => {
          game.world.ores[keyOf(x, y)] = oreType
        },
      )
      if (version === 2) {
        if (cells.length < minSize) {
          for (const c of cells) delete game.world.ores[keyOf(c.x, c.y)]
          continue
        }
        for (const c of cells) previous.add(keyOf(c.x, c.y))
      }
      if (cells.length >= 2) {
        veinCenters.push({ x: ox, y: oy, type: oreType })
        return true
      }
    }
    return false
  }

  if (version === 2) {
    const angle = rng() * Math.PI * 2
    const starter = ['iron_ore', 'copper_ore', 'coal'] as const
    for (const [i, type] of starter.entries()) {
      const ring = { minDist: 6, maxDist: 11, minSpacing: 6 }
      if (
        !placeSingleVein(type, 6, 7, {
          ...ring,
          targetAngle: angle + (i * 2 * Math.PI) / 3,
          angleSpread: 1.25,
        })
      )
        placeSingleVein(type, 6, 7, { ...ring, minSpacing: 4 })
    }
    placeSingleVein('coal', 7, 10, { minDist: 10, maxDist: 20, minSpacing: 8, maxWaterDist: 5 })
    for (const type of [...starter, 'galena_ore'] as const) {
      placeSingleVein(type, 7, 10, { minDist: 12, maxDist: 19, minSpacing: 8 })
    }
    for (const type of [...starter, 'galena_ore', 'galena_ore'] as const) {
      placeSingleVein(type, 10, 14, { minDist: 18, minSpacing: 9 })
    }
  } else {
    // 5a. Starter Ring (dist 6.0..12.0): 1 Iron, 1 Copper, 1 Coal cleanly separated in 3 sectors (120° apart)
    const baseAng = rng() * Math.PI * 2
    const starterTypes = ['iron_ore', 'copper_ore', 'coal'] as const
    for (let i = 0; i < 3; i++) {
      placeSingleVein(requiredAt(starterTypes, i), 4, 6, {
        minDist: 6.0,
        maxDist: 12.0,
        minSpacing: 5,
        targetAngle: baseAng + i * ((Math.PI * 2) / 3),
        angleSpread: 0.9,
      })
    }

    // 5b. Guaranteed Lakeside Coal Vein (for convenient steam power plant siting)
    placeSingleVein('coal', 6, 9, { minDist: 7, maxDist: 20, minSpacing: 5, maxWaterDist: 5 })

    // 5c. Mid Industrial Ring (dist 10..19)
    for (let i = 0; i < 4; i++) placeSingleVein('iron_ore', 6, 9, { minDist: 10, maxDist: 19, minSpacing: 6 })
    for (let i = 0; i < 4; i++)
      placeSingleVein('copper_ore', 6, 9, { minDist: 10, maxDist: 19, minSpacing: 6 })
    for (let i = 0; i < 3; i++) placeSingleVein('coal', 5, 8, { minDist: 10, maxDist: 19, minSpacing: 6 })
    for (let i = 0; i < 3; i++)
      placeSingleVein('galena_ore', 5, 8, { minDist: 10, maxDist: 20, minSpacing: 6 })

    // 5d. Outer Rich Mega-Deposits (dist 17+, larger 8..14 tile veins rewarding rail/long-belt expansion)
    for (let i = 0; i < 5; i++)
      placeSingleVein('iron_ore', 9, 14, { minDist: 17, maxDist: 34, minSpacing: 7 })
    for (let i = 0; i < 4; i++)
      placeSingleVein('copper_ore', 9, 14, { minDist: 17, maxDist: 34, minSpacing: 7 })
    for (let i = 0; i < 4; i++) placeSingleVein('coal', 8, 13, { minDist: 17, maxDist: 34, minSpacing: 7 })
    for (let i = 0; i < 3; i++)
      placeSingleVein('galena_ore', 8, 12, { minDist: 18, maxDist: 34, minSpacing: 7 })
  }
  game.world.media.clear()
  game.world.atmosphere = createAtmosphere(atmosphere)
  game.world.mixingTime = 0
  initEnvTempGrid(game)
  if (rivers) initializeWatershed(game, 'new')
}
