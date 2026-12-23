import { hasIntake } from '@/buildings/guards'
import { intakes } from '@/data/vessels'
import { stepPressureStage } from './regulator'
import { generateFromWork } from './energy'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { HEAT_TO_KW } from '@/data/balance'
import { pressureStages, generators } from '@/data/components'
import { vaporRules } from '@/data/phase'
import { hasPerk } from '@/progression/contracts'
import { getFluidPhasePoints, getPrimaryFluidKey } from '../fluid/properties'
import { stagePorts } from '../fluid/stage'
import { pushFluidToTarget } from '../fluid/transfer'
import { emitGas } from '../environment/media'
import { hotExpansion } from '../thermal/physics'
import { recordBuildingWork } from '../telemetry'

export function stepTurbine(game: GameState, x: number, y: number, b: Building<'turbine'>, dt: number) {
  if (b.expander) return stepPressureStage(game, x, y, b, dt)
  b.stream = undefined
  b.warmSeconds = 0
  const prevKW = b.genKW
  const stage = pressureStages.turbine
  const input = dt > 0 ? stagePorts(game, x, y, b) : null
  let tag = '等待高温/高压气体'
  let work = 0,
    releasedHeat = 0
  b.lastFlowSLs = b.lastThermalKW = b.lastPressKW = 0
  if (input?.kind === 'liquid') tag = '仅支持气体驱动'
  else if (input && input.back > input.pressure + 0.01) tag = '排气背压过高'
  else if (input && input.total > 0.1) {
    const { map, total, ox, oy, front, destination, pressure, back, temp } = input
    b.lastInTemp = temp
    b.lastInPress = pressure
    const nextStage = hasIntake(destination)
    const exhaustPressure = nextStage ? Math.max(back, pressure * stage.exhaustFraction) : back
    const { outlet, sensible, head, driving } = hotExpansion(input, exhaustPressure, stage)
    const take = Math.min(total * (driving ? 0.55 : 0.6), stage.maxGas * dt)
    let moved: number
    if (!front) {
      moved = emitGas(game, ox, oy, map, take, outlet)
    } else {
      const key = getPrimaryFluidKey(map)
      const rule = key && map[key] === total ? vaporRules.get(key) : undefined
      // Only a single pure condensable stream can feed a liquid-only
      // inlet directly. An ordinary pipe keeps the vapour and resolves
      // its own two-phase equilibrium on the following tick.
      const liquidOnly =
        destination?.type === 'electrolyzer' ||
        (nextStage && !intakes[destination.type].gasSL && intakes[destination.type].liquidL > 0)
      if (rule && liquidOnly && outlet < getFluidPhasePoints(rule.id, back).boilC) {
        const liquid = take / rule.slPerL
        const accepted = pushFluidToTarget(
          game,
          ox,
          oy,
          b.dir,
          { [rule.liquid]: liquid },
          liquid,
          outlet,
          'low',
          exhaustPressure,
        )
        moved = accepted * rule.slPerL
        releasedHeat = (accepted * rule.vaporization * HEAT_TO_KW) / dt
      } else moved = pushFluidToTarget(game, ox, oy, b.dir, map, take, outlet, 'low', exhaustPressure)
    }
    if (moved > 0) {
      input.debit(moved)
      if (driving) {
        const flow = moved / dt
        b.lastFlowSLs = flow
        b.lastThermalKW = +(flow * sensible).toFixed(1)
        b.lastPressKW = +(flow * head).toFixed(1)
        work = flow * (sensible + head)
      } else tag = `低温/低压过流 (${Math.round(temp)}°C)`
    } else tag = '排气侧已满/类型不符'
  }
  generateFromWork(game, x, y, b, dt, work, hasPerk(game, 'turbine_impeller') ? 1.25 : 1, releasedHeat)
  b.rotorSpeed = Math.min(1, b.genKW / generators.turbine.ratedKW)
  recordBuildingWork(
    b,
    dt,
    work > 0 || b.genKW > 0,
    b.genKW > 0 ? (work > 0 ? '发电中' : '惯性续转') + ` +${b.genKW}kW` : tag,
  )
  return prevKW !== b.genKW
}
