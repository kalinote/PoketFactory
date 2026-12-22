import type { Tank } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { TANK_CAP_L } from '@/data/balance'
import { canIgnite, advanceBatch } from '../thermal/process'
import { CHEMICAL_REACTIONS, EMERGENT_RULES, type ProcessRule } from '@/data/reactions'
import { getLiquidTotal, getGasTotal, getFluidTotal, getMaxBarForType } from './properties'

function hasInputs(fluids: Amounts, inputs?: Amounts | null) {
  return !inputs || Object.entries(inputs).every(([key, amount]) => (fluids[key] ?? 0) >= amount)
}

function matches(tank: Tank, rule: ProcessRule) {
  if (rule.id === 'water_vaporization') return false
  if (!hasInputs(tank.fluids, rule.liquidInputs) || !hasInputs(tank.fluids, rule.gasInputs)) return false

  const count = (type: string) => tank.solids.filter((item) => item.type === type).length
  if (rule.solidInputs && Object.entries(rule.solidInputs).some(([type, n]) => count(type) < n)) return false
  if (
    rule.highCarbonOrLimitedO2 &&
    (tank.fluids.o2 ?? 0) >= 1020 &&
    !(count('coal') >= 2 && tank.temp >= 650)
  )
    return false
  if (rule.maxGasIn && Object.entries(rule.maxGasIn).some(([key, max]) => (tank.fluids[key] ?? 0) >= max))
    return false
  return canIgnite(tank, rule)
}

function consume(fluids: Amounts, inputs?: Amounts | null) {
  if (!inputs) return
  for (const [key, amount] of Object.entries(inputs)) {
    const left = (fluids[key] ?? 0) - amount
    if (left < 1e-8) delete fluids[key]
    else fluids[key] = left
  }
}

function startReaction(tank: Tank) {
  // 多个配方同时满足时，首版按配置顺序选中第一条。
  const rule = EMERGENT_RULES.find((candidate) => matches(tank, candidate))
  if (!rule) return
  consume(tank.fluids, rule.liquidInputs)
  if (rule.solidInputs) {
    for (const [key, count] of Object.entries(rule.solidInputs)) {
      let remaining = count
      for (let i = 0; i < tank.solids.length && remaining > 0;) {
        if (tank.solids[i]?.type === key) {
          tank.solids.splice(i, 1)
          remaining--
        } else i++
      }
    }
  }
  consume(tank.fluids, rule.gasInputs)
  tank.activeRuleId = rule.id
  tank.lastRuleId = rule.id
  tank.progress = 0
}

function produce(fluids: Amounts, progress: number, outputs?: Amounts | null) {
  if (!outputs) return
  for (const [key, amount] of Object.entries(outputs)) {
    fluids[key] = (fluids[key] ?? 0) + amount * progress
  }
}

export function stepTankReaction(tank: Tank, dt: number, speed: number, hasFluid: boolean) {
  if (!tank.activeRuleId && tank.outputQueue.length < 6 && (tank.solids.length || hasFluid))
    startReaction(tank)
  if (!tank.activeRuleId) return
  const rule = CHEMICAL_REACTIONS[tank.activeRuleId]
  if (!rule) {
    tank.activeRuleId = null
    return
  }

  // 连续流体产量取本步进度差，固体只在完成时入队一次。读档续算也遵循同一规则。
  const cap = tank._capL ?? TANK_CAP_L
  const liquid = getLiquidTotal(tank.fluids) + getFluidTotal(tank.frozen ?? {})
  const maxGas = (1 + (tank._maxBar ?? getMaxBarForType(tank.type))) * Math.max(80, cap - liquid)
  const gasYield = rule.gasOutputs ? getFluidTotal(rule.gasOutputs) : 0
  const liquidYield = rule.liquidOutputs ? getFluidTotal(rule.liquidOutputs) : 0
  const room = Math.min(
    gasYield ? (maxGas - getGasTotal(tank.fluids)) / gasYield : 1,
    liquidYield ? (cap - liquid) / liquidYield : 1,
  )
  const delta = advanceBatch(tank, rule, dt, speed, undefined, room)
  if (delta > 0) {
    produce(tank.fluids, delta, rule.gasOutputs)
    produce(tank.fluids, delta, rule.liquidOutputs)
  }
  if (tank.progress < 1) return
  const products = rule.solidOutputs ?? (rule.primaryOutput ? [rule.primaryOutput] : [])
  for (const type of products) tank.outputQueue.push({ type, temp: tank.temp })
  tank.activeRuleId = null
  tank.progress = 0
}
