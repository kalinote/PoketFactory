import { liquidInventory } from './chemistry/inventory'
import { getChamberHost } from '@/buildings/chambers'
import { isBelt, isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { isPowerFacility } from '@/buildings/kinds'
import { getTankHost } from '@/buildings/tanks'
import type { Building, Snapshot } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, CELL_MAX_KW, COLS, HYDRO_MAX_KW, ROWS, TURBINE_MAX_KW } from '@/data/balance'
import { COAL_GEN_OUTPUT, SOLAR_OUTPUT } from '@/data/buildings'
import { ensureFluidsMap, getFluidTotal, getGasTotal, getLiquidTotal } from '@/simulation/fluid/properties'
import { getBuildingAt } from '@/world/grid'

export function recordBuildingWork(b: Building, dt: number, isWorking: boolean, stateTag: string) {
  const WINDOW = 10
  b.activeSec = (b.activeSec || 0) + (isWorking ? dt : 0)
  b.totalSec = (b.totalSec || 0) + dt
  if (b.totalSec > WINDOW) {
    const factor = WINDOW / b.totalSec
    b.activeSec *= factor
    b.totalSec = WINDOW
  }
  b.stateTag = stateTag
}

const TELEMETRY_MAX = 60

export function resolveStatsTarget(game: GameState, b: Building, x: number, y: number) {
  if (!b) return null
  if (b.type === 'chamber_ext') {
    const ch = getChamberHost(game, x, y)
    if (ch) return { b: ch.b, x: ch.x, y: ch.y }
  }
  if (b.type === 'tank_ext') {
    const th = getTankHost(game, x, y)
    if (th) return { b: th.b, x: th.x, y: th.y }
  }
  return { b, x, y }
}

