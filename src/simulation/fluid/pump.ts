import { getBuildingPowerDemand, isStopped } from '@/buildings/kinds'
import { isPortClosed } from '@/buildings/masks'
import { trackRate } from './meter'
import { rotate } from '@/core/directions'
import { pumpHead } from './head'
import { isContainer } from '@/buildings/guards'
import type { GameState } from '@/core/types/game'
import { motors } from '@/data/components'
import { settleEnergy } from '../electricity/energy'
import { COLS, DX, DY, HEAT_TO_KW, PUMP_RATE_LS, ROWS } from '@/data/balance'
import { sampleMedium, replenish, scaleMixture } from '../environment/media'
import { getFluidCap, getLiquidTotal, getPressureTier } from '@/simulation/fluid/properties'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, getObstacle, inBounds } from '@/world/grid'

import { siteOf, cellId, panelAt, planarPortFree } from '@/world/space/geometry'
import { externalIntake, bookBoundary, pumpSample, takeLiquid, recordLiquid } from '../space/matter'
import { mixtureCapacity } from '../thermal/physics'
import { mobility } from './liquids'
import type { Building } from '@/core/types/building'
import { atLevel } from '@/world/space/levels'

// Rated flow is the free-fill limit, not a simultaneous promise of
// rated flow at shutoff pressure. A charged circuit spends actual shaft
// power. The remainder of the motor input is shared by fluid and casing.
export function pumpDrive(b: Building<'pump'>) {
  const power = b.powered ? b.powerRatio : 0
  const gauge = pumpHead(power)
  const draw = getBuildingPowerDemand(b) * power
  const shaft = draw * motors.pump.efficiency
  const limit = gauge > 0 ? PUMP_RATE_LS * power : 0
  return { draw, shaft, gauge, limit }
}

// A pump can fill its first segment and then displace a charged column.
// Both draws share one intake, aperture and volume budget for the tick.
// Debit only a volume that the receiving end really accepted.
export function pumpFeed(g: GameState, id: number, b: Building<'pump'>, dt: number) {
  if (!b.powered || !b.powerRatio || isStopped(b) || isPortClosed(b, b.dir)) return
  const { x, y, z } = siteOf(id)
  const game = atLevel(g, z),
    w = game.world,
    s = w.space
  const socket = panelAt(s, id, b.dir)
  if (!planarPortFree(s, id, b.dir) || (socket && (socket.fitting !== 'pipe' || !socket.opening))) return
  const { cell, sample: liquid } = pumpSample(w, id)
  const legacy = liquid ? undefined : externalIntake(s, id)
  if (!liquid && !legacy && (s.hydrology || getObstacle(game, x, y) !== 'water')) return
  const source = liquid
    ? { temp: liquid.temp, fractions: scaleMixture(liquid.fluids, 1 / liquid.liters) }
    : (legacy ?? sampleMedium(game, x, y, true))
  const rate =
    Math.min(legacy?.limit ?? PUMP_RATE_LS, PUMP_RATE_LS) *
    b.powerRatio *
    (socket?.opening ?? 1) *
    (liquid ? Math.min(1, mobility(liquid.viscosity)) : 1)
  const available = Math.min(liquid?.available ?? Infinity, Math.max(0, rate - (b.lastWaterLS ?? 0)) * dt)
  // The historic fixed temperature rise is an upper bound on a finite
  // intake, not free heat per litre. Allocate the dissipative fraction per
  // rated litre, so partial strokes and multiple branches share the budget.
  const capacity = mixtureCapacity(source.fractions)
  const heatPerLiter = (motors.pump.ratedKW * (1 - motors.pump.efficiency)) / PUMP_RATE_LS
  const rise =
    liquid || legacy
      ? Math.min(0.25 * b.powerRatio, heatPerLiter / (capacity * HEAT_TO_KW))
      : 0.25 * b.powerRatio
  const temp = source.temp + rise
  return {
    socket,
    cell,
    available,
    temp,
    fluids: source.fractions,
    debit(n: number) {
      b.lastWaterLS = (b.lastWaterLS ?? 0) + n / dt
      b.lastFractions = source.fractions
      if (liquid || legacy) {
        if (liquid) {
          takeLiquid(game, cell, liquid, n)
          recordLiquid(s, 'out', liquid.fluids, n, liquid.liters, liquid.temp, cell)
        } else if (legacy) {
          bookBoundary(s, legacy, source.fractions, 1, source.temp, n)
          recordLiquid(s, 'out', source.fractions, n, 1, source.temp)
        }
        w.boundaryFlow.waterL += n
        const heat = (temp - source.temp) * capacity * n
        s.ledger.pumpHeat += heat
        if (b.energy) b.energy.fluidHeatKW = (b.energy.fluidHeatKW ?? 0) + (heat * HEAT_TO_KW) / dt
      } else replenish(game, x, y, n, true)
    },
  }
}

