import type { Building } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { hasIntake, isChamber, isTankBuilding } from '@/buildings/guards'
import { fireboxes } from '@/data/components'
import { fuelFor } from '@/simulation/chemistry/combustion'
import { splitPaths, splitStage } from '@/data/electrochem'

export function hasRotor(b: Building): b is Building<'regulator' | 'turbine' | 'hydro_turbine'> {
  return b.type === 'regulator' || b.type === 'turbine' || b.type === 'hydro_turbine'
}

// Select the smallest wire version which preserves the state. Empty starter
// factories can still round-trip through the original decoder unchanged.
export function needsProcessState(b: Building | null) {
  if (!b) return false
  if (isTankBuilding(b)) return b.activeRuleId || b.outputQueue.length || b.solids.length > 256
  if (b.type === 'caster') return b.crafting || b.outputItem || Object.keys(b.inFluids).length
  if (b.type === 'heat_exchanger' || b.type === 'bottler') return Object.keys(b.fluids).length
  if (b.type === 'coal_gen')
    return (b.activeFuelId && b.activeFuelId !== 'coal') || b.fuelQueue.some((k) => k !== 'coal')
  if (b.type === 'cell')
    return (
      b.circuit !== undefined ||
      b.biasV !== undefined ||
      b.electrodeWear ||
      b.pbRxnProg ||
      b.pbChargeProg ||
      b.ironConsFrac
    )
  if (b.type === 'electrolyzer') return b.biasV !== undefined || (b.feedId && b.feedId !== 'water')
  if (isChamber(b))
    return (
      b.solids.length > 15 ||
      b.outputQueue.length > 15 ||
      b.burnTimer ||
      b.liquidFeed ||
      b.surfaceStock ||
      b.waterInL ||
      b.ch3ohInL ||
      b.activeRuleId ||
      Object.keys(b.gasesIn).length ||
      Object.keys(b.gasOutBuf).length ||
      Object.keys(b.liqOutBuf).length
    )
  return (hasIntake(b) && b.inFluids && Object.keys(b.inFluids).length) || (hasRotor(b) && b.smoothKW)
}

export function restoreSplitFeed(
  b: Building<'electrolyzer'>,
  id: string | undefined,
  pending: Amounts | undefined,
) {
  const path = splitPaths.find((p) => p.feed === (id ?? 'water'))
  if (!path) throw new Error('未知电解原料')
  b.feedId = id
  if (!pending) return
  const gases: Amounts = {}
  for (const [k, n] of Object.entries(pending)) {
    if (!n) continue
    const port = [path.cathode, path.anode].find((p) => p.key === k)
    if (!port) throw new Error('电解缓冲与原料不匹配')
    // PF v6 stored up to a full feed tank of uncollected coproducts.
    if (n > Math.ceil(port.amount * splitStage.capacity) + 25) throw new Error('电解副产物超出容量')
    gases[k] = n
  }
  b.pendingGas = Object.keys(gases).length ? gases : undefined
}

export function restoreBurn(
  b: Building<'coal_gen' | 'smelter' | 'furnace'>,
  key: string | undefined,
  seconds: number,
) {
  if (!(seconds > 0)) return
  const fuel = fuelFor(key)
  if (!fuel || !key || b.type === 'smelter') throw new Error('存档燃料无效')
  b.activeFuelId = key
  b.burnTimer = Math.min(seconds, fuel.burnTime / fireboxes[b.type].airflow)
  if (b.type === 'coal_gen') b.burning = b.burnTimer > 0
}
