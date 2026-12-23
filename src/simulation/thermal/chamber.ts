import { chambers } from '@/data/vessels'
import { getChamberStats } from '@/buildings/chambers'
import type { Chamber, ChamberTile, Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP } from '@/data/balance'
import { recordBuildingWork } from '@/simulation/telemetry'

import { getFluidTotal } from '../fluid/properties'
import { thermalStatus } from './process'
import type { ChamberStep } from './chamber/context'
import { runContinuousReactions, superheatGas } from './chamber/continuous'
import { sendFluids } from './chamber/discharge'
import { applyHeating } from './chamber/heating'
import { collectExits, collectGasOutlets, pullReactants, sendSolids } from './chamber/ports'
import { advanceReaction, startReaction } from './chamber/reactions'

export function stepChamber(game: GameState, x: number, y: number, b: Chamber, dt: number) {
  const isFurnace = chambers[b.type].heatSource === 'combustion'
  const pFactor = isFurnace ? 1 : b.powered ? b.powerRatio : 0
  if (!Array.isArray(b.solids)) b.solids = []
  if (!b.gasesIn) b.gasesIn = {}
  if (!b.gasOutBuf) b.gasOutBuf = {}
  if (typeof b.chamberTemp !== 'number') b.chamberTemp = AMBIENT_TEMP
  const targetT = typeof b.targetTempC === 'number' ? b.targetTempC : 750

  const cStats = getChamberStats(game, x, y)
  const chamberTiles: (Position & { obj: ChamberTile })[] = [{ x, y, obj: b }]
  for (const e of cStats.exts) {
    chamberTiles.push({ x: e.x, y: e.y, obj: e.b })
  }

  // Each phase reads the previous phase's writes within this same tick.
  const step: ChamberStep = { game, x, y, b, dt, targetT, isFurnace, pFactor, cStats, chamberTiles }
  pullReactants(step)
  const outlets = collectGasOutlets(step)
  const before = getFluidTotal(b.gasOutBuf)
  sendFluids(step, outlets)
  const exhaust = dt > 0 ? (before - getFluidTotal(b.gasOutBuf)) / dt : 0
  const { heating, effHeatCap } = applyHeating(step, outlets)
  // A ready charge can take its share before the remaining liquid boils.
  // Incomplete or cold recipes have no claim on the rest of the stream.
  let gasBlocked = b.legacy
    ? runContinuousReactions(step, outlets, effHeatCap, exhaust)
    : getFluidTotal(b.gasOutBuf) >= cStats.gasOutBlock - 1e-6
  const exits = collectExits(step)
  const outQueueFull = startReaction(step, outlets, exits, gasBlocked)
  if (!b.legacy) gasBlocked = runContinuousReactions(step, outlets, effHeatCap, exhaust)
  const working = advanceReaction(step)
  sendSolids(step, exits)
  const superheating = superheatGas(step, outlets, gasBlocked)

  const tag = chamberStatus(step, { heating, gasBlocked, outQueueFull, working, superheating })
  recordBuildingWork(
    b,
    dt,
    working || b.boilingNow || b.gasifyingNow || b.combustingNow || superheating || (isFurnace && heating),
    tag,
  )
}

function chamberStatus(
  { b, isFurnace, pFactor, targetT }: ChamberStep,
  {
    heating,
    gasBlocked,
    outQueueFull,
    working,
    superheating,
  }: {
    heating: boolean
    gasBlocked: boolean
    outQueueFull: boolean
    working: boolean
    superheating: boolean
  },
) {
  const flue = b.thermal?.flue
  if (flue?.blocked) return '烟气背压高，检查排烟与通风'
  if (flue?.supply === 0) return flue.ducted ? '供风管缺氧，检查进气' : '局部缺氧，加强通风'
  if (b.thermal?.limit) return thermalStatus(b)
  if (b.portWarn) return '接口不足(需扩腔)'
  if (working) return '反应中'
  if (b.combustingNow) return '煤炭氧化中'
  if (b.gasifyingNow) return '碳床气化中'
  if (b.boilingNow) return '沸腾产汽中'
  if (superheating) return '气体加热中'
  if (outQueueFull) return '固口堵塞'
  if (gasBlocked) return '气口堵塞'
  if (!isFurnace && targetT > 0) {
    if (!b.powered) return '未供电'
    if (pFactor <= 0) return '电网停电'
  }
  if (heating) return isFurnace ? '燃煤升温' : '升温中'
  if (isFurnace) {
    if (b.burnEnabled === false) return '点火关闭'
    return b.chamberTemp >= 950 ? '高温恒温' : '待加煤炭'
  }
  return targetT === 0 ? '加热关闭' : '恒温待料'
}
