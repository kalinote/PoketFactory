import { generateFromWork } from './energy'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP } from '@/data/balance'
import { pressureStages } from '@/data/components'
import { expansion } from '../thermal/physics'
import { stagePorts } from '../fluid/stage'
import { pushFluidToTarget } from '../fluid/transfer'
import { recordBuildingWork } from '../telemetry'

export function stepRegulator(game: GameState, x: number, y: number, b: Building<'regulator'>, dt: number) {
  const prevKW = Math.round(b.genKW)
  const stage = pressureStages.regulator
  b.stream = undefined
  let work = 0
  const stopped = b.control && !b.control.running
  let tag = stopped ? '自动关闭' : '等待高压源'
  const input = !stopped && dt > 0 ? stagePorts(game, x, y, b, 'high') : null
  if (input) {
    const drop = input.pressure - input.back
    if (!input.front) tag = '需后接高压源/前接低压设备'
    else if (input.total <= 0.05 || drop <= stage.minDrop) tag = '压差不足'
    else {
      const rate = input.kind === 'gas' ? Math.min(drop * 180, stage.maxGas) : stage.maxLiquid
      const { outlet, unitWork } = expansion(input, input.back, !!b.throttle, stage.minTemp)
      const moved = pushFluidToTarget(
        game,
        input.ox,
        input.oy,
        b.dir,
        input.map,
        Math.min(input.total * 0.5, rate * dt),
        outlet,
        'low',
        input.back,
      )
      if (moved > 0) {
        input.debit(moved)
        b.stream = { flow: moved / dt, kind: input.kind, inlet: input.temp, outlet, dir: b.dir }
        work = b.stream.flow * unitWork
      } else tag = '低压出口未接或已满'
    }
  }
  b.warmSeconds =
    !b.throttle && b.stream?.kind === 'gas' && b.stream.outlet > AMBIENT_TEMP + 2
      ? Math.min(5, (b.warmSeconds ?? 0) + dt)
      : 0
  generateFromWork(game, x, y, b, dt, work)
  if (b.stream) tag = b.throttle ? '节流降压' : `膨胀发电 +${+b.genKW.toFixed(1)}kW`
  recordBuildingWork(b, dt, !!b.stream, tag)
  return Math.round(b.genKW) !== prevKW
}
