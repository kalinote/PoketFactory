import { motorLoad, motorRatio } from '../electricity/energy'
import { electrolysis } from '@/data/electrochem'
import { resolveFluidSourceAcrossBridge, resolveThroughBridge } from '@/buildings/connections'
import { isChamber, isContainer } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { isTankPortFluidAllowed } from '@/buildings/ports'
import { DIRECTIONS, isDirection } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY, ELECTROLYZER_WATER_LS } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import {
  ensureFluidsMap,
  getFluidMapKind,
  getFluidTotal,
  getGasCapSL,
  getPressureTier,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { inBounds } from '@/world/grid'

export function stepElectrolyzer(
  game: GameState,
  x: number,
  y: number,
  b: Building<'electrolyzer'>,
  dt: number,
) {
  const pFactor = motorRatio(game, b)
  const h2Dir = typeof b.h2OutDir === 'number' ? b.h2OutDir : b.dir
  const o2Dir = typeof b.o2OutDir === 'number' ? b.o2OutDir : (b.dir + 1) % 4
  let waterUsed = 0
  let working = false
  let tag = !b.powered ? '未供电' : pFactor <= 0 ? '电网停电' : '等待通水'

  // Pull liquid water from adjacent (or bridge-connected) low-pressure pipe/tank on non-output, non-closed sides
  for (const d of DIRECTIONS) {
    if (isPortClosed(b, d) || d === h2Dir || d === o2Dir) continue
    const srcRes = resolveFluidSourceAcrossBridge(game, x, y, d)
    if (!srcRes) continue
    const nb = srcRes.b
    if (!nb || !isContainer(nb) || getPressureTier(nb.type) !== 'low' || isPortClosed(nb, (d + 2) % 4))
      continue
    const fMap = ensureFluidsMap(nb)
    if (
      (b.waterInL || 0) < 3.0 &&
      (fMap.water || 0) > 0.001 &&
      isTankPortFluidAllowed(game, srcRes.x, srcRes.y, nb, srcRes.portObj, (d + 2) % 4, 'water')
    ) {
      const takeW = Math.min(fMap.water ?? 0, 3.0 - (b.waterInL || 0), 2.0 * dt)
      fMap.water = (fMap.water ?? 0) - takeW
      b.waterInL = (b.waterInL || 0) + takeW
      syncLegacyFluidFields(nb)
      if (srcRes.bridges) {
        const axis = d === 0 || d === 2 ? 0 : 1
        for (const br of srcRes.bridges) {
          if (axis === 0) {
            br.nsPulse = 0.25
            br.nsColor = FLUIDS.water.color
          } else {
            br.ewPulse = 0.25
            br.ewColor = FLUIDS.water.color
          }
        }
      }
    }
  }

  const pending = b.pendingGas ?? {}
  if (getFluidTotal(pending) > 0) {
    for (const [gas, dir] of [
      ['h2', h2Dir],
      ['o2', o2Dir],
    ] as const) {
      const qty = pending[gas] ?? 0
      if (!qty || !isDirection(dir) || isPortClosed(b, dir)) continue
      const moved = pushFluidToTarget(
        game,
        x + DX[dir],
        y + DY[dir],
        dir,
        { [gas]: qty },
        qty,
        45,
        'low',
        1.5,
      )
      if (qty - moved < 1e-6) delete pending[gas]
      else pending[gas] = qty - moved
    }
    tag = '等待排空剩余气体'
  }
  if (pFactor > 0 && !getFluidTotal(pending) && (b.waterInL || 0) >= 0.005) {
    const hx = isDirection(h2Dir) ? x + DX[h2Dir] : -1,
      hy = isDirection(h2Dir) ? y + DY[h2Dir] : -1
    const ox = isDirection(o2Dir) ? x + DX[o2Dir] : -1,
      oy = isDirection(o2Dir) ? y + DY[o2Dir] : -1
    const hTarget =
      h2Dir >= 0 && !isPortClosed(b, h2Dir) && inBounds(hx, hy)
        ? resolveThroughBridge(game, hx, hy, h2Dir).b
        : null
    const oTarget =
      o2Dir >= 0 && !isPortClosed(b, o2Dir) && inBounds(ox, oy)
        ? resolveThroughBridge(game, ox, oy, o2Dir).b
        : null
    const canOutGas = (tgt: Building | null, outD: number) => {
      if (!tgt || isPortClosed(tgt, (outD + 2) % 4)) return false
      if (
        tgt.type === 'vent' ||
        tgt.type === 'cell' ||
        isChamber(tgt) ||
        tgt.type === 'chamber_ext' ||
        tgt.type === 'turbine' ||
        tgt.type === 'compressor' ||
        tgt.type === 'gas_sep'
      )
        return true
      if (isContainer(tgt) && getPressureTier(tgt.type) === 'low') {
        if (tgt.type === 'valve' && (!tgt.open || tgt.dir !== outD)) return false
        const k = getFluidMapKind(ensureFluidsMap(tgt))
        return (!k || k === 'gas') && getGasCapSL(tgt.type) - getFluidTotal(tgt.fluids) > 0.5
      }
      return false
    }
    const hOk = canOutGas(hTarget, h2Dir)
    const oOk = canOutGas(oTarget, o2Dir)
    if (hOk && oOk) {
      const waterUse = Math.min(b.waterInL, ELECTROLYZER_WATER_LS * dt * pFactor)
      const h2Amt = waterUse * electrolysis.h2
      const o2Amt = waterUse * electrolysis.o2
      const hSent = pushFluidToTarget(game, hx, hy, h2Dir, { h2: h2Amt }, h2Amt, 45, 'low', 1.5)
      const oSent = pushFluidToTarget(game, ox, oy, o2Dir, { o2: o2Amt }, o2Amt, 45, 'low', 1.5)
      if (hSent > 0 || oSent > 0) {
        waterUsed = Math.min(waterUse, Math.max(hSent / electrolysis.h2, oSent / electrolysis.o2))
        b.waterInL = Math.max(0, b.waterInL - waterUsed)
        // If an outlet accepted only part of its share, keep its remainder
        // in the separator head and stop electrolysis until it can drain.
        const h = waterUsed * electrolysis.h2 - hSent,
          o = waterUsed * electrolysis.o2 - oSent
        if (h > 1e-6) pending.h2 = h
        if (o > 1e-6) pending.o2 = o
        working = true
        tag = pFactor < 1 ? '电力不足' : '电解中 (H₂+O₂)'
      } else {
        tag = 'H₂/O₂出口已满'
      }
    } else {
      tag = 'H₂/O₂出口未接或已满'
    }
  }
  b.pendingGas = getFluidTotal(pending) > 0 ? pending : undefined
  const flow = dt > 0 ? waterUsed / dt : 0
  motorLoad(
    game,
    x,
    y,
    b,
    dt,
    flow / ELECTROLYZER_WATER_LS,
    flow ? { h2: flow * electrolysis.h2, o2: flow * electrolysis.o2 } : {},
  )
  b.working = working
  recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag)
}
