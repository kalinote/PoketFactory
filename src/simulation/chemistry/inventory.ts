import { isChamber } from '@/buildings/guards'
import type { Building, Chamber, Tank } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { FLUIDS } from '@/data/fluids'
import type { Reaction } from '@/data/reactions'

export type Reactor = Chamber | Tank

export function addStock(target: Amounts, amounts: Amounts | null | undefined, factor = 1) {
  if (!amounts) return
  for (const [key, n] of Object.entries(amounts)) {
    const result = (target[key] ?? 0) + n * factor
    if (result <= 1e-10) delete target[key]
    else target[key] = result
  }
}

export function takeFrom(map: Amounts, key: string, amount: number) {
  const stock = map[key] ?? 0
  const taken = Math.min(stock, amount)
  const left = stock - taken
  if (left < 1e-10) delete map[key]
  else map[key] = left
  return amount - taken
}

// The first dissolving plate has a dedicated slot in PF 1–6. Include it
// in the same inventory as every later metal when solving or unloading.
export function plateWear(b: Building<'cell'>): Amounts {
  return { ...b.electrodeWear, iron_ingot: b.ironConsFrac }
}
export function setPlateWear(b: Building<'cell'>, key: string, n: number) {
  if (key === 'iron_ingot') b.ironConsFrac = n
  else if (n > 0) (b.electrodeWear ??= {})[key] = n
  else if (b.electrodeWear) delete b.electrodeWear[key]
}

// PF 1–6 have two named liquid slots and one fractional coal field.
// Other feeds and bed materials use the same generic maps.
export function liquidAmount(b: Chamber, key: string) {
  if (key === 'water') return b.waterInL
  if (key === 'ch3oh') return b.ch3ohInL
  return b.liquidFeed?.[key] ?? 0
}
export function setLiquid(b: Chamber, key: string, n: number) {
  if (key === 'water') b.waterInL = Math.max(0, n)
  else if (key === 'ch3oh') b.ch3ohInL = Math.max(0, n)
  else if (n > 1e-10) (b.liquidFeed ??= {})[key] = n
  else if (b.liquidFeed) delete b.liquidFeed[key]
}
export function surfaceRemainder(b: Chamber, key: string) {
  return key === 'coal' ? (b.gasifyCoalRem ?? 0) : (b.surfaceStock?.[key] ?? 0)
}
export function setSurfaceRemainder(b: Chamber, key: string, n: number) {
  if (key === 'coal') b.gasifyCoalRem = n
  else if (n > 1e-10) (b.surfaceStock ??= {})[key] = n
  else if (b.surfaceStock) delete b.surfaceStock[key]
}
export function gasInventory(b: Reactor) {
  const gas: Amounts = {}
  if (isChamber(b)) {
    addStock(gas, b.gasesIn)
    addStock(gas, b.gasOutBuf)
  } else for (const k in b.fluids) if (FLUIDS[k]?.kind === 'gas') gas[k] = b.fluids[k] ?? 0
  return gas
}
export function liquidInventory(b: Reactor) {
  if (isChamber(b)) return { ...b.liquidFeed, water: b.waterInL, ch3oh: b.ch3ohInL }
  const liquid: Amounts = {}
  for (const k in b.fluids) if (FLUIDS[k]?.kind === 'liquid') liquid[k] = b.fluids[k] ?? 0
  return liquid
}

export function countSolids(b: Reactor) {
  const solids: Amounts = {}
  for (const s of b.solids) solids[s.type] = (solids[s.type] ?? 0) + 1
  return solids
}

export function takeGas(b: Reactor, key: string, need: number, outFirst = false) {
  if (isChamber(b)) {
    const first = outFirst ? b.gasOutBuf : b.gasesIn
    const second = outFirst ? b.gasesIn : b.gasOutBuf
    const remaining = takeFrom(first, key, need)
    if (remaining > 0) takeFrom(second, key, remaining)
  } else takeFrom(b.fluids, key, need)
}

// Called after all solid, gas and liquid checks on this charge. A suspended
// batch owns its inputs until it finishes. Restoring it never debits twice.
export function reserveBatch(b: Reactor, rule: Reaction, outFirst?: (key: string) => boolean) {
  for (const [k, n] of Object.entries(rule.solidInputs ?? {})) {
    let count = n
    for (let i = 0; i < b.solids.length && count > 0;) {
      if (b.solids[i]?.type === k) {
        b.solids.splice(i, 1)
        count--
      } else i++
    }
  }
  for (const [key, n] of Object.entries(rule.liquidInputs ?? {})) {
    if (isChamber(b)) setLiquid(b, key, liquidAmount(b, key) - n)
    else takeFrom(b.fluids, key, n)
  }
  for (const [key, n] of Object.entries(rule.gasInputs ?? {})) takeGas(b, key, n, outFirst?.(key))
  b.activeRuleId = rule.id
  b.lastRuleId = rule.id
  b.progress = 0
}

export function solidProducts(rule: Reaction) {
  return rule.solidOutputs ?? (rule.primaryOutput ? [rule.primaryOutput] : [])
}

export function releaseProducts(
  b: Reactor,
  rule: Reaction,
  delta: number,
  productTemp: (type: string) => number,
) {
  if (delta > 0) {
    const chamber = isChamber(b)
    addStock(chamber ? b.gasOutBuf : b.fluids, rule.gasOutputs, delta)
    addStock(chamber ? b.liqOutBuf : b.fluids, rule.liquidOutputs, delta)
    if (chamber && (rule.gasOutputs || rule.liquidOutputs)) b.gasOutTemp = b.chamberTemp
  }
  if (b.progress < 1) return false
  for (const type of solidProducts(rule)) b.outputQueue.push({ type, temp: productTemp(type) })
  b.activeRuleId = null
  b.progress = 0
  return true
}
