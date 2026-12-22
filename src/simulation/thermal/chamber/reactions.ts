import { AMBIENT_TEMP } from '@/data/balance'
import { CHEMICAL_REACTIONS, EMERGENT_RULES } from '@/data/reactions'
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
  tryRemeltComposedSolids(b, b.liqOutBuf, b.chamberTemp, dt)

  // 4. Emergent chemical rule matching purely by (chamberTemp, chamberPress, reactants, catalyst, C/O ratio)
  b.portWarn = ''
  b.pendingRuleId = null
  const outQueueFull = b.outputQueue.length >= 4 + cStats.extCount * 2
  if (!b.activeRuleId && !outQueueFull) {
    for (const rule of EMERGENT_RULES) {
      if (
        rule.id === 'water_vaporization' ||
        rule.id === 'water_gas_reaction' ||
        rule.id === 'boudouard_reaction' ||
        rule.id === 'coal_partial_combustion' ||
        rule.id === 'coal_complete_combustion'
      )
        continue // handled continuously in step 3b/3b2/3b3/3b4 above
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
      let ok = true
      if (rule.liquidInputs) {
        for (const [lk, amt] of Object.entries(rule.liquidInputs)) {
          if (lk === 'water' && (b.waterInL || 0) < amt) {
            ok = false
            break
          }
          if (lk === 'ch3oh' && (b.ch3ohInL || 0) < amt) {
            ok = false
            break
          }
        }
      }
      if (ok && rule.solidInputs) {
        for (const [sk, cnt] of Object.entries(rule.solidInputs)) {
          const have = b.solids.filter((s) => s.type === sk).length
          if (have < cnt) {
            ok = false
            break
          }
        }
      }
      const availGas = (gk: string) => (b.gasesIn[gk] || 0) + (b.gasOutBuf[gk] || 0)
      if (ok && rule.gasInputs) {
        for (const [gk, amt] of Object.entries(rule.gasInputs)) {
          if (availGas(gk) < amt) {
            ok = false
            break
          }
        }
      }
      if (ok && rule.highCarbonOrLimitedO2) {
        const o2Now = availGas('o2')
        const coalNow = b.solids.filter((s) => s.type === 'coal').length
        const isLimitedO2 = o2Now < 1020
        const isHighCarbon = coalNow >= 2 && b.chamberTemp >= 650
        if (!isLimitedO2 && !isHighCarbon) ok = false
      }
      if (ok && rule.maxGasIn) {
        for (const [gk, maxAmt] of Object.entries(rule.maxGasIn)) {
          if (availGas(gk) >= maxAmt) {
            ok = false
            break
          }
        }
      }
      if (ok && canIgnite(b, rule, cStats.tempReduction)) {
        // Check if output species count exceeds usable output ports -> prompt player to add extension modules!
        const outSolidsList = rule.solidOutputs
          ? rule.solidOutputs
          : rule.primaryOutput
            ? [rule.primaryOutput]
            : []
        const needSolidKinds = new Set(outSolidsList).size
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
        // Consume reactants (gases drawn from gasesIn first, then gasOutBuf for in-chamber chaining)
        if (rule.liquidInputs && rule.liquidInputs.water) {
          b.waterInL = Math.max(0, (b.waterInL || 0) - rule.liquidInputs.water)
        }
        if (rule.liquidInputs && rule.liquidInputs.ch3oh) {
          b.ch3ohInL = Math.max(0, (b.ch3ohInL || 0) - rule.liquidInputs.ch3oh)
        }
        if (rule.solidInputs) {
          for (const [sk, cnt] of Object.entries(rule.solidInputs)) {
            let rem = cnt
            for (let i = 0; i < b.solids.length && rem > 0;) {
              if (b.solids[i]?.type === sk) {
                b.solids.splice(i, 1)
                rem--
              } else i++
            }
          }
        }
        if (rule.gasInputs) {
          for (const [gk, amt] of Object.entries(rule.gasInputs)) {
            let need = amt
            const preferOutBuf = gasBlocked || !canExportGasViaPorts(gk)
            if (preferOutBuf) {
              const fromOut = Math.min(b.gasOutBuf[gk] || 0, need)
              if (fromOut > 0) {
                b.gasOutBuf[gk] = Math.max(0, (b.gasOutBuf[gk] || 0) - fromOut)
                if (b.gasOutBuf[gk] < 0.005) delete b.gasOutBuf[gk]
                need -= fromOut
              }
              if (need > 0 && (b.gasesIn[gk] || 0) > 0) {
                b.gasesIn[gk] = Math.max(0, (b.gasesIn[gk] ?? 0) - need)
                if (b.gasesIn[gk] < 0.005) delete b.gasesIn[gk]
              }
            } else {
              const fromIn = Math.min(b.gasesIn[gk] || 0, need)
              b.gasesIn[gk] = Math.max(0, (b.gasesIn[gk] || 0) - fromIn)
              if (b.gasesIn[gk] < 0.005) delete b.gasesIn[gk]
              need -= fromIn
              if (need > 0 && (b.gasOutBuf[gk] || 0) > 0) {
                b.gasOutBuf[gk] = Math.max(0, (b.gasOutBuf[gk] ?? 0) - need)
                if (b.gasOutBuf[gk] < 0.005) delete b.gasOutBuf[gk]
              }
            }
          }
        }
        b.activeRuleId = rule.id
        b.lastRuleId = rule.id
        b.progress = 0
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
        gasRoom <= 0 &&
        rule.gasInputs &&
        Object.keys(rule.gasInputs).some((key) => (b.gasOutBuf[key] ?? 0) > 0)
      ) {
        const products = Object.keys(rule.gasOutputs ?? {})
        gasRoom = limit - products.reduce((sum, key) => sum + (b.gasOutBuf[key] ?? 0), 0)
      }
      const room = Math.min(
        gasYield ? gasRoom / gasYield : 1,
        liquidYield ? (10 + 5 * cStats.extCount - getFluidTotal(b.liqOutBuf)) / liquidYield : 1,
      )
      const dProg = advanceBatch(b, rule, dt, cStats.speedMult, cStats.tempReduction, room)
      if (dProg > 0) {
        working = true
        if (rule.gasOutputs) {
          for (const [gk, gAmt] of Object.entries(rule.gasOutputs)) {
            b.gasOutBuf[gk] = (b.gasOutBuf[gk] || 0) + gAmt * dProg
          }
          b.gasOutTemp = b.chamberTemp
        }
        if (rule.liquidOutputs) {
          if (!b.liqOutBuf) b.liqOutBuf = {}
          for (const [lk, lAmt] of Object.entries(rule.liquidOutputs)) {
            b.liqOutBuf[lk] = (b.liqOutBuf[lk] || 0) + lAmt * dProg
          }
          b.gasOutTemp = b.chamberTemp
        }
      }
      if (b.progress >= 1) {
        const outSolidsList = rule.solidOutputs
          ? rule.solidOutputs
          : rule.primaryOutput
            ? [rule.primaryOutput]
            : []
        for (const outKey of outSolidsList) {
          const evOut = evalSolidEntity({ type: outKey })
          let outTemp = b.chamberTemp
          if (evOut && typeof evOut.meltC === 'number' && outTemp > evOut.meltC - 15) {
            outTemp = Math.max(AMBIENT_TEMP, Math.min(outTemp, evOut.meltC - 15))
          }
          b.outputQueue.push({ type: outKey, temp: outTemp })
        }
        game.emit({
          type: 'produced',
          station: 'chamber',
          x,
          y,
          color: rule.isPhysical ? '#afeaf7' : '#ffaf5f',
        })
        b.activeRuleId = null
        b.progress = 0
      }
    } else {
      b.activeRuleId = null
    }
  }

  return working
}
