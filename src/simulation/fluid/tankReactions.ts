import type { Tank } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { TANK_CAP_L } from '@/data/balance'
import { canIgnite, advanceBatch } from '../thermal/process'
import { rankedBatches, batchSpeed } from '../chemistry/kinetics'
import { CHEMICAL_REACTIONS } from '@/data/reactions'
import { getLiquidTotal, getGasTotal, getFluidTotal, getMaxBarForType } from './properties'

function consume(fluids: Amounts, inputs?: Amounts | null) {
  if (!inputs) return
  for (const [key, amount] of Object.entries(inputs)) {
    const left = (fluids[key] ?? 0) - amount
    if (left < 1e-8) delete fluids[key]
    else fluids[key] = left
  }
}

function startReaction(tank: Tank) {
  const rule = rankedBatches(tank).find((candidate) => canIgnite(tank, candidate))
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
  const delta = advanceBatch(tank, rule, dt, batchSpeed(tank, rule, speed), undefined, room)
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
