import { isPortClosed } from '@/buildings/masks'
import { rotate } from '@/core/directions'
import { pumpHead } from './head'
import { isContainer } from '@/buildings/guards'
import type { GameState } from '@/core/types/game'
import { COLS, DX, DY, PUMP_RATE_LS, ROWS } from '@/data/balance'
import { sampleMedium, replenish, scaleMixture } from '../environment/media'
import { getFluidCap, getLiquidTotal, getPressureTier } from '@/simulation/fluid/properties'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, getObstacle, inBounds } from '@/world/grid'

import { cellId, panelAt, planarPortFree } from '@/world/space/geometry'
import { externalIntake, bookBoundary, pumpSample, takeLiquid, recordLiquid } from '../space/matter'
import { mixtureCapacity } from '../thermal/physics'
import { mobility } from './liquids'

export function pumpWater(game: GameState, dt: number) {
  // Pass 2: Pumps extract liquid & seed discharge head pressure (low-pressure tier)
  const pressureSeeds = []
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b || b.type !== 'pump') continue
      b.lastWaterLS = 0
      b.lastFractions = undefined
      if (b.control && !b.control.running) {
        recordBuildingWork(b, dt, false, '自动停机')
        continue
      }
      const pFactor = b.powered ? b.powerRatio : 0
      let working = false
      const id = cellId(x, y, game.world.level)
      const { cell, sample: liquid } = pumpSample(game.world, id)
      const legacy = liquid ? undefined : externalIntake(game.world.space, id)
      const natural = !!legacy || (!game.world.space.hydrology && getObstacle(game, x, y) === 'water')
      if (pFactor > 0 && (natural || liquid)) {
        const nx = x + DX[b.dir]
        const ny = y + DY[b.dir]
        const socket = panelAt(game.world.space, id, b.dir)
        if (
          inBounds(nx, ny) &&
          planarPortFree(game.world.space, id, b.dir) &&
          (!socket || (socket.fitting === 'pipe' && socket.opening > 0))
        ) {
          const target = getBuildingAt(game, nx, ny)
          if (target) {
            const source = liquid
              ? { temp: liquid.temp, fractions: scaleMixture(liquid.fluids, 1 / liquid.liters) }
              : (legacy ?? sampleMedium(game, x, y, true))
            const quota =
              Math.min(legacy?.limit ?? PUMP_RATE_LS, PUMP_RATE_LS) * dt * pFactor * (socket?.opening ?? 1)
            const requested = liquid
              ? Math.min(liquid.available, quota * Math.min(1, mobility(liquid.viscosity)))
              : quota
            const pumpOutTemp = source.temp + 0.25 * pFactor
            const gauge = pumpHead(pFactor)
            const pushed = pushFluidToTarget(
              game,
              nx,
              ny,
              b.dir,
              scaleMixture(source.fractions, requested),
              requested,
              pumpOutTemp,
              'low',
              gauge,
              socket ? 'space' : 'deliver',
            )
            if (pushed > 0) {
              working = true
              b.lastWaterLS = pushed / dt
              b.lastFractions = source.fractions
              if (liquid) {
                const n = takeLiquid(game, cell, liquid, pushed)
                game.world.boundaryFlow.waterL += n
                recordLiquid(game.world.space, 'out', liquid.fluids, n, liquid.liters, liquid.temp)
                game.world.space.ledger.pumpHeat +=
                  (pumpOutTemp - liquid.temp) * mixtureCapacity(source.fractions) * n
              } else if (legacy) {
                game.world.boundaryFlow.waterL += pushed
                bookBoundary(game.world.space, legacy, source.fractions, 1, source.temp, pushed)
                recordLiquid(game.world.space, 'out', source.fractions, pushed, 1, source.temp)
                game.world.space.ledger.pumpHeat +=
                  (pumpOutTemp - source.temp) * mixtureCapacity(source.fractions) * pushed
              } else replenish(game, x, y, pushed, true)
            }
            if (
              isContainer(target) &&
              getPressureTier(target.type) === 'low' &&
              !isPortClosed(target, rotate(b.dir, 2)) &&
              (target.type !== 'valve' ||
                (target.open && target.dir === b.dir && (target.flowRate ?? 1) > 0)) &&
              getLiquidTotal(target.fluids) >= getFluidCap(target.type) * 0.7
            ) {
              if (gauge > target.pressure) target.pressure = gauge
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
              : '泵送中'
            : !natural && !liquid
              ? game.world.space.deposits.has(cell)
                ? '取液口被固体封堵'
                : '取液口缺液'
              : '出口已满/未接管'
      recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag)
    }
  }

  return pressureSeeds
}
