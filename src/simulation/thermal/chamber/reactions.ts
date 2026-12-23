import { reserveBatch, releaseProducts, solidProducts } from '../../chemistry/inventory'
import { AMBIENT_TEMP } from '@/data/balance'
import { CHEMICAL_REACTIONS } from '@/data/reactions'
import { rankedBatches, batchSpeed } from '@/simulation/chemistry/kinetics'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { tryRemeltComposedSolids } from '@/simulation/chemistry/remelt'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { canIgnite, advanceBatch } from '../process'

import type { ChamberStep, Exits, GasOutlets } from './context'

export function startReaction(
  { b, cStats, dt }: ChamberStep,
  { canExportGasViaPorts }: GasOutlets,
  { openSolidPorts, openGasCount }: Exits,
  gasBlocked: boolean,
) {
  // 3c. Emergent remelting of composed cast solids (e.g. ice gears -> water, alloy gears -> molten alloy!)
  if (!b.liqOutBuf) b.liqOutBuf = {}
  tryRemeltComposedSolids(b, b.liqOutBuf, b.chamberTemp, dt, cStats)

  // 4. Emergent chemical rule matching purely by (chamberTemp, chamberPress, reactants, catalyst, C/O ratio)
  b.portWarn = ''
  b.pendingRuleId = null
  const outQueueFull = b.outputQueue.length >= cStats.outputSlots
  if (!b.activeRuleId && !outQueueFull) {
    for (const rule of rankedBatches(b, cStats.catalystMult)) {
      if (gasBlocked) {
        if (!rule.gasInputs) continue
        let drawFromOut = 0
        for (const [gk, amt] of Object.entries(rule.gasInputs)) {
          drawFromOut += Math.min(b.gasOutBuf[gk] || 0, amt)
        }
        const outGasSum = rule.gasOutputs ? Object.values(rule.gasOutputs).reduce((s, v) => s + v, 0) : 0
        const outAllExportable =
          !rule.gasOutputs || Object.keys(rule.gasOutputs).every((gk: string) => canExportGasViaPorts(gk))
        if (drawFromOut <= 0.5 || (outGasSum > drawFromOut + 0.5 && !outAllExportable)) continue
      }
      if (canIgnite(b, rule, cStats.tempReduction)) {
        // Check if output species count exceeds usable output ports -> prompt player to add extension modules!
        const outSolidsList = solidProducts(rule)
        if (b.outputQueue.length + outSolidsList.length > cStats.outputSlots) continue
        const needSolidKinds = b.legacy ? new Set(outSolidsList).size : Number(outSolidsList.length > 0)
        const needGasKinds = rule.gasOutputs ? Object.keys(rule.gasOutputs).length : 0
        if (needSolidKinds > openSolidPorts.length) {
          b.pendingRuleId = rule.id
          b.portWarn = `需 ${needSolidKinds} 个固出口（当前 ${openSolidPorts.length} 个），可在「接口」多开固出口或拼接扩展腔体`
          continue
        }
        if (needGasKinds > 0 && openGasCount === 0) {
          b.pendingRuleId = rule.id
          b.portWarn = '反应产气但无可用气出口，请配置流出端口或「+ 扩展腔体」'
          continue
        }
        b.pendingRuleId = null
        b.portWarn = ''
        reserveBatch(b, rule, (key) => gasBlocked || !canExportGasViaPorts(key))
        break
      }
    }
  }

  return outQueueFull
}

export function advanceReaction({ game, x, y, b, dt, cStats }: ChamberStep) {
  // 5. Reaction kinetics & enthalpy feedback (runs on chamber temperature even without electricity!)
  let working = false
  if (b.activeRuleId) {
    const rule = CHEMICAL_REACTIONS[b.activeRuleId]
    if (rule) {
      const gasYield = rule.gasOutputs ? getFluidTotal(rule.gasOutputs) : 0
      const liquidYield = rule.liquidOutputs ? getFluidTotal(rule.liquidOutputs) : 0
      // A legacy overfilled buffer can still recycle a gas into an
      // exportable product. Only the new product needs free space there.
      const buffered = getFluidTotal(b.gasOutBuf)
      const limit = cStats.gasOutBlock ?? Infinity
      let gasRoom = limit - buffered
      if (
        b.legacy &&
        gasRoom <= 0 &&
        rule.gasInputs &&
        Object.keys(rule.gasInputs).some((key) => (b.gasOutBuf[key] ?? 0) > 0)
      ) {
        const products = Object.keys(rule.gasOutputs ?? {})
        gasRoom = limit - products.reduce((sum, key) => sum + (b.gasOutBuf[key] ?? 0), 0)
      }
      const room = Math.min(
        gasYield ? gasRoom / gasYield : 1,
        liquidYield ? (cStats.liquidOutCap - getFluidTotal(b.liqOutBuf)) / liquidYield : 1,
      )
      const dProg = advanceBatch(
        b,
        rule,
        dt,
        batchSpeed(b, rule, cStats.speedMult, cStats.catalystMult),
        cStats.tempReduction,
        room,
      )
      working = dProg > 0
      const complete = releaseProducts(b, rule, dProg, (type) => {
        const ev = evalSolidEntity({ type })
        return Math.max(AMBIENT_TEMP, Math.min(b.chamberTemp, ev.meltC - 15))
      })
      if (complete) {
        game.emit({
          type: 'produced',
          station: 'chamber',
          x,
          y,
          color: rule.isPhysical ? '#afeaf7' : '#ffaf5f',
        })
      }
    } else {
      b.activeRuleId = null
    }
  }

  return working
}
