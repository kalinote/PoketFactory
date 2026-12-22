import { isContainer } from '@/buildings/guards'
import type { GameState } from '@/core/types/game'
import { COLS, DX, DY, PUMP_RATE_LS, ROWS } from '@/data/balance'
import { sampleMedium, replenish, scaleMixture } from '../environment/media'
import { getFluidCap, getLiquidTotal, getPressureTier } from '@/simulation/fluid/properties'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, getObstacle, inBounds } from '@/world/grid'

export function pumpWater(game: GameState, dt: number) {
  // Pass 2: Pumps extract water & seed discharge head pressure (low-pressure tier)
  const pressureSeeds = []
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b || b.type !== 'pump') continue
      b.lastWaterLS = 0
      if (b.control && !b.control.running) {
        recordBuildingWork(b, dt, false, '自动停机')
        continue
      }
      const pFactor = b.powered ? b.powerRatio : 0
      let working = false
      if (pFactor > 0 && getObstacle(game, x, y) === 'water') {
        const nx = x + DX[b.dir]
        const ny = y + DY[b.dir]
        if (inBounds(nx, ny)) {
          const target = getBuildingAt(game, nx, ny)
          if (target) {
            const source = sampleMedium(game, x, y, true)
            const pumpOutTemp = source.temp + 0.25 * pFactor
            const pumpHead = +(0.8 + 2.0 * pFactor).toFixed(2)
            const pushed = pushFluidToTarget(
              game,
              nx,
              ny,
              b.dir,
              scaleMixture(source.fractions, PUMP_RATE_LS * dt * pFactor),
              PUMP_RATE_LS * dt * pFactor,
              pumpOutTemp,
              'low',
              pumpHead,
            )
            if (pushed > 1e-5) {
              working = true
              b.lastWaterLS = pushed / dt
              replenish(game, x, y, pushed, true)
            }
            if (
              isContainer(target) &&
              getPressureTier(target.type) === 'low' &&
              getLiquidTotal(target.fluids) >= getFluidCap(target.type) * 0.7
            ) {
              if (pumpHead > target.pressure) target.pressure = pumpHead
              pressureSeeds.push({ x: nx, y: ny })
            }
          }
        }
      }
      const tag = !b.powered
        ? '未供电'
        : pFactor <= 0
          ? '电网停电'
          : working
            ? pFactor < 1
              ? '电力不足'
              : '抽水中'
            : '出口已满/未接管'
      recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag)
    }
  }

  return pressureSeeds
}