export function captureBuildingSnapshot(game: GameState, b: Building): Snapshot {
  let eff =
    b.totalSec > 0.05 ? Math.round(Math.max(0, Math.min(1, (b.activeSec || 0) / b.totalSec)) * 100) : 0
  let temp = null,
    press = null,
    kw = null,
    flow = null,
    vol = null,
    gas = null,
    rpm = null
  let work = eff >= 5 ? 1 : 0

  if (isChamber(b)) {
    temp = +(b.chamberTemp ?? AMBIENT_TEMP).toFixed(1)
    press = +(b.chamberPress || 0).toFixed(2)
    gas = Math.round(getFluidTotal(b.gasesIn || {}) + getFluidTotal(b.gasOutBuf || {}))
    vol = +(getFluidTotal(liquidInventory(b)) + getFluidTotal(b.liqOutBuf || {})).toFixed(2)
    work = b.activeRuleId || b.boilingNow || b.gasifyingNow || (b.burnTimer || 0) > 0 ? 1 : 0
  } else if (isTankBuilding(b)) {
    const fm = ensureFluidsMap(b)
    temp = +(b.temp ?? AMBIENT_TEMP).toFixed(1)
    press = +(b.pressure || 0).toFixed(2)
    vol = +getLiquidTotal(fm).toFixed(1)
    gas = Math.round(getGasTotal(fm))
    work = vol > 0.05 || gas > 1 || (b.solids || []).length > 0 ? 1 : 0
  } else if (isContainer(b)) {
    const fm = ensureFluidsMap(b)
    temp = +(b.temp ?? AMBIENT_TEMP).toFixed(1)
    press = +(b.pressure || 0).toFixed(2)
    flow = +(b.lastFlowLS || 0).toFixed(1)
    vol = +getFluidTotal(fm).toFixed(1)
    work = flow > 0.05 ? 1 : 0
  } else if (b.type === 'regulator' || b.type === 'compressor') {
    temp = b.stream?.outlet ?? null
    flow = b.stream?.flow ?? 0
    kw = b.type === 'regulator' ? b.genKW : -(b.energy?.drawKW ?? 0)
    work = flow > 0 ? 1 : 0
  } else if (b.type === 'membrane') {
    flow = b.flux ?? 0
    press = b.backBar ?? 0
    work = flow > 0 ? 1 : 0
  } else if (b.type === 'turbine') {
    kw = Math.round(b.genKW || 0)
    temp = +(b.lastInTemp ?? AMBIENT_TEMP).toFixed(1)
    press = +(b.lastInPress || 0).toFixed(2)
    flow = Math.round(b.lastFlowSLs || 0)
    eff = Math.min(100, Math.round((kw / Math.max(1, TURBINE_MAX_KW)) * 100))
    work = kw > 0 ? 1 : 0
  } else if (b.type === 'hydro_turbine') {
    kw = Math.round(b.genKW || 0)
    press = +(b.lastInPress || 0).toFixed(2)
    flow = +(b.lastFlowLS || 0).toFixed(1)
    eff = Math.min(100, Math.round((kw / Math.max(1, HYDRO_MAX_KW)) * 100))
    work = kw > 0 ? 1 : 0
  } else if (b.type === 'cell') {
    kw = Math.round(b.genKW - b.chargeKW)
    temp = +(b.temp ?? AMBIENT_TEMP).toFixed(1)
    eff = Math.min(100, Math.round((Math.abs(kw) / Math.max(1, CELL_MAX_KW)) * 100))
    work = kw !== 0 ? 1 : 0
  } else if (b.type === 'electrolyzer') {
    kw = -(b.energy?.drawKW ?? 0)
    work = b.working ? 1 : 0
  } else if (b.type === 'heat_exchanger' || b.type === 'heat_pipe') {
    kw = +(b.lastTransferKW || 0).toFixed(1)
    if (b.type === 'heat_exchanger' && b.isolated) work = b.channels?.some(Boolean) ? 1 : 0
    else {
      temp = +(b.temp ?? AMBIENT_TEMP).toFixed(1)
      work = kw > 0 ? 1 : 0
    }
  } else if (b.type === 'caster') {
    temp = +(typeof b.temp === 'number' ? b.temp : (b.inTemp ?? AMBIENT_TEMP)).toFixed(1)
    vol = +getFluidTotal(b.inFluids || {}).toFixed(2)
    work = b.crafting ? 1 : 0
  } else if (b.type === 'steam_trap') {
    flow = +(b.lastDrainLS || 0).toFixed(2)
    work = b.draining ? 1 : 0
  } else if (b.type === 'intake') {
    flow = +(b.lastFlowSLs || 0).toFixed(1)
    rpm = Math.round(b.actualRpm || 0)
    work = rpm > 10 ? 1 : 0
  } else if (b.type === 'vent') {
    flow = Math.round(b.ventRate || 0)
    work = b.venting ? 1 : 0
  } else if (b.type === 'storage') {
    vol = (b.items || []).length
    work = vol > 0 ? 1 : 0
  } else if (isPowerFacility(b.type, b.legacy)) {
    const net = b.netId >= 0 ? game.world.powerState.networks[b.netId] : null
    if (b.type === 'solar') {
      kw = SOLAR_OUTPUT
      eff = 100
      work = 1
    } else if (b.type === 'coal_gen') {
      temp = b.temp
      kw = b.energy?.generationKW ?? (b.burning ? COAL_GEN_OUTPUT : 0)
      eff = b.burning ? 100 : 0
      work = b.burning ? 1 : 0
    } else {
      kw = net ? Math.round(net.supply) : 0
      vol = net ? Math.round(net.demand) : 0
      eff = net && net.supply > 0 ? Math.min(200, Math.round((net.demand / net.supply) * 100)) : 0
      work = kw > 0 ? 1 : 0
    }
  } else if (isBelt(b) || b.type === 'splitter') {
    temp = b.item ? +(b.item.temp ?? AMBIENT_TEMP).toFixed(1) : AMBIENT_TEMP
  }

  return { s: game.runtime.telemetrySec, t: temp, p: press, eff, kw, flow, vol, gas, rpm, work }
}

export function sampleAllBuildingsTelemetry(game: GameState) {
  if (!game.world.level) game.runtime.telemetrySec++
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b || b.type === 'chamber_ext' || b.type === 'tank_ext') continue
      if (!Array.isArray(b._hist)) b._hist = []
      b._hist.push(captureBuildingSnapshot(game, b))
      if (b._hist.length > TELEMETRY_MAX) b._hist.shift()
    }
  }
  if (!game.world.level) game.emit({ type: 'telemetry' })
}
