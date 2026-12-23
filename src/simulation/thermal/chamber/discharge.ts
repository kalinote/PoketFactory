import { admitsBlend, describeBlend } from '@/buildings/ports'
import { deliveryTier } from '../../fluid/feed'
import { getTankHost } from '@/buildings/tanks'
import { resolveThroughBridge } from '@/buildings/connections'
import { addStock } from '../../chemistry/inventory'
import { requiredAt } from '@/core/collections'
import type { Amounts } from '@/core/types/material'
import { AMBIENT_TEMP } from '@/data/balance'
import { getFluidTotal, getPressureTier } from '@/simulation/fluid/properties'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'

import type { ChamberStep, GasOutlets, GasPort } from './context'

// Flush buffered liquids before computing gas back-pressure for the same tile.
export function sendFluids(
  { game, b, dt, cStats, pFactor, isFurnace }: ChamberStep,
  { openGasPushPorts, claimedFluidsAll }: GasOutlets,
) {
  function getOutTier(p: GasPort, bar: number) {
    const { b: gt, x, y } = resolveThroughBridge(game, p.gx, p.gy, p.d)
    if (b.legacy) return gt && getPressureTier(gt.type) === 'high' && bar >= 3 ? 'high' : 'low'
    return deliveryTier(gt?.type === 'tank_ext' ? getTankHost(game, x, y)?.b : gt, bar)
  }
  function sendStream(stock: Amounts, rate: number, temp: number, bar: number, gas: boolean) {
    const count = openGasPushPorts.length
    const start = (b.gasPortRR ?? 0) % count
    let sent = 0
    for (let i = 0; i < count; i++) {
      const p = requiredAt(openGasPushPorts, (i + start) % count)
      const total = getFluidTotal(stock)
      if (total <= 1e-6) break
      if (!admitsBlend(p.obj, p.d, stock, b)) continue
      const moved = pushFluidToTarget(
        game,
        p.gx,
        p.gy,
        p.d,
        stock,
        Math.min(total, rate),
        temp,
        gas ? getOutTier(p, bar) : 'low',
        bar,
      )
      if (moved > 0) {
        addStock(stock, stock, -moved / total)
        sent += moved
      }
    }
    if (sent > 0) b.gasPortRR = (start + 1) % count
    else b.flowWarning ??= describeBlend(stock) + '。出口受阻，检查接管、压力等级与下游容量'
  }
  if (openGasPushPorts.length > 0 && b.liqOutBuf && getFluidTotal(b.liqOutBuf) > 0.005) {
    const outT = Math.max(AMBIENT_TEMP, b.gasOutTemp || b.chamberTemp)
    const pushLiqSubset = (p: GasPort, keys: string[]) => {
      const subMap: Amounts = {}
      let subTot = 0
      for (const k of keys) {
        const v = b.liqOutBuf[k] || 0
        if (v > 0.002) {
          subMap[k] = v
          subTot += v
        }
      }
      if (subTot <= 0.005) return
      const sentL = pushFluidToTarget(
        game,
        p.gx,
        p.gy,
        p.d,
        subMap,
        Math.min(subTot, 12 * dt),
        outT,
        'low',
        2.4,
      )
      if (sentL > 1e-5) {
        const frac = Math.min(1, sentL / subTot)
        for (const [k, amount] of Object.entries(subMap)) {
          b.liqOutBuf[k] = Math.max(0, (b.liqOutBuf[k] || 0) - amount * frac)
          if (b.liqOutBuf[k] < 0.002) delete b.liqOutBuf[k]
        }
      }
    }
    if (!b.legacy) sendStream(b.liqOutBuf, 12 * dt, outT, 2.4, false)
    else {
      // Pass A: explicit whitelist ports
      for (const p of openGasPushPorts) {
        if (p.filter.length === 0) continue
        pushLiqSubset(p, p.filter)
      }
      // Pass B: unfiltered auto ports (only unclaimed liquids)
      const autoLiqPorts = openGasPushPorts.filter((p) => p.filter.length === 0)
      for (const p of autoLiqPorts) {
        const unclaimed = Object.keys(b.liqOutBuf).filter(
          (k) => (b.liqOutBuf[k] || 0) > 0.005 && !claimedFluidsAll.has(k),
        )
        if (unclaimed.length === 0) break
        pushLiqSubset(p, unclaimed)
      }
    }
  }
  const rawBp = Math.min(cStats.maxBar * 0.96, b.backPressBar || 0)
  const bpEff = isFurnace
    ? (b.burnTimer || 0) > 0
      ? 1.0
      : b.burnEnabled === false
        ? 0.35
        : Math.max(0.35, Math.min(1.0, ((b.chamberTemp ?? AMBIENT_TEMP) - AMBIENT_TEMP) / 600))
    : pFactor
  const targetBp = +(rawBp * bpEff).toFixed(2)
  b.effectiveBackPressBar = targetBp
  const bpOpenFrac =
    targetBp <= 0.05
      ? 1.0
      : Math.max(
          0,
          Math.min(1, ((b.chamberPress || 0) - targetBp) / Math.max(0.4, Math.min(1.0, targetBp * 0.08))),
        )
  if (openGasPushPorts.length > 0 && getFluidTotal(b.gasOutBuf) > 0.01 && bpOpenFrac > 0.01) {
    const outT = Math.max(AMBIENT_TEMP, b.gasOutTemp || b.chamberTemp)
    const outP = Math.max(targetBp > 0 ? targetBp : 1.2, b.chamberPress || 0)
    if (!b.legacy) {
      sendStream(b.gasOutBuf, 1200 * bpOpenFrac * dt, outT, outP, true)
      return
    }
    const pushGasSubset = (p: GasPort, keys: string[]) => {
      const subMap: Amounts = {}
      let subTot = 0
      for (const k of keys) {
        const v = b.gasOutBuf[k] || 0
        if (v > 0.01) {
          subMap[k] = v
          subTot += v
        }
      }
      if (subTot <= 0.01) return false
      const sendWant = Math.min(subTot, 1200 * bpOpenFrac * dt)
      const sent = pushFluidToTarget(game, p.gx, p.gy, p.d, subMap, sendWant, outT, getOutTier(p, outP), outP)
      if (sent > 1e-4) {
        const frac = Math.min(1, sent / subTot)
        for (const [k, amount] of Object.entries(subMap)) {
          b.gasOutBuf[k] = Math.max(0, (b.gasOutBuf[k] || 0) - amount * frac)
          if (b.gasOutBuf[k] < 0.005) delete b.gasOutBuf[k]
        }
        return true
      }
      return false
    }
    // Pass A: explicit whitelist ports (round-robin start when multiple ports claim same gas)
    const fltGasPorts = openGasPushPorts.filter((p) => p.filter.length > 0)
    const rrG = (b.gasPortRR || 0) % Math.max(1, fltGasPorts.length)
    let anyFltGasSent = false
    for (let i = 0; i < fltGasPorts.length; i++) {
      const p = requiredAt(fltGasPorts, (rrG + i) % fltGasPorts.length)
      if (pushGasSubset(p, p.filter)) anyFltGasSent = true
    }
    if (anyFltGasSent && fltGasPorts.length > 1) b.gasPortRR = (rrG + 1) % fltGasPorts.length
    // Pass B: auto gas ports (exclude explicitly claimed gases; auto-split distinct gases across multiple auto ports)
    const autoGasPorts = openGasPushPorts.filter((p) => p.filter.length === 0)
    const unclaimedKeys = Object.keys(b.gasOutBuf).filter(
      (k) => (b.gasOutBuf[k] || 0) > 0.01 && !claimedFluidsAll.has(k),
    )
    for (let apIdx = 0; apIdx < autoGasPorts.length; apIdx++) {
      const p = requiredAt(autoGasPorts, apIdx)
      const activeKeys = unclaimedKeys.filter((k) => (b.gasOutBuf[k] || 0) > 0.01)
      if (activeKeys.length === 0) break
      if (autoGasPorts.length > 1 && activeKeys.length > 1) {
        pushGasSubset(p, [requiredAt(activeKeys, apIdx % activeKeys.length)])
      } else {
        pushGasSubset(p, activeKeys)
      }
    }
  }
}
