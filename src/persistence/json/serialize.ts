import { controlPoint, isFlow, measure } from '@/simulation/fluid/probes'
import type { Building, Chamber, ChamberTile, Tank, SignalControl } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts, Item } from '@/core/types/material'
import { getChamberFuelInMask, getChamberGasOutMask, getChamberSolidOutMask } from '@/buildings/chambers'
import { hasRotor } from '../process'
import { hasIntake, isBelt, isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { storageItemKey, storageItemTemp } from '@/buildings/items'
import { countBuildingPortFilters, getGasSepOutMask } from '@/buildings/ports'
import { AMBIENT_TEMP, INTAKE_BASE_RPM, ROWS } from '@/data/balance'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { isActuator } from '@/simulation/fluid/control'
import { saveModules } from '../modules'
import { ground } from '@/world/space/geometry'
import { saveSpace } from '../space'
import { saveAir } from '../air'
import { SAVE_VERSION } from '../version'
import type { SavedBuilding, SaveData } from './schema'

const flag = (on: boolean) => (on ? 1 : 0)
const nonzero = (n: number | undefined, threshold = 0.0001, digits = 4) =>
  n !== undefined && n > threshold ? Number(n.toFixed(digits)) : undefined
const fluids = (map: Amounts, threshold = 0) => (getFluidTotal(map) > threshold ? map : undefined)

function solid(item: Item) {
  return { t: storageItemKey(item), c: storageItemTemp(item), mt: item.mat ?? undefined }
}

function queue(items: Item[]) {
  return items.length ? items.map(solid) : undefined
}

function chamberPorts(b: ChamberTile) {
  return {
    so: b.solidOutDir,
    go: b.gasOutDir,
    fi: b.fuelInDir,
    som: getChamberSolidOutMask(b),
    gom: getChamberGasOutMask(b),
    fim: getChamberFuelInMask(b),
    sf: b.solidFilter === 'auto' ? undefined : b.solidFilter,
    gf: b.gasFilter === 'auto' ? undefined : b.gasFilter,
  }
}

function reactor(b: Chamber | Tank) {
  return {
    ar: b.activeRuleId ?? undefined,
    pr: b.activeRuleId ? b.progress : undefined,
    sl: queue(b.solids),
    oQ: queue(b.outputQueue),
  }
}

function serializeBuilding(b: Building, x: number, y: number, spatial = false): SavedBuilding {
  const record: SavedBuilding = { x, y, t: b.type, d: b.dir }
  if (b.missing?.length) record.missing = b.missing
  if (b.relic) record.relic = b.relic
  if (b.sensorTag) record.sensorTag = b.sensorTag
  if (isActuator(b) && b.manualStop && !b.control) record.manualStop = true
  if (hasIntake(b) && ((b.inFluids && getFluidTotal(b.inFluids)) || (hasRotor(b) && b.smoothKW)))
    record.stage = { f: b.inFluids, t: b.inTemp, p: b.inPress, rotor: hasRotor(b) ? b.smoothKW : undefined }
  const cm = b.closedMask ?? 0
  const pf = countBuildingPortFilters(b) > 0 ? b.portFilters : undefined

  if (isBelt(b) || b.type === 'splitter') {
    if (b.item)
      record.bi = {
        ...solid(b.item),
        ...(spatial && isBelt(b) ? { p: b.item.progress, from: b.item.fromDir } : {}),
        mp: spatial ? b.item.meltProg : nonzero(b.item.meltProg, 0.005, 3),
      }
  } else if (isChamber(b)) {
    record.sm = {
      ...chamberPorts(b),
      ...reactor(b),
      cm,
      pf,
      fb: b.fuelBuf.length ? b.fuelBuf.map((s) => s.type) : undefined,
      fuel: b.activeFuelId ?? undefined,
      remaining: b.burnTimer || undefined,
      bp: b.backPressBar,
      tt: b.targetTempC,
      be: flag(b.burnEnabled),
      ct: b.chamberTemp,
      gc: spatial ? b.gasifyCoalRem : nonzero(b.gasifyCoalRem, 0.0000005, 6),
      lf: b.liquidFeed,
      ss: b.surfaceStock,
      wIn: b.waterInL || undefined,
      mIn: b.ch3ohInL || undefined,
      gIn: fluids(b.gasesIn, 0),
      goB: fluids(b.gasOutBuf, 0),
      loB: fluids(b.liqOutBuf, 0),
    }
  } else if (isContainer(b)) {
    const fl: NonNullable<SavedBuilding['fl']> = { c: b.temp, fm: b.fluids, fz: b.frozen, held: b.held, cm }
    if (b.type === 'valve') {
      fl.o = flag(b.open)
      fl.fr = b.flowRate
    }
    if (isTankBuilding(b)) {
      Object.assign(fl, reactor(b))
      fl.pf = pf
      fl.vo = flag(b.ventOpen)
      fl.tm = b.topPortMask
    }
    record.fl = fl
  } else
    switch (b.type) {
      case 'assembler':
        record.r = b.recipe
        break
      case 'merger':
        record.m = b.mode
        record.mi = []
        for (const s of ['L', 'C', 'R'] as const) {
          const item = b.inSlots[s]
          if (item) record.mi.push({ s, ...solid(item) })
        }
        record.mq = queue(b.syncQueue)
        break
      case 'storage':
        record.st = { p: flag(b.outPaused), om: b.outMask, cm, pf, it: b.items.map(solid) }
        break
      case 'chamber_ext':
        record.ce = { ...chamberPorts(b), cm, pf, mr: b.modRole }
        break
      case 'tank_ext':
        record.te = { mr: b.modRole, tm: b.topPortMask, cm, pf }
        break
      case 'cell':
        record.cl = {
          an: b.anode.map((s) => s.type),
          ca: b.cathode.map((s) => s.type),
          el: b.electrolyte,
          gi: b.gasIn,
          go: b.gasOutBuf,
          lo: b.liqOutBuf,
          t: b.temp,
          cm,
          md: b.cellMode,
          split: flag(!!b.splitProducts),
          circuit: b.circuit,
          volts: b.biasV,
          wear: b.electrodeWear,
          pr: b.pbRxnProg || undefined,
          pc: b.pbChargeProg || undefined,
          ic: b.ironConsFrac || undefined,
        }
        break
      case 'caster':
        record.ca = {
          md: b.mold,
          inf: fluids(b.inFluids),
          it: b.inTemp,
          t: b.temp,
          casting:
            b.crafting && b.activeMat
              ? { mat: b.activeMat, temp: b.castTemp, progress: b.progress, solid: b.solidFraction }
              : undefined,
          finished: b.outputItem
            ? solid({ type: b.outputItem, temp: b.outputTemp, mat: b.outputMat })
            : undefined,
        }
        break
      case 'gas_sep':
        record.gs = { tg: b.targetGas, po: b.pureOutDir, wo: b.wasteOutDir, om: getGasSepOutMask(b), pf, cm }
        break
      case 'electrolyzer':
        record.el = {
          ho: b.h2OutDir,
          oo: b.o2OutDir,
          water: b.waterInL,
          volts: b.biasV,
          feed: b.feedId,
          pending: b.feedId && b.feedId !== 'water' ? b.pendingGas : undefined,
          h: b.pendingGas?.h2,
          o: b.pendingGas?.o2,
          cm,
        }
        break
      case 'intake':
        if (
          (spatial && b.actualRpm) ||
          b.blowMode !== 'auto' ||
          b.speedMult !== 1 ||
          b.targetRpm !== INTAKE_BASE_RPM
        ) {
          record.ik = {
            bm: b.blowMode,
            sp: b.speedMult,
            rpm: Math.round(b.targetRpm),
            actual: spatial ? b.actualRpm : undefined,
          }
        }
        break
      case 'heat_pipe':
        record.hp = { cm, c: b.temp ?? AMBIENT_TEMP }
        break
      case 'heat_exchanger':
        record.hx = { c: b.temp, cm, fcm: b.fluidClosedMask, fm: fluids(b.fluids) }
        break
      case 'packer':
        record.pk = {
          md: b.mode,
          pl: b.packPolicy,
          iv: b.packIntervalSec,
          tc: b.packTargetCount,
          tm: spatial ? b.packTimer : nonzero(b.packTimer, 0.01, 2),
          bf: queue(b.buf),
          oq: queue(b.outQueue),
        }
        break
      case 'bottler':
        record.bt = {
          md: b.mode,
          fm: fluids(b.fluids, spatial ? 0 : 0.005),
          c: spatial ? b.temp : Math.round(b.temp),
          oq: queue(b.outQueue),
        }
        break
    }
  if (b.type === 'heat_exchanger' && b.isolated) record.isolated = 1
  if (b.type === 'regulator' && b.throttle) record.throttle = 1
  return record
}

// PF 1–9 quantize process temperatures and small inventories. Use the same
// unrounded snapshot for active planar plants as for multilevel vessels.
export function needsMatterPrecision({ world }: Pick<GameState, 'world'>) {
  return (
    world.space.enabled ||
    world.grid.some((row) =>
      row.some(
        (b) =>
          b &&
          ((isContainer(b) && (b.frozen || b.held || getFluidTotal(b.fluids) > 0)) ||
            (hasIntake(b) && b.inFluids && getFluidTotal(b.inFluids) > 0) ||
            (b.type === 'bottler' && getFluidTotal(b.fluids) > 0)),
      ),
    )
  )
}

export function serializeGame(game: GameState): SaveData {
  const { progress, economy, runtime } = game
  const world = ground(game.world)
  const precise = needsMatterPrecision({ world })
  function signal(c: SignalControl) {
    const copy = { ...c }
    if (
      c.probe &&
      (isFlow(c.signal) ||
        (c.probe.kind === 'device' && (c.signal === 'pressure' || c.signal === 'absolute')))
    )
      copy.resume = c.resume ?? measure(game, controlPoint(c, 0), c.signal, c.component).value ?? undefined
    return copy
  }
  const record = (b: Building, x: number, y: number) => {
    const r = serializeBuilding(b, x, y, precise)
    if (isActuator(b) && b.control) r.ctrl = signal(b.control)
    return r
  }
  const buildings: SavedBuilding[] = []
  for (const [y, row] of world.grid.entries()) {
    for (const [x, b] of row.entries()) if (b) buildings.push(record(b, x, y))
  }
  return {
    schemaVersion: SAVE_VERSION,
    mapSeed: world.mapSeed,
    mapVersion: world.mapVersion,
    coins: economy.coins,
    orderIndex: progress.orderIndex,
    orderProgress: progress.orderProgress,
    stageIndex: progress.stageIndex,
    stageProg: progress.stageProg,
    projects: world.space.projects,
    nodes: world.space.nodes?.map((n) => ({ ...n, sensor: n.sensor && signal(n.sensor) })),
    ...(progress.studies?.length ? { studies: progress.studies } : {}),
    activePerks: progress.activePerks,
    freeContracts: progress.freeContracts,
    selectedContractIdx: progress.selectedContractIdx,
    contractSeq: progress.contractSeq,
    deliveredCounts: economy.deliveredCounts,
    deliveredFluids: economy.deliveredFluids,
    creativeMode: runtime.creativeMode,
    atmosphere: saveAir(world),
    space: saveSpace(world, runtime, record, signal),
    modules: saveModules(world),
    media: world.media.size ? Array.from(world.media, ([id, p]) => ({ id, ...p })) : undefined,
    mixingTime: world.mixingTime,
    envTemp:
      world.envTempGrid.length === ROWS
        ? world.envTempGrid.map((row) => row.map((t) => (precise ? t : Math.round(t * 10) / 10)))
        : undefined,
    buildings,
  }
}
