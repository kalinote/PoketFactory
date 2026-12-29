import { isStopped } from '@/buildings/kinds'
import { generateFromWork } from './energy'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP } from '@/data/balance'
import { generators, pressureStages } from '@/data/components'
import { expansion } from '../thermal/physics'
import { stagePorts } from '../fluid/stage'
import { pushFluidToTarget } from '../fluid/transfer'
import { recordBuildingWork } from '../telemetry'

export function stepRegulator(game: GameState, x: number, y: number, b: Building<'regulator'>, dt: number) {
  return stepPressureStage(game, x, y, b, dt)
}

// The pressure drop is spent once, either across a valve or across the
// installed rotor. An old combined valve retains its original work cap.
export function stepPressureStage(
  game: GameState,
  x: number,
  y: number,
  b: Building<'turbine' | 'hydro_turbine' | 'regulator'>,
  dt: number,
) {
  const throttle = b.type === 'regulator' && (!b.legacy || !!b.throttle)
  const prevKW = Math.round(b.genKW)
  const stage = pressureStages.regulator
  b.stream = undefined
  let work = 0
  const stopped = b.type === 'regulator' && isStopped(b)
  let tag = stopped ? (b.control && !b.control.manual ? '自动关闭' : '手动停机') : '等待高压源'
  const input = !stopped && dt > 0 ? stagePorts(game, x, y, b) : null
  b.lastInPress = input?.pressure ?? 0
  if (b.type === 'turbine') {
    b.lastFlowSLs = b.lastThermalKW = b.lastPressKW = 0
    b.lastInTemp = input?.temp ?? AMBIENT_TEMP
  }
  if (b.type === 'hydro_turbine') b.lastFlowLS = 0
  if (
    input &&
    ((b.type === 'turbine' && input.kind !== 'gas') ||
      (b.type === 'hydro_turbine' && input.kind !== 'liquid'))
  )
    tag = '叶轮与工质相态不匹配'
  else if (input) {
    const drop = input.pressure - input.back
    if (!input.front) tag = '需后接高压源/前接低压设备'
    else if (input.total <= 0.05 || drop <= stage.minDrop) tag = '压差不足'
    else {
      const rate = input.kind === 'gas' ? Math.min(drop * 180, stage.maxGas) : stage.maxLiquid
      const { outlet, unitWork } = expansion(
        input,
        input.back,
        throttle,
        stage.minTemp,
        game.world.space.scale,
      )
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
        if (b.type === 'turbine') {
          b.lastFlowSLs = b.stream.flow
          b.lastPressKW = work
        }
        if (b.type === 'hydro_turbine') b.lastFlowLS = b.stream.flow
      } else tag = '低压出口未接或已满'
    }
  }
  b.warmSeconds =
    !throttle && b.stream?.kind === 'gas' && b.stream.outlet > AMBIENT_TEMP + 2
      ? Math.min(5, (b.warmSeconds ?? 0) + dt)
      : 0
  generateFromWork(game, x, y, b, dt, work)
  if (b.type !== 'regulator') b.rotorSpeed = Math.min(1, b.genKW / generators[b.type].ratedKW)
  if (b.stream) tag = throttle ? '节流降压' : `膨胀发电 +${+b.genKW.toFixed(1)}kW`
  recordBuildingWork(b, dt, !!b.stream, tag)
  return Math.round(b.genKW) !== prevKW
}