export function pumpWater(game: GameState, dt: number, reports?: Map<number, () => void>) {
  const pressureSeeds = []
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b || b.type !== 'pump') continue
      b.energy = undefined
      b.lastWaterLS = 0
      b.lastFractions = undefined
      if (isStopped(b)) {
        recordBuildingWork(b, dt, false, b.control && !b.control.manual ? '自动停机' : '手动停机')
        continue
      }
      const id = cellId(x, y, game.world.level)
      const power = b.powered ? b.powerRatio : 0
      const feed = pumpFeed(game, id, b, dt)
      // Historic infinite media use their original thermal convention.
      if (power && (game.world.space.hydrology || (feed && game.world.space.liquids.has(feed.cell))))
        b.energy = { drawKW: 0, workKW: 0, generationKW: 0, heatKW: 0, products: {} }
      const nx = x + DX[b.dir],
        ny = y + DY[b.dir]
      const target = feed && inBounds(nx, ny) ? getBuildingAt(game, nx, ny) : null
      let seeded = false
      if (feed && target) {
        const gauge = pumpHead(power)
        const pushed = pushFluidToTarget(
          game,
          nx,
          ny,
          b.dir,
          scaleMixture(feed.fluids, feed.available),
          feed.available,
          feed.temp,
          'low',
          gauge,
          feed.socket ? 'space' : 'deliver',
        )
        if (pushed > 0) {
          feed.debit(pushed)
          if (b.energy) b.energy.workKW = Math.min(pumpDrive(b).shaft, (pushed * gauge) / (10 * dt))
          if (feed.socket && isContainer(target)) trackRate(target, rotate(b.dir, 2), -pushed / dt)
        }
        if (
          isContainer(target) &&
          getPressureTier(target.type) === 'low' &&
          !isPortClosed(target, rotate(b.dir, 2)) &&
          (target.type !== 'valve' || (target.open && target.dir === b.dir && (target.flowRate ?? 1) > 0)) &&
          getLiquidTotal(target.fluids) >= getFluidCap(target.type) * 0.7
        ) {
          if (gauge > target.pressure) target.pressure = gauge
          pressureSeeds.push({ x: nx, y: ny })
          seeded = true
        }
      }
      function report(pump: Building<'pump'>) {
        const working = (pump.lastWaterLS ?? 0) > 0
        if (pump.energy) {
          const { draw } = pumpDrive(pump)
          const workKW = pump.energy.workKW
          const fluidHeatKW = pump.energy.fluidHeatKW ?? 0
          settleEnergy(game, x, y, pump, dt, {
            drawKW: draw,
            workKW,
            fluidHeatKW,
            heatKW: Math.max(0, draw - workKW - fluidHeatKW),
          })
        }
        const wall = panelAt(game.world.space, id, pump.dir)
        const blocked =
          isPortClosed(pump, pump.dir) ||
          !planarPortFree(game.world.space, id, pump.dir) ||
          (wall && (wall.fitting !== 'pipe' || !wall.opening))
        const tag = !pump.powered
          ? '未供电'
          : power <= 0
            ? '电网停电'
            : working
              ? power < 1
                ? '电力不足'
                : '泵送中'
              : blocked
                ? '出口已关闭'
                : !feed
                  ? game.world.space.deposits.has(pumpSample(game.world, id).cell)
                    ? '取液口被固体封堵'
                    : '取液口缺液'
                  : '出口已满/未接管'
        recordBuildingWork(pump, dt * power, working, tag)
      }
      if (reports && seeded && game.world.space.panels.size) reports.set(id, () => report(b))
      else report(b)
    }
  return pressureSeeds
}
