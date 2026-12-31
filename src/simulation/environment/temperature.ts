import { EDGE } from '@/world/space/sections'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, COLS, DX, DY, ROWS } from '@/data/balance'
import { getObstacle, inBounds } from '@/world/grid'

export function isNearWater(game: GameState, x: number, y: number) {
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (inBounds(nx, ny) && getObstacle(game, nx, ny) === 'water') return true
  }
  return false
}

export function getTileBaseTemp(game: GameState, x: number, y: number) {
  if (!inBounds(x, y)) return AMBIENT_TEMP
  if (getObstacle(game, x, y) === 'water') return 20
  return AMBIENT_TEMP
}

export function getTileThermalCap(game: GameState, x: number, y: number) {
  if (!inBounds(x, y)) return 1.0
  const obs = getObstacle(game, x, y)
  if (obs === 'water') return 6.0
  if (obs === 'rock' || obs === 'earth') return 2.2
  if (isNearWater(game, x, y)) return 1.65
  return 1.0
}

export function initEnvTempGrid(game: GameState) {
  game.world.envTempGrid = Array.from({ length: ROWS }, (_, y) =>
    Array.from({ length: COLS }, (__, x) => getTileBaseTemp(game, x, y)),
  )
  game.world.envWindBoost = Array.from({ length: ROWS }, () => Array<number>(COLS).fill(0))
  game.world.envWindDir = Array.from({ length: ROWS }, () => Array<number>(COLS).fill(-1))
}

export function getEnvTemp(game: GameState, x: number, y: number) {
  if (!inBounds(x, y)) return AMBIENT_TEMP
  return game.world.envTempGrid[y]?.[x] ?? getTileBaseTemp(game, x, y)
}

export function addEnvHeat(game: GameState, x: number, y: number, heatDelta: number) {
  if (!inBounds(x, y) || !Number.isFinite(heatDelta) || Math.abs(heatDelta) < 1e-7) return
  if (!game.world.envTempGrid[y]) initEnvTempGrid(game)
  const cap = getTileThermalCap(game, x, y)
  const cur = getEnvTemp(game, x, y)
  requiredAt(game.world.envTempGrid, y)[x] = Math.max(-40, Math.min(1200, cur + heatDelta / cap))
}

export function getEnvWindSpeed(game: GameState, x: number, y: number) {
  const world = game.world
  const mechanical = world.envWindBoost[y]?.[x] ?? 0
  const air = world.atmosphere
  const wind = air.map.wind
  if (!wind || (air.spaces.get(y * COLS + x) ?? air.map.base).room) return mechanical
  const dir = world.envWindDir[y]?.[x]
  if (dir === undefined || dir < 0 || !mechanical) return wind.speed
  return Math.hypot(
    DX[wind.dir] * wind.speed + (DX[dir] ?? 0) * mechanical,
    DY[wind.dir] * wind.speed + (DY[dir] ?? 0) * mechanical,
  )
}

export function coolAndEmitEnvHeat(
  game: GameState,
  x: number,
  y: number,
  tempC: number,
  dt: number,
  rate = 0.08,
  emitScale = 0.22,
  windSensitive = true,
) {
  const t = typeof tempC === 'number' ? tempC : AMBIENT_TEMP
  const envT = getEnvTemp(game, x, y)
  if (Math.abs(t - envT) < 1e-6) return envT
  const windMult = windSensitive ? 1 + 1.45 * getEnvWindSpeed(game, x, y) : 1
  const newT = envT + (t - envT) * Math.exp(-rate * windMult * dt)
  if (emitScale > 0) {
    addEnvHeat(game, x, y, (t - newT) * emitScale)
  }
  return newT
}

type Field = number[][]
type Obstacles = GameState['world']['obstacles']
type ThermalTerrain = { capacities: Field; water: boolean[][]; shores: Int32Array }
const terrainCache = new WeakMap<
  Obstacles,
  ThermalTerrain & { snapshot: Obstacles; count: number; changed: Set<number> }
>()

// Terrain usually stays fixed for the entire factory. An editor or a save
// restore can replace the map or change a single tile in place.
function thermalTerrain(game: GameState): ThermalTerrain {
  const obstacles = game.world.obstacles
  const cached = terrainCache.get(obstacles)
  if (cached && cached.changed === game.world.space.changed) {
    // Compare in place. Count deletions too, without allocating a key array per tick.
    let n = 0
    for (const key in obstacles) {
      if (obstacles[key] !== cached.snapshot[key]) {
        n = -1
        break
      }
      n++
    }
    if (n === cached.count) return cached
  }
  const capacities = game.world.envTempGrid.map((row, y) => row.map((_, x) => getTileThermalCap(game, x, y)))
  const water = game.world.envTempGrid.map((row, y) => row.map((_, x) => getObstacle(game, x, y) === 'water'))
  const shores = new Int32Array(Math.ceil(ROWS / EDGE))
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++)
      if (water[y]![x]) shores[Math.floor(y / EDGE)]! |= 1 << Math.floor(x / EDGE)
  const terrain = {
    capacities,
    water,
    shores,
    snapshot: { ...obstacles },
    count: Object.keys(obstacles).length,
    changed: game.world.space.changed,
  }
  terrainCache.set(obstacles, terrain)
  return terrain
}

// Only active row bands get a destination. No scratch row is assigned to
// envTempGrid, which remains the authoritative JS number grid for saves.
const workingRows = new WeakMap<GameState['world'], Float64Array[]>()

