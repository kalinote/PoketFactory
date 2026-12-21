import { resolveFluidSourceAcrossBridge, resolveThroughBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { filterTankPortFluidMap, getGasSepOutMask, getPortFilterList } from '@/buildings/ports'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { AMBIENT_TEMP, DX, DY, GAS_SEP_RATE_SLS } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import {
  getFluidMapKind,
  getFluidTotal,
  getPressureTier,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { getDirectIntakeProxy, pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { inBounds } from '@/world/grid'

export function stepSeparator(game: GameState, x: number, y: number, b: Building<'gas_sep'>, dt: number) {
  const pFactor = b.powered ? b.powerRatio : 0
  const outMask = getGasSepOutMask(b)
  let working = false
  let tag = !b.powered ? '未供电' : pFactor <= 0 ? '电网停电' : '等待混合气'

  if (pFactor > 0) {
    type GasPort = { d: number; ox: number; oy: number; flt: string[] }
    const outPorts: GasPort[] = []
    const claimedGases = new Set<string>()
    for (const d of DIRECTIONS) {
      if (isPortClosed(b, d) || (outMask & (1 << d)) === 0) continue
      const ox = x + DX[d],
        oy = y + DY[d]
      if (!inBounds(ox, oy)) continue
      const dst = resolveThroughBridge(game, ox, oy, d).b
      if (!dst) continue
      const flt = getPortFilterList(b, d).filter((k) => FLUIDS[k]?.kind === 'gas')
      for (const gk of flt) claimedGases.add(gk)
      outPorts.push({ d, ox, oy, flt })
    }

    const sepSources = []
    const directSrc = getDirectIntakeProxy(b)
    if (directSrc) sepSources.push({ src: directSrc, res: null, outDir: -1 })
    for (const d of DIRECTIONS) {
      if (isPortClosed(b, d) || (outMask & (1 << d)) !== 0) continue
      const srcRes = resolveFluidSourceAcrossBridge(game, x, y, d)
      const nb = srcRes ? srcRes.b : null
      if (nb && isContainer(nb) && getPressureTier(nb.type) === 'low' && !isPortClosed(nb, (d + 2) % 4)) {
        sepSources.push({ src: nb, res: srcRes, outDir: (d + 2) % 4 })
      }
    }
    for (const { src, res: sRes, outDir: sOutDir } of sepSources) {
      if (!src.isDirect) syncLegacyFluidFields(src)
      const pullMap =
        !src.isDirect && sRes && isTankBuilding(src)
          ? filterTankPortFluidMap(game, sRes.x, sRes.y, src, sRes.portObj, sOutDir, src.fluids)
          : src.fluids
      const sTot = getFluidTotal(pullMap)
      if (sTot <= 0.05 || getFluidMapKind(pullMap) !== 'gas') continue

      const budget = GAS_SEP_RATE_SLS * dt * pFactor
      const pushGasPort = (p: GasPort, keys: string[]) => {
        const sub: Amounts = {}
        let subTot = 0
        for (const k of keys) {
          if (FLUIDS[k]?.kind !== 'gas') continue
          const v = Math.min(pullMap[k] || 0, src.fluids[k] || 0)
          if (v > 0.005) {
            sub[k] = v
            subTot += v
          }
        }
        if (subTot <= 0.005) return
        const want = Math.min(subTot, budget)
        const moved = pushFluidToTarget(
          game,
          p.ox,
          p.oy,
          p.d,
          sub,
          want,
          src.temp ?? AMBIENT_TEMP,
          'low',
          Math.max(1.0, src.pressure || 1.0),
        )
        if (moved > 1e-5) {
          const frac = Math.min(1, moved / subTot)
          for (const [k, amount] of Object.entries(sub)) {
            src.fluids[k] = Math.max(0, (src.fluids[k] || 0) - amount * frac)
            if (src.fluids[k] < 0.005) delete src.fluids[k]
          }
          working = true
        }
      }
      // Pass A: filtered gas output ports
      for (const p of outPorts) {
        if (p.flt.length > 0) pushGasPort(p, p.flt)
      }
      // Pass B: unfiltered output ports receive unclaimed residual gases
      for (const p of outPorts) {
        if (p.flt.length > 0) continue
        const unclaimed = Object.keys(pullMap).filter(
          (k) => FLUIDS[k]?.kind === 'gas' && !claimedGases.has(k) && (src.fluids[k] || 0) > 0.005,
        )
        if (unclaimed.length > 0) pushGasPort(p, unclaimed)
      }
      if (!src.isDirect) syncLegacyFluidFields(src)
    }
    if (working) {
      const lbl = [...claimedGases]
        .map((k) => FLUIDS[k]?.formula || k)
        .slice(0, 2)
        .join('/')
      tag = pFactor < 1 ? '电力不足' : lbl ? `分气 ${lbl} 中` : '气体分流中'
    }
  }
  recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag)
}
