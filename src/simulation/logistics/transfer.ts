import { cellLimits, electrodes, liquidOutlet } from '@/data/electrochem'
import {
  getChamberHost,
  getChamberStats,
  isChamberDirFuelIn,
  isChamberDirGasOut,
  isChamberDirSolidOut,
} from '@/buildings/chambers'
import { resolveThroughBridge } from '@/buildings/connections'
import { isBelt, isChamber, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { getMergerSide } from '@/buildings/routing'
import { getEffectiveStorageOutMask } from '@/buildings/storage'
import { getTankHost, getTankStats } from '@/buildings/tanks'
import type { GameState } from '@/core/types/game'
import type { Material } from '@/core/types/material'
import {
  AMBIENT_TEMP,
  BOTTLER_GAS_SL,
  BOTTLER_LIQ_L,
  FUEL_BUF_CAP,
  PACKER_DEFAULT_COUNT,
  PACKER_MAX_ITEMS,
  STORAGE_CAP,
} from '@/data/balance'
import { fireboxes } from '@/data/components'
import { fuelFor } from '@/simulation/chemistry/combustion'
import { FLUIDS } from '@/data/fluids'
import { ITEMS, type ItemId } from '@/data/items'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { deliverItem } from '@/progression/delivery'
import { crossesPanel } from '@/world/space/geometry'
import { cloneSolidMat, evalSolidEntity } from '@/simulation/chemistry/materials'
import {
  ensureFluidsMap,
  getFluidMapKind,
  getFluidTotal,
  getLiquidTotal,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { getBuildingAt, inBounds, isHub } from '@/world/grid'

export function tryInsertItem(
  game: GameState,
  nx: number,
  ny: number,
  itemType: ItemId,
  moveDir: number,
  temp = AMBIENT_TEMP,
  mat: Material | null = null,
  meltProg = 0,
): boolean {
  if (!inBounds(nx, ny) || crossesPanel(game.world, nx, ny, moveDir)) return false
  if (isHub(game, nx, ny)) {
    deliverItem(game, itemType, nx, ny, mat)
    return true
  }
  const target = getBuildingAt(game, nx, ny)
  if (!target) return false
  if (target.type === 'bridge') {
    const dest = resolveThroughBridge(game, nx, ny, moveDir)
    if (!dest.bridges.length) return false
    const ok = tryInsertItem(game, dest.x, dest.y, itemType, moveDir, temp, mat, meltProg)
    if (ok) {
      const col = (ITEMS[itemType] && ITEMS[itemType].color) || '#60a5fa'
      for (const br of dest.bridges) {
        if (moveDir % 2 === 0) {
          br.nsPulse = 0.25
          br.nsColor = col
        } else {
          br.ewPulse = 0.25
          br.ewColor = col
        }
      }
    }
    return ok
  }
  const fromDir = (moveDir + 2) % 4

  if (isBelt(target)) {
    if (target.item !== null) return false
    target.item = { type: itemType, temp, mat, meltProg: meltProg || 0, progress: 0, fromDir, moved: true }
    return true
  }
  if (target.type === 'splitter') {
    if (fromDir === target.dir) return false // don't push into front output
    if (target.item !== null) return false
    target.item = { type: itemType, temp, mat, meltProg: meltProg || 0, progress: 0, fromDir, moved: true }
    return true
  }
  if (target.type === 'merger') {
    if (fromDir === target.dir) return false // front is output
    const side = getMergerSide(target.dir, fromDir)
    if (!side || target.inSlots[side] !== null) return false
    target.inSlots[side] = { type: itemType, temp, mat, meltProg: meltProg || 0, moved: true }
    return true
  }
  if (target.type === 'packer') {
    if (fromDir === target.dir) return false // front is output
    if (!Array.isArray(target.buf)) target.buf = []
    if (!Array.isArray(target.outQueue)) target.outQueue = []
    if (target.mode === 'unpack') {
      if (itemType !== 'package' || !mat || mat.kind !== 'package' || !Array.isArray(mat.items)) return false
      if (target.outQueue.length > 0) return false
      for (const it of mat.items) {
        target.outQueue.push({
          type: it.type,
          temp: typeof it.temp === 'number' ? it.temp : temp,
          mat: cloneSolidMat(it.mat),
          meltProg: 0,
        })
      }
      return true
    } else {
      // Pack mode: disallow nesting package inside package
      if (itemType === 'package') return false
      const maxCap =
        target.packPolicy === 'count'
          ? Math.max(
              1,
              Math.min(PACKER_MAX_ITEMS, Math.round(target.packTargetCount || PACKER_DEFAULT_COUNT)),
            )
          : PACKER_MAX_ITEMS
      if (target.buf.length >= maxCap || target.outQueue.length >= 2) return false
      target.buf.push({ type: itemType, temp, mat: cloneSolidMat(mat), meltProg: meltProg || 0 })
      return true
    }
  }
  if (target.type === 'bottler') {
    if (isPortClosed(target, fromDir) || target.mode !== 'empty') return false // fill mode takes fluids from pipes, not solid items
    if (fromDir === target.dir) return false // front is fluid output
    if (itemType !== 'canister' || !mat || mat.kind !== 'canister' || !mat.fluids) return false
    const inFluids = mat.fluids
    const inTot = getFluidTotal(inFluids)
    if (inTot <= 1e-4) return false
    const inKind = mat.fluidKind || getFluidMapKind(inFluids) || 'liquid'
    if (Object.entries(inFluids).some(([k, v]) => v < 0 || FLUIDS[k]?.kind !== inKind)) return false
    const curMap = ensureFluidsMap(target)
    const curTot = getFluidTotal(curMap)
    const curKind = curTot > 1e-4 ? getFluidMapKind(curMap) : null
    if (curKind && curKind !== inKind) return false
    const maxBuf = inKind === 'gas' ? BOTTLER_GAS_SL * 2.5 : BOTTLER_LIQ_L * 2.0
    if (curTot + inTot > maxBuf + 1e-3) return false
    if (!target.legacy)
      target.sealBar = ((target.sealBar ?? 0) * curTot + (mat.sealBar ?? 0) * inTot) / (curTot + inTot)
    const inT = typeof mat.temp === 'number' ? mat.temp : temp
    const curT = typeof target.temp === 'number' ? target.temp : AMBIENT_TEMP
    target.temp = curTot + inTot > 1e-4 ? (curT * curTot + inT * inTot) / (curTot + inTot) : inT
    for (const [fk, fv] of Object.entries(inFluids)) {
      if (fv > 0 && FLUIDS[fk]) curMap[fk] = (curMap[fk] || 0) + fv
    }
    target.fluids = curMap
    syncLegacyFluidFields(target)
    return true
  }
  if (target.type === 'cell') {
    if (isPortClosed(target, fromDir) || fromDir === target.dir || fromDir === liquidOutlet(target))
      return false
    const role = electrodes[itemType]
    if (!role) return false
    const slot =
      role === 'either'
        ? target.anode.length < target.cathode.length
          ? target.anode
          : target.cathode
        : target[role]
    if (slot.length >= cellLimits.plates) return false
    slot.push({ type: itemType, temp })
    return true
  }
  if (target.type === 'storage') {
    if (isPortClosed(target, fromDir)) return false
    const effOut = getEffectiveStorageOutMask(game, nx, ny, target)
    if (effOut & (1 << fromDir)) return false // configured as output
    if (target.items.length >= STORAGE_CAP) return false
    target.items.push({ type: itemType, temp, mat })
    return true
  }
  if (isTankBuilding(target) || target.type === 'tank_ext') {
    if (isPortClosed(target, fromDir)) return false
    if (!ITEMS[itemType]) return false
    const tHost = isTankBuilding(target) ? { x: nx, y: ny, b: target } : getTankHost(game, nx, ny)
    if (!tHost) return false
    const hb = tHost.b
    if (!Array.isArray(hb.solids)) hb.solids = []
    const tSt = getTankStats(game, tHost.x, tHost.y)
    if (hb.solids.length >= tSt.solidCap) return false
    const sTemp = typeof temp === 'number' ? temp : AMBIENT_TEMP
    hb.solids.push({ type: itemType, temp: sTemp, mat: mat || null })
    const def = ITEMS[itemType]
    const sCap = (def.massG || 500) * (def.cp || 0.5) * 0.25
    const tCap = 300 + getLiquidTotal(hb.fluids) * 400 + hb.solids.length * 120
    hb.temp = ((hb.temp ?? AMBIENT_TEMP) * tCap + sTemp * sCap) / (tCap + sCap)
    return true
  }
  if (isChamber(target)) {
    if (isPortClosed(target, fromDir)) return false
    if (isChamberDirSolidOut(target, fromDir) || isChamberDirGasOut(target, fromDir)) return false
    // Dedicated firebox fuel injection port: accepts only compatible fuels, never enters reaction solids!
    if (target.type === 'furnace' && isChamberDirFuelIn(target, fromDir)) {
      if (!fuelFor(itemType)) return false
      if (!Array.isArray(target.fuelBuf)) target.fuelBuf = []
      if (target.fuelBuf.length >= FUEL_BUF_CAP) return false
      target.fuelBuf.push({ type: itemType, temp: typeof temp === 'number' ? temp : AMBIENT_TEMP })
      return true
    }
    if (!ITEMS[itemType]) return false
    if (!Array.isArray(target.solids)) target.solids = []
    const st = getChamberStats(game, nx, ny)
    if (target.solids.length >= st.solidCap) return false
    target.solids.push({
      type: itemType,
      temp: typeof temp === 'number' ? temp : AMBIENT_TEMP,
      mat: mat || null,
    })
    return true
  }
  if (target.type === 'chamber_ext') {
    if (isPortClosed(target, fromDir)) return false
    if (isChamberDirSolidOut(target, fromDir) || isChamberDirGasOut(target, fromDir)) return false
    const host = getChamberHost(game, nx, ny)
    if (!host) return false
    if (host.b.type === 'furnace' && isChamberDirFuelIn(target, fromDir)) {
      if (!fuelFor(itemType)) return false
      if (!Array.isArray(host.b.fuelBuf)) host.b.fuelBuf = []
      if (host.b.fuelBuf.length >= FUEL_BUF_CAP) return false
      host.b.fuelBuf.push({ type: itemType, temp: typeof temp === 'number' ? temp : AMBIENT_TEMP })
      return true
    }
    if (!ITEMS[itemType]) return false
    if (!Array.isArray(host.b.solids)) host.b.solids = []
    const st = getChamberStats(game, host.x, host.y)
    if (host.b.solids.length >= st.solidCap) return false
    host.b.solids.push({
      type: itemType,
      temp: typeof temp === 'number' ? temp : AMBIENT_TEMP,
      mat: mat || null,
    })
    return true
  }
  if (target.type === 'coal_gen') {
    if (!fuelFor(itemType)) return false
    if (target.fuelQueue.length >= fireboxes.coal_gen.queue) return false
    target.fuelQueue.push(itemType)
    return true
  }
  if (target.type === 'assembler') {
    if (fromDir === target.dir) return false
    const rec = ASSEMBLER_RECIPES[target.recipe] ?? ASSEMBLER_RECIPES.circuit
    const needed = rec.inputs[itemType] || 0
    if (needed === 0) return false
    const cur = target.buffer[itemType] || 0
    if (cur >= needed + 1) return false
    if (!target.legacy) {
      const spec = rec.stock?.[itemType]
      if (spec) {
        const solid = evalSolidEntity({ type: itemType, mat })
        if (
          solid.form !== spec.form ||
          solid.strength < spec.minStrength ||
          (spec.primary && solid.primarySub !== spec.primary) ||
          (spec.metal && !solid.tags.includes('metallic'))
        ) {
          target.flowWarning =
            '来料不符，需' + (spec.metal ? '金属齿轮' : '铁锭') + '，强度 ≥ ' + spec.minStrength
          return false
        }
      }
      const materials = (target.bufferMats ??= {})
      const batch = (materials[itemType] ??= [])
      while (batch.length < cur) batch.push(null)
      batch.push(cloneSolidMat(mat))
    }
    target.buffer[itemType] = cur + 1
    if (!target.bufferTemps) target.bufferTemps = {}
    if (!Array.isArray(target.bufferTemps[itemType])) target.bufferTemps[itemType] = []
    target.bufferTemps[itemType].push(typeof temp === 'number' ? temp : AMBIENT_TEMP)
    return true
  }
  return false
}