// Read both endpoints from the previous frame. Accumulation order is right,
// then down, once for each shared edge of two adjacent tiles.
function diffuse(game: GameState, dt: number, { capacities, water }: ThermalTerrain, mask: Int32Array) {
  const transfer = (rate: number) => Math.min(0.24, (1 - Math.exp(-rate * dt)) * 0.48)
  const airFactor = transfer(0.42)
  const waterFactor = transfer(0.42 * 1.25)
  const current = game.world.envTempGrid
  const boost = game.world.envWindBoost
  const globalWind = game.world.atmosphere.map.wind
  let rows = workingRows.get(game.world)
  if (!rows) workingRows.set(game.world, (rows = []))
  const next = rows
  for (let y = 0; y < ROWS; y++)
    if (mask[Math.floor(y / EDGE)]) {
      const row = (next[y] ??= new Float64Array(COLS))
      const source = current[y]!
      for (let x = 0; x < COLS; x++) row[x] = source[x]!
    }

  function exchange(x: number, y: number, nx: number, ny: number) {
    const delta = current[ny]![nx]! - current[y]![x]!
    if (delta === 0) return
    // This stencil only visits bounded edges of the dense temperature
    // grid. Without a wind field the two blower magnitudes suffice.
    const capA = capacities[y]![x]!
    const capB = capacities[ny]![nx]!
    const wet = water[y]![x] || water[ny]![nx]
    const wind = globalWind
      ? Math.max(getEnvWindSpeed(game, x, y), getEnvWindSpeed(game, nx, ny))
      : Math.max(boost[y]![x]!, boost[ny]![nx]!)
    const factor = wind ? transfer(0.42 * (wet ? 1.25 : 1) * (1 + 1.6 * wind)) : wet ? waterFactor : airFactor
    const q = factor * delta * Math.min(capA, capB)
    next[y]![x]! += q / capA
    if (mask[Math.floor(ny / EDGE)]) next[ny]![nx]! -= q / capB
  }

  for (let y = 0; y < ROWS; y++) {
    const bits = mask[Math.floor(y / EDGE)]!
    if (!bits) continue
    for (let start = 0; start < COLS; start += EDGE) {
      if (!(bits & (1 << Math.floor(start / EDGE)))) continue
      for (let x = start; x < Math.min(COLS, start + EDGE); x++) {
        if (x + 1 < COLS) exchange(x, y, x + 1, y)
        if (y + 1 < ROWS) exchange(x, y, x, y + 1)
      }
    }
  }
  return next
}

// Test live inputs, including direct edits. A non-default cell can only
// affect a neighbour in this explicit diffusion pass. Include the receiving
// strip and the owners to its west/north before evaluating a single face.
function activeField(w: GameState['world'], terrain: ThermalTerrain) {
  const mask = terrain.shores.slice()
  let any = 0
  for (let y = 0; y < ROWS; y++) {
    const row = w.envTempGrid[y]!,
      winds = w.envWindBoost[y]!,
      dirs = w.envWindDir[y]!
    const band = Math.floor(y / EDGE)
    let bits = mask[band]!
    for (let start = 0; start < COLS; start += EDGE) {
      const bit = 1 << Math.floor(start / EDGE)
      if (bits & bit) continue
      for (let x = start; x < Math.min(COLS, start + EDGE); x++) {
        if (row[x] !== AMBIENT_TEMP || winds[x] !== 0 || dirs[x] !== -1) {
          bits |= bit
          break
        }
      }
    }
    mask[band] = bits
    any |= bits
  }
  if (!any) return
  let previous = 0
  for (let i = 0; i < mask.length; i++) {
    const bits = mask[i]!
    mask[i] = bits | (bits >> 1) | (bits << 1) | previous | (mask[i + 1] ?? 0)
    previous = bits
  }
  return mask
}

export function stepEnvironmentTemperature(game: GameState, dt: number) {
  const world = game.world
  if (world.envTempGrid.length !== ROWS) initEnvTempGrid(game)
  if (dt <= 0) return

  // Elevated workshop floors are often entirely at rest. Check actual
  // temperatures and blower state so a new heat injection wakes them
  // immediately, including direct edits on the current floor.
  const terrain = thermalTerrain(game)
  const mask = activeField(world, terrain)
  if (!mask) return
  // Only the gas inventory advects. The surface stores and conducts heat;
  // moving both fields with the same jet would count the plume twice.
  const next = diffuse(game, dt, terrain, mask)

  // Slow relaxation to the terrain reservoir and decay of blower plumes.
  const windDecay = Math.exp(-6 * dt)
  const airDecay = Math.exp(-0.045 * dt),
    waterDecay = Math.exp(-0.08 * dt)
  for (let y = 0; y < ROWS; y++) {
    const bits = mask[Math.floor(y / EDGE)]!
    if (!bits) continue
    const temperatures = requiredAt(world.envTempGrid, y)
    const speeds = requiredAt(world.envWindBoost, y)
    const directions = requiredAt(world.envWindDir, y)
    const row = next[y]!
    for (let start = 0; start < COLS; start += EDGE) {
      if (!(bits & (1 << Math.floor(start / EDGE)))) continue
      for (let x = start; x < Math.min(COLS, start + EDGE); x++) {
        const wet = terrain.water[y]?.[x]
        const base = wet ? 20 : AMBIENT_TEMP
        const wind = speeds[x] ?? 0
        let decay = wet ? waterDecay : airDecay
        if (wind) {
          const rate = wet ? 0.08 * (1 + 1.2 * wind) : 0.045 * (1 + 2.4 * wind + 0.35 * wind * wind)
          decay = Math.exp(-rate * dt)
        }
        const t = base + (row[x]! - base) * decay
        temperatures[x] = Math.max(-40, Math.min(1200, Math.abs(t - base) < 0.01 ? base : t))
        const remaining = wind * windDecay
        speeds[x] = remaining < 0.02 ? 0 : remaining
        if (remaining < 0.02) directions[x] = -1
      }
    }
  }
}
