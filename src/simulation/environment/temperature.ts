import { requiredAt } from '@/core/collections'
import { DIRECTIONS, isDirection } from '@/core/directions'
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
  if (obs === 'rock') return 2.2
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
  return game.world.envWindBoost[y]?.[x] ?? 0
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
type ThermalTerrain = { capacities: Field; water: boolean[][] }
const terrainCache = new WeakMap<Obstacles, ThermalTerrain & { snapshot: Obstacles }>()

// Terrain usually stays fixed for the entire factory. An editor or a save
// restore can replace the map or change a single tile in place.
function thermalTerrain(game: GameState): ThermalTerrain {
  const obstacles = game.world.obstacles
  const cached = terrainCache.get(obstacles)
  if (cached) {
    const keys = Object.keys(obstacles)
    if (
      keys.length === Object.keys(cached.snapshot).length &&
      keys.every((key) => obstacles[key] === cached.snapshot[key])
    )
      return cached
  }
  const capacities = game.world.envTempGrid.map((row, y) => row.map((_, x) => getTileThermalCap(game, x, y)))
  const water = game.world.envTempGrid.map((row, y) => row.map((_, x) => getObstacle(game, x, y) === 'water'))
  const terrain = { capacities, water, snapshot: { ...obstacles } }
  terrainCache.set(obstacles, terrain)
  return terrain
}

function valueAt(field: Field, x: number, y: number) {
  return requiredAt(requiredAt(field, y), x)
}

function addTemperature(field: Field, x: number, y: number, delta: number) {
  const row = requiredAt(field, y)
  row[x] = requiredAt(row, x) + delta
}

// Read both endpoints from the previous frame. Accumulation order is right,
// then down, once for each shared edge of two adjacent tiles.
function diffuse(game: GameState, dt: number, { capacities, water }: ThermalTerrain) {
  const transfer = (rate: number) => Math.min(0.24, (1 - Math.exp(-rate * dt)) * 0.48)
  const airFactor = transfer(0.42)
  const waterFactor = transfer(0.42 * 1.25)
  const current = game.world.envTempGrid
  const next = current.map((row) => row.slice())

  function exchange(x: number, y: number, nx: number, ny: number) {
    const delta = valueAt(current, nx, ny) - valueAt(current, x, y)
    if (delta === 0) return
    const capA = valueAt(capacities, x, y)
    const capB = valueAt(capacities, nx, ny)
    const wet = water[y]?.[x] || water[ny]?.[nx]
    const wind = Math.max(getEnvWindSpeed(game, x, y), getEnvWindSpeed(game, nx, ny))
    const factor = wind ? transfer(0.42 * (wet ? 1.25 : 1) * (1 + 1.6 * wind)) : wet ? waterFactor : airFactor
    const q = factor * delta * Math.min(capA, capB)
    addTemperature(next, x, y, q / capA)
    addTemperature(next, nx, ny, -q / capB)
  }

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (x + 1 < COLS) exchange(x, y, x + 1, y)
      if (y + 1 < ROWS) exchange(x, y, x, y + 1)
    }
  }
  return next
}

function advect(game: GameState, dt: number, capacities: Field, current: Field) {
  let result: Field | undefined
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const dir = game.world.envWindDir[y]?.[x]
      const wind = getEnvWindSpeed(game, x, y)
      if (!isDirection(dir) || wind <= 0.05) continue
      const nx = x + DX[dir],
        ny = y + DY[dir]
      if (!inBounds(nx, ny)) continue
      const capA = valueAt(capacities, x, y),
        capB = valueAt(capacities, nx, ny)
      const factor = Math.min(0.45, (1 - Math.exp(-0.85 * wind * dt)) * 0.65)
      const q = factor * (valueAt(current, x, y) - valueAt(current, nx, ny)) * Math.min(capA, capB)
      result ??= current.map((row) => row.slice())
      addTemperature(result, nx, ny, q / capB)
      addTemperature(result, x, y, -q / capA)
    }
  }
  return result ?? current
}

export function stepEnvironmentTemperature(game: GameState, dt: number) {
  const world = game.world
  if (world.envTempGrid.length !== ROWS) initEnvTempGrid(game)
  if (dt <= 0) return

  const terrain = thermalTerrain(game)
  const next = advect(game, dt, terrain.capacities, diffuse(game, dt, terrain))

  // Atmospheric dissipation and decay of blower plumes.
  const windDecay = Math.exp(-6 * dt)
  const airDecay = Math.exp(-0.045 * dt),
    waterDecay = Math.exp(-0.08 * dt)
  for (let y = 0; y < ROWS; y++) {
    const temperatures = requiredAt(world.envTempGrid, y)
    const speeds = requiredAt(world.envWindBoost, y)
    const directions = requiredAt(world.envWindDir, y)
    for (let x = 0; x < COLS; x++) {
      const wet = terrain.water[y]?.[x]
      const base = wet ? 20 : AMBIENT_TEMP
      const wind = speeds[x] ?? 0
      let decay = wet ? waterDecay : airDecay
      if (wind) {
        const rate = wet ? 0.08 * (1 + 1.2 * wind) : 0.045 * (1 + 2.4 * wind + 0.35 * wind * wind)
        decay = Math.exp(-rate * dt)
      }
      const t = base + (valueAt(next, x, y) - base) * decay
      temperatures[x] = Math.max(-40, Math.min(1200, Math.abs(t - base) < 0.01 ? base : t))
      const remaining = wind * windDecay
      speeds[x] = remaining < 0.02 ? 0 : remaining
      if (remaining < 0.02) directions[x] = -1
    }
  }
}
