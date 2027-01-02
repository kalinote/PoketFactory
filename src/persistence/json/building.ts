import { generators } from '@/data/components'
import { isActuator, validControl } from '@/simulation/fluid/control'
import { createLegacyBuilding } from '@/buildings/factory'
import { chargeStage, splitStage } from '@/data/electrochem'
import { hasRotor, restoreBurn, restoreSplitFeed } from '../process'
import { hasIntake, isBelt, isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { setPortFilterList } from '@/buildings/ports'
import { DIRECTIONS, isDirection } from '@/core/directions'
import type { Building, Chamber, ChamberTile, Tank } from '@/core/types/building'
import type { Item } from '@/core/types/material'
import {
  AMBIENT_TEMP,
  FUEL_BUF_CAP,
  INTAKE_BASE_RPM,
  INTAKE_MAX_RPM,
  INTAKE_MIN_RPM,
  PACKER_MAX_ITEMS,
} from '@/data/balance'
import { MERGER_MODES } from '@/data/buildings'
import { fuelFor } from '@/simulation/chemistry/combustion'
import { FLUIDS } from '@/data/fluids'
import { ITEMS, type ItemId } from '@/data/items'
import { CHEMICAL_REACTIONS } from '@/data/reactions'
import { syncLegacyFluidFields } from '@/simulation/fluid/properties'
import type { ParsedBuilding, ParsedChamber, ParsedSolid } from './schema'

const bit = (dir: number) => (isDirection(dir) ? 1 << dir : 0)
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const progress = (n?: number) => clamp(n ?? 0, 0, 1 - Number.EPSILON)
const rawItem = (type: ItemId): Item => ({ type, temp: AMBIENT_TEMP })
const item = (s: ParsedSolid): Item => ({
  type: s.t,
  temp: s.c ?? AMBIENT_TEMP,
  mat: s.mt ?? null,
  meltProg: s.mp ?? 0,
})

function restoreFilters(b: Building, pf: ParsedChamber['pf']) {
  if (!pf) return
  b.portFilters = {}
  for (const d of DIRECTIONS) {
    const list = pf[d]
    if (list)
      setPortFilterList(b, d, b.type === 'gas_sep' ? list.filter((k) => FLUIDS[k]?.kind === 'gas') : list)
  }
}

function restoreChamberPorts(b: ChamberTile, s: NonNullable<ParsedBuilding['ce']>) {
  b.solidOutDir = s.so ?? b.solidOutDir
  b.gasOutDir = s.go ?? b.gasOutDir
  b.fuelInDir = s.fi ?? b.fuelInDir
  b.solidOutMask = s.som ?? bit(b.solidOutDir)
  b.gasOutMask = s.gom ?? bit(b.gasOutDir)
  b.fuelInMask = s.fim ?? bit(b.fuelInDir)
  b.closedMask = s.cm ?? 0
  if (s.pf) {
    restoreFilters(b, s.pf)
  } else {
    // Pre-multiport saves stored exactly one filter per output direction.
    if (s.sf && ITEMS[s.sf] && isDirection(b.solidOutDir)) setPortFilterList(b, b.solidOutDir, [s.sf])
    if (s.gf && FLUIDS[s.gf] && isDirection(b.gasOutDir)) setPortFilterList(b, b.gasOutDir, [s.gf])
  }
}

function restoreReactor(b: Chamber | Tank, s: Pick<ParsedChamber, 'sl' | 'oQ' | 'ar' | 'pr'>) {
  b.solids = (s.sl ?? []).map(item)
  b.outputQueue = (s.oQ ?? []).map(item)
  if (s.ar && CHEMICAL_REACTIONS[s.ar]) {
    b.activeRuleId = s.ar
    b.lastRuleId = s.ar
    b.progress = progress(s.pr)
  }
}

export function restoreBuilding(record: ParsedBuilding): Building {
  const r = record
  const b = createLegacyBuilding(r.t, r.d ?? 0, r.r)
  if (isBelt(b) || b.type === 'splitter') {
    if (r.bi)
      b.item = { ...item(r.bi), progress: r.bi.p ?? 0.5, fromDir: r.bi.from ?? (b.dir + 2) % 4, moved: false }
  } else if (isChamber(b) && r.sm) {
    const s = r.sm
    restoreChamberPorts(b, s)
    restoreReactor(b, s)
    b.fuelBuf = (s.fb ?? [])
      .filter((k) => fuelFor(k))
      .slice(0, FUEL_BUF_CAP)
      .map(rawItem)
    restoreBurn(b, s.fuel, s.remaining ?? 0)
    b.backPressBar = s.bp ?? b.backPressBar
    b.targetTempC = s.tt ?? b.targetTempC
    b.burnEnabled = s.be !== 0
    b.chamberTemp = s.ct ?? b.chamberTemp
    b.gasifyCoalRem = clamp(s.gc ?? 0, 0, 1)
    b.waterInL = s.wIn ?? 0
    b.ch3ohInL = s.mIn ?? 0
    b.liquidFeed = s.lf
    b.surfaceStock = s.ss
    b.gasesIn = s.gIn ?? {}
    b.gasOutBuf = s.goB ?? {}
    b.liqOutBuf = s.loB ?? {}
  } else if (isContainer(b) && r.fl) {
    const s = r.fl
    b.closedMask = s.cm ?? 0
    if (b.type === 'valve') {
      b.open = s.o !== 0
      b.flowRate = clamp(s.fr ?? 1, 0, 1)
    }
    if (isTankBuilding(b)) {
      b.ventOpen = s.vo === 1
      b.topPortMask = s.tm ?? 0
      restoreFilters(b, s.pf)
      restoreReactor(b, s)
    }
    // The earliest v1 JSON held a single fluid ID and volume.
    b.frozen = s.fz
    if (!isTankBuilding(b)) b.held = s.held
    b.fluids = s.fm ?? (s.f ? { [s.f]: s.v ?? 0 } : {})
    b.temp = s.c ?? AMBIENT_TEMP
    syncLegacyFluidFields(b)
  } else if (b.type === 'merger') {
    if (r.m && MERGER_MODES.some((m) => m.id === r.m)) b.mode = r.m
    for (const slot of r.mi ?? []) b.inSlots[slot.s] = { ...item(slot), moved: false }
    b.syncQueue = (r.mq ?? []).map(item)
  } else if (b.type === 'storage' && r.st) {
    b.outPaused = !!r.st.p
    b.outMask = r.st.om ?? b.outMask
    b.closedMask = r.st.cm ?? 0
    restoreFilters(b, r.st.pf)
    b.items = (r.st.it ?? []).map((s) =>
      typeof s === 'string' ? rawItem(s) : item('t' in s ? s : { ...s, t: s.type }),
    )
  } else if (b.type === 'chamber_ext' && r.ce) {
    b.modRole = r.ce.mr ?? b.modRole
    restoreChamberPorts(b, r.ce)
  } else if (b.type === 'tank_ext' && r.te) {
    b.modRole = r.te.mr ?? b.modRole
    b.topPortMask = r.te.tm ?? 0
    b.closedMask = r.te.cm ?? 0
    restoreFilters(b, r.te.pf)
  } else if (b.type === 'intake' && r.ik) {
    b.blowMode = r.ik.bm ?? 'auto'
    const rpm = r.ik.rpm ?? (r.ik.sp ?? 1) * INTAKE_BASE_RPM
    b.targetRpm = clamp(Math.round(rpm), INTAKE_MIN_RPM, INTAKE_MAX_RPM)
    b.speedMult = b.targetRpm / INTAKE_BASE_RPM
    if (r.ik.actual !== undefined) b.actualRpm = clamp(r.ik.actual, 0, INTAKE_MAX_RPM)
  } else if (b.type === 'heat_pipe' && r.hp) {
    b.closedMask = r.hp.cm ?? 0
    b.temp = r.hp.c ?? AMBIENT_TEMP
  } else if (b.type === 'heat_exchanger' && r.hx) {
    b.closedMask = r.hx.cm ?? 0
    b.fluidClosedMask = r.hx.fcm ?? 0
    b.temp = r.hx.c ?? AMBIENT_TEMP
    b.fluids = r.hx.fm ?? {}
    syncLegacyFluidFields(b)
  } else if (b.type === 'gas_sep' && r.gs) {
    const s = r.gs
    if (s.tg && FLUIDS[s.tg]?.kind === 'gas') b.targetGas = s.tg
    b.pureOutDir = s.po ?? b.pureOutDir
    b.wasteOutDir = s.wo ?? b.wasteOutDir
    b.closedMask = s.cm ?? 0
    b.outMask = s.om ?? bit(b.pureOutDir) | bit(b.wasteOutDir)
    b.portFilters = {}
    if (s.pf) restoreFilters(b, s.pf)
    else if (isDirection(b.pureOutDir)) setPortFilterList(b, b.pureOutDir, [b.targetGas])
  } else if (b.type === 'electrolyzer' && r.el) {
    b.waterInL = clamp(r.el.water ?? 0, 0, 3)
    b.biasV = r.el.volts === undefined ? undefined : clamp(r.el.volts, 0, splitStage.volts)
    restoreSplitFeed(
      b,
      r.el.feed,
      r.el.pending ?? { h2: clamp(r.el.h ?? 0, 0, 4100), o2: clamp(r.el.o ?? 0, 0, 2050) },
    )
    b.h2OutDir = r.el.ho ?? b.h2OutDir
    b.o2OutDir = r.el.oo ?? b.o2OutDir
    b.closedMask = r.el.cm ?? 0
  } else if (b.type === 'caster' && r.ca) {
    b.mold = r.ca.md ?? b.mold
    b.inFluids = r.ca.inf ?? {}
    b.inTemp = r.ca.it ?? b.inTemp
    b.temp = r.ca.t ?? b.temp
    const { casting, finished } = r.ca
    if (casting) {
      if (!casting.mat?.comp || finished) throw new Error('铸造状态无效')
      b.activeMat = casting.mat
      b.crafting = true
      b.castTemp = casting.temp
      b.solidFraction = casting.solid ?? 0
      b.progress = casting.progress
    }
    if (finished) {
      b.outputItem = finished.t
      b.outputTemp = finished.c ?? b.temp
      b.outputMat = finished.mt ?? null
    }
  } else if (b.type === 'cell' && r.cl) {
    const s = r.cl
    b.anode = (s.an ?? []).slice(0, 12).map(rawItem)
    b.cathode = (s.ca ?? []).slice(0, 12).map(rawItem)
    b.electrolyte = s.el ?? {}
    b.gasIn = s.gi ?? {}
    b.gasOutBuf = s.go ?? {}
    b.liqOutBuf = s.lo ?? {}
    b.temp = s.t ?? b.temp
    b.closedMask = s.cm ?? 0
    b.splitProducts = !!s.split
    b.cellMode = s.md ?? b.cellMode
    b.pbRxnProg = progress(s.pr)
    b.pbChargeProg = progress(s.pc)
    b.circuit = s.circuit
    b.biasV = s.volts === undefined ? undefined : clamp(s.volts, 0, chargeStage.volts)
    b.electrodeWear = s.wear
    b.ironConsFrac = progress(s.ic)
  } else if (b.type === 'bottler' && r.bt) {
    b.mode = r.bt.md === 'empty' ? 'empty' : 'fill'
    b.fluids = r.bt.fm ?? {}
    b.temp = r.bt.c ?? b.temp
    b.outQueue = (r.bt.oq ?? []).map(item)
    syncLegacyFluidFields(b)
  } else if (b.type === 'packer' && r.pk) {
    const s = r.pk
    b.mode = s.md === 'unpack' ? 'unpack' : 'pack'
    b.packPolicy = s.pl === 'timer' ? 'timer' : 'count'
    b.packIntervalSec = clamp(s.iv ?? b.packIntervalSec, 0.5, 30)
    b.packTargetCount = clamp(Math.round(s.tc ?? b.packTargetCount), 1, PACKER_MAX_ITEMS)
    b.packTimer = Math.max(0, s.tm ?? 0)
    b.buf = (s.bf ?? []).map(item)
    b.outQueue = (s.oq ?? []).map(item)
  }
  if (hasIntake(b) && r.stage) {
    b.inFluids = r.stage.f
    b.inTemp = r.stage.t
    b.inPress = r.stage.p
    if (hasRotor(b)) {
      b.smoothKW = r.stage.rotor
      const part = generators[b.type]
      if (part.spinRate && b.smoothKW) {
        const power = Math.min(part.ratedKW * 1.25, b.smoothKW * part.efficiency)
        b.genKW = b.type === 'hydro_turbine' ? power : Math.round(power)
      }
    }
  }
  if (r.relic) b.relic = r.relic
  if (r.sensorTag) b.sensorTag = r.sensorTag
  if (r.manualStop) {
    if (!isActuator(b) || b.type === 'valve' || r.ctrl) throw Error('手动停机状态无效')
    b.manualStop = true
  }
  if (isActuator(b) && r.ctrl) {
    if (!validControl(r.ctrl)) throw new Error('自动控制阈值无效')
    b.control = r.ctrl
  }
  if (b.type === 'heat_exchanger' && r.isolated && !b.volL) b.isolated = true
  if (b.type === 'regulator' && r.throttle) b.throttle = true
  if (r.missing?.length) b.missing = r.missing
  return b
}
