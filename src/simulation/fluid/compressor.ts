import { motorLoad, motorRatio } from '../electricity/energy'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { motors, pressureStages } from '@/data/components'
import { compression } from '../thermal/physics'
import { recordBuildingWork } from '../telemetry'
import { stagePorts } from './stage'
import { pushFluidToTarget } from './transfer'

export function stepCompressor(game: GameState, x: number, y: number, b: Building<'compressor'>, dt: number) {
  b.stream = undefined
  const power = motorRatio(game, b)
  const stopped = b.control && !b.control.running
  const input = power > 0 && !stopped && dt > 0 ? stagePorts(game, x, y, b, 'low') : null
  let tag = stopped ? '自动停机' : !b.powered ? '未供电' : power <= 0 ? '电网停电' : '等待低压源'
  let load = 0
  if (input && !input.front) tag = '需后接低压源/前接高压设备'
  if (input && input.front && input.total > 0.05) {
    const stage = pressureStages.compressor
    const target = input.back || stage.deliveryBar
    const { outlet, flow, loadPerUnit } = compression(input, target, stage, motors.compressor, power)
    const proposed = Math.min(input.total * 0.6, flow * dt)
    const moved = pushFluidToTarget(
      game,
      input.ox,
      input.oy,
      b.dir,
      input.map,
      proposed,
      outlet,
      'high',
      target,
    )
    if (moved > 0) {
      input.debit(moved)
      b.stream = { flow: moved / dt, kind: input.kind, inlet: input.temp, outlet, dir: b.dir }
      load = b.stream.flow * loadPerUnit
      tag = power < 1 ? '电力不足' : '增压中'
    } else tag = '高压出口未接或已满'
  }
  motorLoad(game, x, y, b, dt, load)
  recordBuildingWork(b, dt * power, !!b.stream, tag)
}
