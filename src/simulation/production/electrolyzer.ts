import { motorLoad, motorRatio } from '../electricity/energy'
import { electricalReading, externalDrive } from '../electricity/circuit'
import { splitPaths, splitStage, splitPathFor } from '@/data/electrochem'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { isTankPortFluidAllowed, filterTankPortFluidMap } from '@/buildings/ports'
import { DIRECTIONS, isDirection } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { DX, DY, ELECTROLYZER_WATER_LS } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { getFluidTotal, getPressureTier, syncLegacyFluidFields } from '../fluid/properties'
import { pushFluidToTarget } from '../fluid/transfer'
import { recordBuildingWork } from '../telemetry'
import { inBounds } from '@/world/grid'
import { fillSplitFeed } from './splitFeed'

type Splitter = Building<'electrolyzer'>

function pullFeed(game: GameState, x: number, y: number, b: Splitter, dt: number) {
  for (const d of DIRECTIONS) {
    if (isPortClosed(b, d) || d === b.h2OutDir || d === b.o2OutDir) continue
    const src = resolveFluidSourceAcrossBridge(game, x, y, d)
    if (!src || !isContainer(src.b) || getPressureTier(src.b.type) !== 'low') continue
    const nb = src.b
    for (const { feed } of splitPaths) {
      const n = nb.fluids[feed] ?? 0
      if (!b.legacy || (isTankBuilding(nb) && (!nb.legacy || !src.portObj.legacy))) {
        const sample = filterTankPortFluidMap(game, src.x, src.y, nb, src.portObj, (d + 2) % 4, nb.fluids)
        if (!sample[feed] || getFluidTotal(sample) !== n) continue
      }
      if (n <= 0.001 || !isTankPortFluidAllowed(game, src.x, src.y, nb, src.portObj, (d + 2) % 4, feed))
        continue
      const take = fillSplitFeed(b, feed, Math.min(n, 2 * dt))
      if (!take) continue
      nb.fluids[feed] = n - take
      syncLegacyFluidFields(nb)
      const color = FLUIDS[feed]?.color ?? '#38bdf8'
      for (const bridge of src.bridges) {
        if (d % 2 === 0) {
          bridge.nsPulse = 0.25
          bridge.nsColor = color
        } else {
          bridge.ewPulse = 0.25
          bridge.ewColor = color
        }
      }
    }
  }
}

function outlet(game: GameState, x: number, y: number, b: Splitter, dir: number, key: string) {
  if (!isDirection(dir) || isPortClosed(b, dir)) return null
  const tx = x + DX[dir],
    ty = y + DY[dir]
  if (!inBounds(tx, ty)) return null
  const send = (n: number, mode: 'preview' | 'deliver' = 'deliver') =>
    pushFluidToTarget(game, tx, ty, dir, { [key]: n }, n, 45, 'low', 1.5, mode)
  return send(1, 'preview') > 0 ? send : null
}

export function stepElectrolyzer(game: GameState, x: number, y: number, b: Splitter, dt: number) {
  const power = motorRatio(game, b)
  const voltage = b.biasV ?? splitStage.volts
  let tag = !b.powered ? '未供电' : power <= 0 ? '电网停电' : '等待进液'
  if (dt > 0) pullFeed(game, x, y, b, dt)
  const path = splitPathFor(b)
  const pending = b.pendingGas ?? {}
  const products: Amounts = {}
  let used = 0
  if (path && dt > 0) {
    const drive = externalDrive(path.pair, voltage, splitStage.headroom)
    const ports = [path.cathode, path.anode].map((p, i) => ({
      ...p,
      push: outlet(game, x, y, b, i ? b.o2OutDir : b.h2OutDir, p.key),
    }))
    for (const { key, push } of ports) {
      const n = pending[key] ?? 0
      if (n && push) {
        const left = n - push(n)
        if (left < 1e-8) delete pending[key]
        else pending[key] = left
      }
    }
    const closed = ports.find((p) => !p.push)
    if (getFluidTotal(pending) > 0) {
      const waiting = ports.find((p) => pending[p.key])
      tag = (waiting ? FLUIDS[waiting.key]?.name : '气体') + '缓冲堵塞'
    } else if (power > 0 && b.waterInL > 1e-8) {
      if (!drive) tag = '电解电压不足'
      else if (closed) tag = (FLUIDS[closed.key]?.name ?? closed.key) + '出口未接或已满'
      else {
        // One bounded separator stroke. If a destination can only accept a
        // fraction, hold the coproduct until the next successful drain.
        const proposed = Math.min(b.waterInL, ELECTROLYZER_WATER_LS * Math.min(dt, 1) * power * drive)
        const sent = ports.map((p) => ({ ...p, sent: p.push?.(proposed * p.amount) ?? 0 }))
        used = Math.min(proposed, Math.max(...sent.map((p) => p.sent / p.amount)))
        if (used > 0) {
          b.waterInL = Math.max(0, b.waterInL - used)
          for (const { key, amount, sent: n } of sent) {
            const left = amount * used - n
            if (left > 1e-8) pending[key] = left
            products[key] = (amount * used) / dt
          }
          tag = power < 1 ? '电力不足' : '电解中 (' + ports.map((p) => FLUIDS[p.key]?.formula).join('+') + ')'
        } else tag = '气体出口已满'
      }
    }
  }
  b.pendingGas = getFluidTotal(pending) > 0 ? pending : undefined
  motorLoad(game, x, y, b, dt, dt > 0 ? used / (dt * ELECTROLYZER_WATER_LS) : 0, products)
  if (path && b.energy) b.energy.electrical = electricalReading(path.pair, voltage, b.energy.drawKW, true)
  b.working = used > 0
  recordBuildingWork(b, dt * power, b.working, tag)
}
