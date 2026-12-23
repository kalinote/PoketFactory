import { retainedVolume } from '@/simulation/fluid/solids'
import type { Tank } from '@/core/types/building'
import { reserveBatch, releaseProducts, solidProducts } from '../chemistry/inventory'
import { vessels, type VesselSpec } from '@/data/vessels'
import { canIgnite, advanceBatch } from '../thermal/process'
import { rankedBatches, batchSpeed } from '../chemistry/kinetics'
import { CHEMICAL_REACTIONS } from '@/data/reactions'
import { getLiquidTotal, getGasTotal, getFluidTotal, getMaxBarForType } from './properties'

export function startReaction(tank: Tank, slots: number) {
  if (tank.activeRuleId || tank.outputQueue.length >= slots) return
  const rule = rankedBatches(tank).find(
    (candidate) =>
      tank.outputQueue.length + solidProducts(candidate).length <= slots && canIgnite(tank, candidate),
  )
  if (rule) reserveBatch(tank, rule)
}

export function stepTankReaction(
  tank: Tank,
  dt: number,
  speed: number,
  hasFluid: boolean,
  spec: VesselSpec = vessels[tank.type],
) {
  if (!tank.activeRuleId && tank.outputQueue.length < spec.outputSlots && (tank.solids.length || hasFluid))
    startReaction(tank, spec.outputSlots)
  if (!tank.activeRuleId) return
  const rule = CHEMICAL_REACTIONS[tank.activeRuleId]
  if (!rule) {
    tank.activeRuleId = null
    return
  }

  // 连续流体产量取本步进度差，固体只在完成时入队一次。读档续算也遵循同一规则。
  const cap = tank._capL ?? spec.capacityL
  const liquid = getLiquidTotal(tank.fluids) + retainedVolume(tank.frozen)
  const maxGas =
    (1 + (tank._maxBar ?? getMaxBarForType(tank.type))) * Math.max(spec.minHeadspaceL, cap - liquid)
  const gasYield = rule.gasOutputs ? getFluidTotal(rule.gasOutputs) : 0
  const liquidYield = rule.liquidOutputs ? getFluidTotal(rule.liquidOutputs) : 0
  const room = Math.min(
    gasYield ? (maxGas - getGasTotal(tank.fluids)) / gasYield : 1,
    liquidYield ? (cap - liquid) / liquidYield : 1,
  )
  const delta = advanceBatch(tank, rule, dt, batchSpeed(tank, rule, speed), undefined, room)
  releaseProducts(tank, rule, delta, () => tank.temp)
}
