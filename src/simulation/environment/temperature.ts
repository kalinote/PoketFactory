import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, COLS, DX, DY, ROWS } from '@/data/balance'
import { inBounds } from '@/world/grid'
import { getObstacle } from '@/world/map'

export function isNearWater(game: GameState, x: number, y: number) {
  for (let d = 0; d < 4; d++) {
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
  game.world.envWindBoost = Array.from({ length: ROWS }, () => Array(COLS).fill(0))
  game.world.envWindDir = Array.from({ length: ROWS }, () => Array(COLS).fill(-1))
}

export function getEnvTemp(game: GameState, x: number, y: number) {
  if (!inBounds(x, y)) return AMBIENT_TEMP
  if (game.world.envTempGrid[y] && typeof game.world.envTempGrid[y][x] === 'number')
    return game.world.envTempGrid[y][x]
  return getTileBaseTemp(game, x, y)
}

export function addEnvHeat(game: GameState, x: number, y: number, heatDelta: number) {
  if (!inBounds(x, y) || !Number.isFinite(heatDelta) || Math.abs(heatDelta) < 1e-7) return
  if (!game.world.envTempGrid[y]) initEnvTempGrid(game)
  const cap = getTileThermalCap(game, x, y)
  const cur = getEnvTemp(game, x, y)
  game.world.envTempGrid[y][x] = Math.max(-40, Math.min(1200, cur + heatDelta / cap))
}

export function getEnvWindSpeed(game: GameState, x: number, y: number) {
  if (!inBounds(x, y) || !game.world.envWindBoost[y]) return 0
  return game.world.envWindBoost[y][x] || 0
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

export function stepEnvironmentTemperature(game: GameState, dt: number) {
  if (!game.world.envTempGrid || game.world.envTempGrid.length !== ROWS) initEnvTempGrid(game)
  if (dt <= 0) return
  const next = game.world.envTempGrid.map((row) => row.slice())
  // Lateral thermal diffusion between adjacent tiles (weighted by wind & water interface)
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const ta = game.world.envTempGrid[y][x]
      const capA = getTileThermalCap(game, x, y)
      const boostA = (game.world.envWindBoost[y] && game.world.envWindBoost[y][x]) || 0
      const obsA = getObstacle(game, x, y)
      // Right neighbor
      if (x + 1 < COLS) {
        const tb = game.world.envTempGrid[y][x + 1]
        const capB = getTileThermalCap(game, x + 1, y)
        const boostB = (game.world.envWindBoost[y] && game.world.envWindBoost[y][x + 1]) || 0
        const obsB = getObstacle(game, x + 1, y)
        const waterEdge = obsA === 'water' || obsB === 'water' ? 1.25 : 1.0
        const wMax = Math.max(boostA, boostB)
        const wEdge = 0.42 * waterEdge * (1 + 1.6 * wMax)
        const kLim = Math.min(0.24, (1 - Math.exp(-wEdge * dt)) * 0.48)
        const q = kLim * (tb - ta) * Math.min(capA, capB)
        next[y][x] += q / capA
        next[y][x + 1] -= q / capB
      }
      // Down neighbor
      if (y + 1 < ROWS) {
        const tb = game.world.envTempGrid[y + 1][x]
        const capB = getTileThermalCap(game, x, y + 1)
        const boostB = (game.world.envWindBoost[y + 1] && game.world.envWindBoost[y + 1][x]) || 0
        const obsB = getObstacle(game, x, y + 1)
        const waterEdge = obsA === 'water' || obsB === 'water' ? 1.25 : 1.0
        const wMax = Math.max(boostA, boostB)
        const wEdge = 0.42 * waterEdge * (1 + 1.6 * wMax)
        const kLim = Math.min(0.24, (1 - Math.exp(-wEdge * dt)) * 0.48)
        const q = kLim * (tb - ta) * Math.min(capA, capB)
        next[y][x] += q / capA
        next[y + 1][x] -= q / capB
      }
    }
  }
  // Directional wind advection along active intake blower plumes
  const advected = next.map((row) => row.slice())
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const wd = game.world.envWindDir[y] ? game.world.envWindDir[y][x] : -1
      const wb = game.world.envWindBoost[y] ? game.world.envWindBoost[y][x] : 0
      if (wd >= 0 && wb > 0.05) {
        const nx = x + DX[wd],
          ny = y + DY[wd]
        if (inBounds(nx, ny)) {
          const capA = getTileThermalCap(game, x, y)
          const capB = getTileThermalCap(game, nx, ny)
          const adv = Math.min(0.45, (1 - Math.exp(-0.85 * wb * dt)) * 0.65)
          const q = adv * (next[y][x] - next[ny][nx]) * Math.min(capA, capB)
          advected[ny][nx] += q / capB
          advected[y][x] -= q / capA
        }
      }
    }
  }
  // Vertical atmospheric/ground dissipation (prevents infinite temperature buildup)
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const baseT = getTileBaseTemp(game, x, y)
      const obs = getObstacle(game, x, y)
      const wb = (game.world.envWindBoost[y] && game.world.envWindBoost[y][x]) || 0
      const dissRate = obs === 'water' ? 0.08 * (1 + 1.2 * wb) : 0.045 * (1 + 2.4 * wb + 0.35 * wb * wb)
      const tVal = baseT + (advected[y][x] - baseT) * Math.exp(-dissRate * dt)
      game.world.envTempGrid[y][x] = Math.max(
        -40,
        Math.min(1200, Math.abs(tVal - baseT) < 0.01 ? baseT : tVal),
      )
      if (game.world.envWindBoost[y]) game.world.envWindBoost[y][x] *= Math.exp(-6.0 * dt)
      if (game.world.envWindBoost[y] && game.world.envWindBoost[y][x] < 0.02) {
        game.world.envWindBoost[y][x] = 0
        if (game.world.envWindDir[y]) game.world.envWindDir[y][x] = -1
      }
    }
  }
}
