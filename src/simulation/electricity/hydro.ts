import type { Runner } from '../hydraulics/graph'
import { stepPressureStage } from './regulator'
import { generateFromWork } from './energy'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { generators, pressureStages } from '@/data/components'
import { hasPerk } from '@/progression/contracts'
import { recordBuildingWork } from '../telemetry'
import { canDrainToSurface, returnWater, isAqueous } from '../environment/media'
import { stagePorts } from '../fluid/stage'
import { pushFluidToTarget } from '../fluid/transfer'
import { expansion } from '../thermal/physics'

export function stepHydro(
  game: GameState,
  x: number,
  y: number,
  b: Building<'hydro_turbine'>,
  dt: number,
  runner?: Runner,
) {
  b.runner = runner
  if (runner) {
    const previous = b.genKW
    b.lastInPress = runner.inlet
    b.lastFlowLS = runner.rate
    b.stream = undefined
    generateFromWork(game, x, y, b, dt, runner.work)
    b.rotorSpeed = Math.min(1, b.genKW / generators.hydro_turbine.ratedKW)
    const tag = runner.work ? '落差发电' : b.genKW ? '惯性续转' : runner.reason
    recordBuildingWork(b, dt, runner.work > 0 || b.genKW > 0, tag)
    return previous !== b.genKW
  }
  if (b.expander) return stepPressureStage(game, x, y, b, dt)
  b.stream = undefined
  const prevKW = b.genKW
  const stage = pressureStages.hydro_turbine
  const input = dt > 0 ? stagePorts(game, x, y, b) : null
  b.lastFlowLS = 0
  b.lastInPress = input?.pressure ?? 0
  let tag = '等待高压液体'
  let work = 0
  if (input && input.kind !== 'liquid') tag = '仅支持液体驱动'
  else if (input && input.back > input.pressure + 0.01) tag = '出口背压过高'
  else if (input && input.total > 0.1) {
    const { ox, oy, front, map, temp, pressure, back } = input
    const drop = pressure - back
    const take = Math.min(input.total * 0.65, stage.maxLiquid * dt)
    const driving = drop >= stage.minDrop
    const { unitWork } = expansion(input, back, !driving, -40, game.world.space.scale)
    let moved = 0
    if (!front && canDrainToSurface(game, ox, oy)) moved = returnWater(game, ox, oy, map, take, temp)
    else if (!front || front.type === 'vent') {
      // Preserve the open drain for aqueous streams. Other fluids require a receiver.
      if (b.legacy && Object.keys(map).every(isAqueous)) moved = take
      else b.flowWarning = '无排水去向，请接回液管、储罐或水域'
    } else moved = pushFluidToTarget(game, ox, oy, b.dir, map, take, temp, 'low', back)
    if (moved > 0) {
      input.debit(moved)
      b.lastFlowLS = moved / dt
      work = b.lastFlowLS * unitWork
      tag = `低压过流 (${drop.toFixed(1)}bar)`
    } else tag = '出口已满或需接回液管'
  }
  generateFromWork(game, x, y, b, dt, work, hasPerk(game, 'turbine_impeller') ? 1.25 : 1)
  b.rotorSpeed = Math.min(1, b.genKW / generators.hydro_turbine.ratedKW)
  recordBuildingWork(
    b,
    dt,
    work > 0 || b.genKW > 0,
    b.genKW > 0 ? (work > 0 ? '水力发电' : '惯性续转') + ` +${b.genKW}kW` : tag,
  )
  return prevKW !== b.genKW
}
