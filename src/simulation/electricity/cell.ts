import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { reverseCell } from './electrolysis'
import { releaseFeedGas } from '../fluid/feedSolutions'
import { fillCellFeed } from '../fluid/feed'
import { addStock } from '../chemistry/inventory'
import { isTankPortFluidAllowed, filterTankPortFluidMap, describeBlend } from '@/buildings/ports'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY } from '@/data/balance'
import { cellLimits, media, fuelGases, liquidOutlet } from '@/data/electrochem'
import { emitGas } from '../environment/media'
import { reactCell } from './electrochem'
import { settleEnergy } from './energy'
import {
  ensureFluidsMap,
  getFluidMapKind,
  getPressureTier,
  getFluidTotal,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, inBounds } from '@/world/grid'

export function stepCell(game: GameState, x: number, y: number, b: Building<'cell'>, dt: number) {
  const wasBattery = !!b.storageActive
  const electrolysis = b.cellMode === 'electrolysis'
  const previousRequest = b.energy?.requestKW ?? 0
  const prevKW = b.genKW
  const prevChKW = b.chargeKW
  if (!Array.isArray(b.anode)) b.anode = []
  if (!Array.isArray(b.cathode)) b.cathode = []
  if (!b.electrolyte) b.electrolyte = {}
  if (!b.gasIn) b.gasIn = {}
  if (!b.gasOutBuf) b.gasOutBuf = {}
  if (!b.liqOutBuf) b.liqOutBuf = {}

  for (const d of DIRECTIONS) {
    if (d === b.dir || d === liquidOutlet(b) || isPortClosed(b, d)) continue
    const res = resolveFluidSourceAcrossBridge(game, x, y, d)
    if (!res) continue
    const src = res.b
    if (!src || !isContainer(src)) continue
    const sTot = syncLegacyFluidFields(src)
    if (sTot <= 0.01) continue
    const fMap = ensureFluidsMap(src)
    const srcOutDir = (d + 2) % 4
    if (isPortClosed(res.portObj ?? src, srcOutDir)) continue
    if (!b.legacy || (isTankBuilding(src) && (!src.legacy || !res.portObj.legacy))) {
      const sample = filterTankPortFluidMap(game, res.x, res.y, src, res.portObj, srcOutDir, fMap)
      const kind = getFluidMapKind(sample)
      if (!kind) continue
      const flow = src.type === 'valve' ? (src.flowRate ?? 1) : 1
      const n =
        getPressureTier(src.type) === 'low'
          ? fillCellFeed(b, kind, sample, (kind === 'gas' ? 650 : 4) * dt * flow)
          : 0
      if (n > 0) {
        addStock(fMap, sample, -n / getFluidTotal(sample))
        syncLegacyFluidFields(src)
      } else if (kind === 'gas' || getFluidTotal(b.electrolyte) < cellLimits.liquid - 1e-6)
        b.flowWarning = describeBlend(sample) + '。槽内余量不足或进料不兼容，检查压力与杂质'
      continue
    }
    let elRoom = Math.max(0, cellLimits.liquid - getFluidTotal(b.electrolyte))
    if (elRoom > 0.02) {
      for (const lk of media) {
        if (
          (fMap[lk] || 0) > 0.01 &&
          isTankPortFluidAllowed(game, res.x, res.y, src, res.portObj, srcOutDir, lk)
        ) {
          const take = Math.min(fMap[lk] ?? 0, elRoom, 4.0 * dt)
          if (take > 1e-4) {
            fMap[lk] = (fMap[lk] ?? 0) - take
            if ((fMap[lk] ?? 0) < 1e-8) delete fMap[lk]
            elRoom -= take
            b.electrolyte[lk] = (b.electrolyte[lk] || 0) + take
            syncLegacyFluidFields(src)
          }
        }
      }
    }
    for (const gk of fuelGases) {
      if (
        (fMap[gk] || 0) > 0.1 &&
        isTankPortFluidAllowed(game, res.x, res.y, src, res.portObj, srcOutDir, gk)
      ) {
        const gRoom = Math.max(0, cellLimits.gas - (b.gasIn[gk] || 0))
        const take = Math.min(fMap[gk] ?? 0, gRoom, 650 * dt)
        if (take > 1e-3) {
          fMap[gk] = (fMap[gk] ?? 0) - take
          if ((fMap[gk] ?? 0) < 1e-8) delete fMap[gk]
          b.gasIn[gk] = (b.gasIn[gk] || 0) + take
          syncLegacyFluidFields(src)
        }
      }
    }
  }

  const ox = x + DX[b.dir],
    oy = y + DY[b.dir]
  const gOutTot = getFluidTotal(b.gasOutBuf)
  if (!electrolysis && gOutTot > 1e-5 && !isPortClosed(b, b.dir)) {
    const dst = inBounds(ox, oy) ? getBuildingAt(game, ox, oy) : null
    const want = Math.min(gOutTot, 600 * dt)
    let sent: number
    if (!dst) {
      sent = emitGas(game, ox, oy, b.gasOutBuf, want, b.temp)
    } else {
      sent = pushFluidToTarget(game, ox, oy, b.dir, b.gasOutBuf, want, b.temp ?? AMBIENT_TEMP, 'low', 1.2)
    }
    if (sent > 0) {
      const frac = Math.min(1, sent / gOutTot)
      for (const [k, amount] of Object.entries(b.gasOutBuf)) {
        const left = amount - amount * frac
        if (left < 1e-8) delete b.gasOutBuf[k]
        else b.gasOutBuf[k] = left
      }
    }
  }
  const ld = liquidOutlet(b),
    lx = x + DX[ld],
    ly = y + DY[ld]
  const lOutTot = getFluidTotal(b.liqOutBuf)
  if (!electrolysis && lOutTot > 1e-6 && !isPortClosed(b, ld) && inBounds(lx, ly)) {
    const want = Math.min(lOutTot, 4.0 * dt)
    const sent = pushFluidToTarget(game, lx, ly, ld, b.liqOutBuf, want, b.temp ?? AMBIENT_TEMP, 'low', 0.8)
    if (sent > 0) {
      const frac = Math.min(1, sent / lOutTot)
      for (const [k, amount] of Object.entries(b.liqOutBuf)) {
        const left = amount - amount * frac
        if (left < 1e-8) delete b.liqOutBuf[k]
        else b.liqOutBuf[k] = left
      }
    }
  }

  const { system, storage, tag, ...reading } = electrolysis
    ? reverseCell(game, x, y, b, dt)
    : reactCell(game, b, dt)
  b.testKW = 0
  if (!b.legacy && b.circuit === 'rated' && reading.generationKW) {
    b.testKW = reading.generationKW
    reading.heatKW = (reading.heatKW ?? 0) + b.testKW
    reading.generationKW = 0
  }
  settleEnergy(game, x, y, b, dt, reading)
  // Settle against the front hood after product collection. A closed
  // outlet retains both residual gas and the unstripped feed.
  if (b.thermal && dt > 0) {
    const room = cellLimits.gasProduct - getFluidTotal(b.gasOutBuf)
    const q = releaseFeedGas(
      b.electrolyte,
      b.gasOutBuf,
      cellLimits.gasProduct,
      room,
      b.temp,
      dt,
      b.thermal.capacity,
    )
    b.temp += q / b.thermal.capacity
    b.thermal.phase += q / b.thermal.capacity / dt
  }
  b.activeSystemId = system?.id ?? null
  b.voltageV = reading.electrical?.terminalV ?? 0
  b.reactionLabel = system?.name
  b.reactionEquation = system?.equation
  b.storageActive = !!storage
  b.genKW = reading.generationKW ?? 0
  b.chargeKW = reading.drawKW ?? 0
  const active = b.genKW > 0 || b.chargeKW > 0 || b.testKW > 0
  recordBuildingWork(b, dt, active, b.testKW ? '测试耗散 ' + b.testKW.toFixed(1) + ' kW' : tag)
  return (
    Math.abs(prevKW - b.genKW) > 1e-6 ||
    Math.abs(prevChKW - b.chargeKW) > 1e-6 ||
    wasBattery !== b.storageActive ||
    Math.abs(previousRequest - (reading.requestKW ?? 0)) > 1e-6
  )
}
