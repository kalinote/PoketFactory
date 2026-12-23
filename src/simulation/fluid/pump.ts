import { isContainer } from '@/buildings/guards'
import type { GameState } from '@/core/types/game'
import { COLS, DX, DY, PUMP_RATE_LS, ROWS } from '@/data/balance'
import { sampleMedium, replenish, scaleMixture } from '../environment/media'
import { getFluidCap, getLiquidTotal, getPressureTier } from '@/simulation/fluid/properties'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, getObstacle, inBounds } from '@/world/grid'

import { cellId, panelAt } from '@/world/space/geometry'
import { takeWater } from '@/world/space/edit'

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
      const id = cellId(x, y, game.world.level)
      const water = game.world.space.water.get(id)
      const natural = getObstacle(game, x, y) === 'water'
      if (pFactor > 0 && (natural || water)) {
        const nx = x + DX[b.dir]
        const ny = y + DY[b.dir]
        const socket = panelAt(game.world.space, id, b.dir)
        if (inBounds(nx, ny) && (!socket || (socket.fitting === 'pipe' && socket.opening > 0))) {
          const target = getBuildingAt(game, nx, ny)
          if (target) {
            const source = water
              ? { temp: water.temp, fractions: { water: 1 } }
              : sampleMedium(game, x, y, true)
            const quota = PUMP_RATE_LS * dt * pFactor * (socket?.opening ?? 1)
            const requested = water && water.liters <= quota + 1e-7 ? water.liters : quota
            const pumpOutTemp = source.temp + 0.25 * pFactor
            const pumpHead = +(0.8 + 2.0 * pFactor).toFixed(2)
            const pushed = pushFluidToTarget(
              game,
              nx,
              ny,
              b.dir,
              scaleMixture(source.fractions, requested),
              requested,
              pumpOutTemp,
              'low',
              pumpHead,
              socket ? 'space' : 'deliver',
            )
            if (pushed > 0) {
              working = true
              b.lastWaterLS = pushed / dt
              if (water) game.world.space.ledger.pipeOut += takeWater(game, id, pushed)
              else replenish(game, x, y, pushed, true)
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
            : !natural && !water
              ? '取水口缺水'
              : '出口已满/未接管'
      recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag)
    }
  }

  return pressureSeeds
}
