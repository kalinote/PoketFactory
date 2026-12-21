import { SAVE_KEY } from '@/persistence/version'
import {
  AMBIENT_TEMP,
  COLS,
  FUEL_BUF_CAP,
  FUEL_SPECS,
  INTAKE_BASE_RPM,
  INTAKE_MAX_RPM,
  INTAKE_MIN_RPM,
  PACKER_DEFAULT_COUNT,
  PACKER_DEFAULT_INTERVAL,
  PACKER_MAX_ITEMS,
  ROWS,
  STORAGE_CAP,
} from '@/data/balance'
import { CHEMICAL_REACTIONS } from '@/data/reactions'
import { ENG_PERKS } from '@/data/stages'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { countBuildingPortFilters, getGasSepOutMask, setPortFilterList } from '@/buildings/ports'
import { createBuilding } from '@/buildings/factory'
import { ensureFluidsMap, getFluidTotal, syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { generateMapFromSeed } from '@/world/map'
import { getObstacle } from '@/world/grid'
import { getChamberFuelInMask, getChamberGasOutMask, getChamberSolidOutMask } from '@/buildings/chambers'
import { getOrderSpec, mapLegacyOrderIndexToStage } from '@/progression/stages'
import { inBounds, isHub, makeEmptyGrid } from '@/world/grid'
import { isBeltType, isFluidContainer, isPipeType, isThermalChamber } from '@/buildings/kinds'
import { isTank } from '@/buildings/tanks'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { storageItemKey, storageItemTemp } from '@/buildings/items'

// ===== Persistence =====
export function saveGame(game) {
  try {
    const compact = []
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const b = game.world.grid[y][x]
        if (b) {
          compact.push({
            x,
            y,
            t: b.type,
            d: b.dir,
            r: b.recipe || undefined,
            m: b.mode || undefined,
            bi:
              (isBeltType(b.type) || b.type === 'splitter') && b.item
                ? {
                    t: b.item.type,
                    c: Math.round(b.item.temp ?? AMBIENT_TEMP),
                    mt: b.item.mat || undefined,
                    mp: b.item.meltProg > 0.005 ? +b.item.meltProg.toFixed(3) : undefined,
                  }
                : undefined,
            mi:
              b.type === 'merger'
                ? ['L', 'C', 'R']
                    .map((sd) =>
                      b.inSlots[sd]
                        ? {
                            s: sd,
                            t: b.inSlots[sd].type,
                            c: Math.round(b.inSlots[sd].temp ?? AMBIENT_TEMP),
                            mt: b.inSlots[sd].mat || undefined,
                          }
                        : null,
                    )
                    .filter(Boolean)
                : undefined,
            mq:
              b.type === 'merger' && Array.isArray(b.syncQueue) && b.syncQueue.length > 0
                ? b.syncQueue.map((q) => ({
                    t: typeof q === 'string' ? q : q.type,
                    c: Math.round(
                      typeof q === 'object' && q && typeof q.temp === 'number' ? q.temp : AMBIENT_TEMP,
                    ),
                    mt: typeof q === 'object' && q && q.mat ? q.mat : undefined,
                  }))
                : undefined,
            st:
              b.type === 'storage'
                ? {
                    p: b.outPaused ? 1 : 0,
                    om: b.outMask,
                    cm: b.closedMask || 0,
                    pf: countBuildingPortFilters(b) > 0 ? b.portFilters : undefined,
                    it: b.items.map((it) => ({
                      t: storageItemKey(it),
                      c: Math.round(storageItemTemp(it)),
                      mt: it.mat || undefined,
                    })),
                  }
                : undefined,
            sm: isThermalChamber(b.type)
              ? {
                  so: b.solidOutDir,
                  go: b.gasOutDir,
                  fi: typeof b.fuelInDir === 'number' ? b.fuelInDir : -1,
                  som: getChamberSolidOutMask(b),
                  gom: getChamberGasOutMask(b),
                  fim: getChamberFuelInMask(b),
                  pf: countBuildingPortFilters(b) > 0 ? b.portFilters : undefined,
                  fb: (b.fuelBuf || []).length ? b.fuelBuf.map((s) => s.type) : undefined,
                  cm: b.closedMask || 0,
                  sf: b.solidFilter || 'auto',
                  gf: b.gasFilter || 'auto',
                  bp: b.backPressBar || 0,
                  tt: b.targetTempC,
                  be: b.burnEnabled ? 1 : 0,
                  ct: Math.round(b.chamberTemp ?? AMBIENT_TEMP),
                  gc: b.gasifyCoalRem > 0.005 ? +b.gasifyCoalRem.toFixed(4) : undefined,
                  wIn: b.waterInL > 0.01 ? +b.waterInL.toFixed(2) : undefined,
                  mIn: b.ch3ohInL > 0.01 ? +b.ch3ohInL.toFixed(2) : undefined,
                  ar: b.activeRuleId || undefined,
                  pr: b.activeRuleId && b.progress > 1e-4 ? +b.progress.toFixed(4) : undefined,
                  gIn: b.gasesIn && getFluidTotal(b.gasesIn) > 0.1 ? b.gasesIn : undefined,
                  goB: b.gasOutBuf && getFluidTotal(b.gasOutBuf) > 0.1 ? b.gasOutBuf : undefined,
                  loB: b.liqOutBuf && getFluidTotal(b.liqOutBuf) > 0.01 ? b.liqOutBuf : undefined,
                  sl: (b.solids || []).map((s) => ({
                    t: s.type,
                    c: Math.round(s.temp ?? AMBIENT_TEMP),
                    mt: s.mat || undefined,
                  })),
                  oQ: (b.outputQueue || []).length
                    ? b.outputQueue.map((s) => ({
                        t: s.type,
                        c: Math.round(s.temp ?? AMBIENT_TEMP),
                        mt: s.mat || undefined,
                      }))
                    : undefined,
                }
              : undefined,
            ce:
              b.type === 'chamber_ext'
                ? {
                    mr: b.modRole,
                    so: b.solidOutDir,
                    go: b.gasOutDir,
                    fi: typeof b.fuelInDir === 'number' ? b.fuelInDir : -1,
                    som: getChamberSolidOutMask(b),
                    gom: getChamberGasOutMask(b),
                    fim: getChamberFuelInMask(b),
                    pf: countBuildingPortFilters(b) > 0 ? b.portFilters : undefined,
                    cm: b.closedMask || 0,
                    sf: b.solidFilter || 'auto',
                    gf: b.gasFilter || 'auto',
                  }
                : undefined,
            te:
              b.type === 'tank_ext'
                ? {
                    mr: b.modRole,
                    tm: b.topPortMask || 0,
                    cm: b.closedMask || 0,
                    pf: countBuildingPortFilters(b) > 0 ? b.portFilters : undefined,
                  }
                : undefined,
            cl:
              b.type === 'cell'
                ? {
                    an: (b.anode || []).map((s) => s.type),
                    ca: (b.cathode || []).map((s) => s.type),
                    el: b.electrolyte,
                    gi: b.gasIn,
                    go: b.gasOutBuf,
                    lo: b.liqOutBuf,
                    t: Math.round(b.temp ?? AMBIENT_TEMP),
                    cm: b.closedMask || 0,
                    md: b.cellMode || 'auto',
                    pr: b.pbRxnProg > 1e-4 ? +b.pbRxnProg.toFixed(4) : undefined,
                    pc: b.pbChargeProg > 1e-4 ? +b.pbChargeProg.toFixed(4) : undefined,
                    ic: b.ironConsFrac > 1e-4 ? +b.ironConsFrac.toFixed(4) : undefined,
                  }
                : undefined,
            ca:
              b.type === 'caster'
                ? {
                    md: b.mold || 'gear',
                    inf: b.inFluids && getFluidTotal(b.inFluids) > 0.01 ? b.inFluids : undefined,
                    it: Math.round(b.inTemp ?? AMBIENT_TEMP),
                    t: Math.round(b.temp ?? AMBIENT_TEMP),
                  }
                : undefined,
            gs:
              b.type === 'gas_sep'
                ? {
                    tg: b.targetGas,
                    po: b.pureOutDir,
                    wo: b.wasteOutDir,
                    om: getGasSepOutMask(b),
                    pf: countBuildingPortFilters(b) > 0 ? b.portFilters : undefined,
                    cm: b.closedMask || 0,
                  }
                : undefined,
            el:
              b.type === 'electrolyzer'
                ? { ho: b.h2OutDir, oo: b.o2OutDir, cm: b.closedMask || 0 }
                : undefined,
            ik:
              b.type === 'intake' &&
              ((b.blowMode && b.blowMode !== 'auto') ||
                (b.speedMult && b.speedMult !== 1) ||
                (typeof b.targetRpm === 'number' && b.targetRpm !== INTAKE_BASE_RPM))
                ? {
                    bm: b.blowMode !== 'auto' ? b.blowMode : undefined,
                    sp: b.speedMult !== 1 ? b.speedMult : undefined,
                    rpm:
                      typeof b.targetRpm === 'number' && b.targetRpm !== INTAKE_BASE_RPM
                        ? Math.round(b.targetRpm)
                        : undefined,
                  }
                : undefined,
            hp:
              b.type === 'heat_pipe'
                ? { cm: b.closedMask || 0, c: Math.round(b.temp ?? AMBIENT_TEMP) }
                : undefined,
            hx:
              b.type === 'heat_exchanger'
                ? {
                    c: Math.round(b.temp ?? AMBIENT_TEMP),
                    cm: b.closedMask || 0,
                    fcm: b.fluidClosedMask || 0,
                    fm: getFluidTotal(b.fluids || {}) > 0.01 ? ensureFluidsMap(b) : undefined,
                  }
                : undefined,
            pk:
              b.type === 'packer'
                ? {
                    md: b.mode || 'pack',
                    pl: b.packPolicy || 'count',
                    iv: b.packIntervalSec ?? PACKER_DEFAULT_INTERVAL,
                    tc: b.packTargetCount ?? PACKER_DEFAULT_COUNT,
                    tm: b.packTimer > 0.01 ? +b.packTimer.toFixed(2) : undefined,
                    bf: (b.buf || []).length
                      ? b.buf.map((s) => ({
                          t: s.type,
                          c: Math.round(s.temp ?? AMBIENT_TEMP),
                          mt: s.mat || undefined,
                        }))
                      : undefined,
                    oq: (b.outQueue || []).length
                      ? b.outQueue.map((s) => ({
                          t: s.type,
                          c: Math.round(s.temp ?? AMBIENT_TEMP),
                          mt: s.mat || undefined,
                        }))
                      : undefined,
                  }
                : undefined,
            bt:
              b.type === 'bottler'
                ? {
                    md: b.mode || 'fill',
                    fm: getFluidTotal(b.fluids || {}) > 0.005 ? ensureFluidsMap(b) : undefined,
                    c: Math.round(b.temp ?? AMBIENT_TEMP),
                    oq: (b.outQueue || []).length
                      ? b.outQueue.map((s) => ({
                          t: s.type,
                          c: Math.round(s.temp ?? AMBIENT_TEMP),
                          mt: s.mat || undefined,
                        }))
                      : undefined,
                  }
                : undefined,
            fl: isFluidContainer(b.type)
              ? {
                  o: b.type === 'valve' ? (b.open ? 1 : 0) : undefined,
                  fr: b.type === 'valve' ? (b.flowRate ?? 1.0) : undefined,
                  vo: isTank(b.type) && b.ventOpen ? 1 : undefined,
                  tm: isTank(b.type) && (b.topPortMask || 0) ? b.topPortMask & 15 : undefined,
                  cm:
                    (isTank(b.type) || isPipeType(b.type)) && (b.closedMask || 0)
                      ? b.closedMask & 15
                      : undefined,
                  pf: isTank(b.type) && countBuildingPortFilters(b) > 0 ? b.portFilters : undefined,
                  ar: isTank(b.type) && b.activeRuleId ? b.activeRuleId : undefined,
                  pr:
                    isTank(b.type) && b.activeRuleId && b.progress > 1e-4
                      ? +b.progress.toFixed(4)
                      : undefined,
                  sl:
                    isTank(b.type) && (b.solids || []).length
                      ? b.solids.map((s) => ({
                          t: s.type,
                          c: Math.round(s.temp ?? AMBIENT_TEMP),
                          mt: s.mat || undefined,
                        }))
                      : undefined,
                  oQ:
                    isTank(b.type) && (b.outputQueue || []).length
                      ? b.outputQueue.map((s) => ({
                          t: s.type,
                          c: Math.round(s.temp ?? AMBIENT_TEMP),
                          mt: s.mat || undefined,
                        }))
                      : undefined,
                  fm: ensureFluidsMap(b),
                  c: Math.round(b.temp ?? 25),
                }
              : undefined,
          })
        }
      }
    }
    const envTemp =
      game.world.envTempGrid && game.world.envTempGrid.length === ROWS
        ? game.world.envTempGrid.map((r) => r.map((v) => Math.round(v * 10) / 10))
        : undefined
    const payload = {
      mapSeed: game.world.mapSeed,
      coins: game.economy.coins,
      orderIndex: game.progress.orderIndex,
      orderProgress: game.progress.orderProgress,
      stageIndex: game.progress.stageIndex,
      stageProg: game.progress.stageProg,
      activePerks: game.progress.activePerks,
      freeContracts: game.progress.freeContracts,
      selectedContractIdx: game.progress.selectedContractIdx,
      deliveredCounts: game.economy.deliveredCounts,
      deliveredFluids: game.economy.deliveredFluids,
      creativeMode: game.runtime.creativeMode,
      envTemp,
      buildings: compact,
    }
    game.storage.setItem(SAVE_KEY, JSON.stringify(payload))
  } catch (e) {}
}

export function loadGame(game) {
  try {
    const raw = game.storage.getItem(SAVE_KEY)
    if (!raw) return false
    const data = JSON.parse(raw)
    if (!data || !Array.isArray(data.buildings)) return false
    generateMapFromSeed(game, typeof data.mapSeed === 'string' && data.mapSeed ? data.mapSeed : 'F-2026')
    if (Array.isArray(data.envTemp) && data.envTemp.length === ROWS) {
      for (let ey = 0; ey < ROWS; ey++) {
        if (Array.isArray(data.envTemp[ey]) && data.envTemp[ey].length === COLS) {
          for (let ex = 0; ex < COLS; ex++) {
            const tv = Number(data.envTemp[ey][ex])
            if (Number.isFinite(tv)) game.world.envTempGrid[ey][ex] = Math.max(-40, Math.min(1200, tv))
          }
        }
      }
    }
    game.world.grid = makeEmptyGrid()
    game.economy.coins = typeof data.coins === 'number' ? data.coins : 120
    game.progress.orderIndex = typeof data.orderIndex === 'number' ? data.orderIndex : 0
    game.progress.orderProgress = typeof data.orderProgress === 'number' ? data.orderProgress : 0
    game.progress.stageIndex =
      typeof data.stageIndex === 'number'
        ? data.stageIndex
        : mapLegacyOrderIndexToStage(game.progress.orderIndex)
    game.progress.stageProg =
      data.stageProg && typeof data.stageProg === 'object' ? { ...data.stageProg } : {}
    game.progress.activePerks = Array.isArray(data.activePerks)
      ? data.activePerks.filter((id) => ENG_PERKS.some((p) => p.id === id))
      : []
    game.progress.pendingPerkChoices = []
    game.progress.freeContracts = Array.isArray(data.freeContracts) ? data.freeContracts : []
    game.progress.selectedContractIdx =
      typeof data.selectedContractIdx === 'number' ? data.selectedContractIdx : 0
    game.runtime.creativeMode = !!data.creativeMode
    game.economy.deliveredCounts =
      data.deliveredCounts && typeof data.deliveredCounts === 'object' ? { ...data.deliveredCounts } : {}
    game.economy.deliveredFluids =
      data.deliveredFluids && typeof data.deliveredFluids === 'object' ? { ...data.deliveredFluids } : {}
    game.economy.hubFluidCoinFrac = 0
    game.progress.currentOrder = getOrderSpec(game.progress.orderIndex)
    for (const b of data.buildings) {
      if (
        inBounds(b.x, b.y) &&
        !isHub(game, b.x, b.y) &&
        (!getObstacle(game, b.x, b.y) || (b.t === 'pump' && getObstacle(game, b.x, b.y) === 'water'))
      ) {
        const nb = createBuilding(b.t, b.d || 0, b.r || 'circuit')
        if (nb && b.t === 'merger' && b.m) nb.mode = b.m
        if (nb && b.t === 'intake' && b.ik) {
          if (b.ik.bm) nb.blowMode = b.ik.bm
          if (typeof b.ik.rpm === 'number' && b.ik.rpm > 0) {
            nb.targetRpm = Math.max(INTAKE_MIN_RPM, Math.min(INTAKE_MAX_RPM, Math.round(b.ik.rpm)))
            nb.speedMult = nb.targetRpm / INTAKE_BASE_RPM
          } else if (typeof b.ik.sp === 'number' && b.ik.sp > 0) {
            nb.speedMult = b.ik.sp
            nb.targetRpm = Math.max(
              INTAKE_MIN_RPM,
              Math.min(INTAKE_MAX_RPM, Math.round(b.ik.sp * INTAKE_BASE_RPM)),
            )
          }
        }
        if (nb && b.t === 'heat_pipe' && b.hp) {
          if (typeof b.hp.cm === 'number') nb.closedMask = b.hp.cm & 15
          if (typeof b.hp.c === 'number') nb.temp = b.hp.c
        }
        if (nb && b.t === 'packer' && b.pk) {
          nb.mode = b.pk.md === 'unpack' ? 'unpack' : 'pack'
          nb.packPolicy = b.pk.pl === 'timer' ? 'timer' : 'count'
          if (typeof b.pk.iv === 'number') nb.packIntervalSec = Math.max(0.5, Math.min(30, b.pk.iv))
          if (typeof b.pk.tc === 'number')
            nb.packTargetCount = Math.max(1, Math.min(PACKER_MAX_ITEMS, Math.round(b.pk.tc)))
          if (typeof b.pk.tm === 'number') nb.packTimer = Math.max(0, b.pk.tm)
          if (Array.isArray(b.pk.bf))
            nb.buf = b.pk.bf
              .filter((s) => s && ITEMS[s.t])
              .map((s) => ({
                type: s.t,
                temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP,
                mat: s.mt || null,
                meltProg: 0,
              }))
          if (Array.isArray(b.pk.oq))
            nb.outQueue = b.pk.oq
              .filter((s) => s && ITEMS[s.t])
              .map((s) => ({
                type: s.t,
                temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP,
                mat: s.mt || null,
                meltProg: 0,
              }))
        }
        if (nb && b.t === 'bottler' && b.bt) {
          nb.mode = b.bt.md === 'empty' ? 'empty' : 'fill'
          if (typeof b.bt.c === 'number') nb.temp = b.bt.c
          if (b.bt.fm && typeof b.bt.fm === 'object') {
            nb.fluids = {}
            for (const [fk, fv] of Object.entries(b.bt.fm)) {
              if (FLUIDS[fk] && Number(fv) > 0) nb.fluids[fk] = Number(fv)
            }
            syncLegacyFluidFields(nb)
          }
          if (Array.isArray(b.bt.oq))
            nb.outQueue = b.bt.oq
              .filter((s) => s && ITEMS[s.t])
              .map((s) => ({
                type: s.t,
                temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP,
                mat: s.mt || null,
                meltProg: 0,
              }))
        }
        if (nb && b.t === 'heat_exchanger' && b.hx) {
          if (typeof b.hx.c === 'number') nb.temp = b.hx.c
          if (typeof b.hx.cm === 'number') nb.closedMask = b.hx.cm & 15
          if (typeof b.hx.fcm === 'number') nb.fluidClosedMask = b.hx.fcm & 15
          if (b.hx.fm && typeof b.hx.fm === 'object') {
            nb.fluids = {}
            for (const [fk, fv] of Object.entries(b.hx.fm)) {
              if (FLUIDS[fk] && Number(fv) > 0) nb.fluids[fk] = Number(fv)
            }
            syncLegacyFluidFields(nb)
          }
        }
        if (nb && (isBeltType(b.t) || b.t === 'splitter') && b.bi && ITEMS[b.bi.t]) {
          nb.item = {
            type: b.bi.t,
            temp: typeof b.bi.c === 'number' ? b.bi.c : AMBIENT_TEMP,
            mat: b.bi.mt || null,
            meltProg: typeof b.bi.mp === 'number' ? b.bi.mp : 0,
            progress: 0.5,
            fromDir: ((b.d || 0) + 2) % 4,
            moved: false,
          }
        }
        if (nb && b.t === 'merger') {
          if (Array.isArray(b.mi)) {
            for (const sl of b.mi) {
              if (sl && ITEMS[sl.t] && (sl.s === 'L' || sl.s === 'C' || sl.s === 'R')) {
                nb.inSlots[sl.s] = {
                  type: sl.t,
                  temp: typeof sl.c === 'number' ? sl.c : AMBIENT_TEMP,
                  mat: sl.mt || null,
                  moved: false,
                }
              }
            }
          }
          if (Array.isArray(b.mq)) {
            nb.syncQueue = b.mq
              .filter((q) => q && ITEMS[q.t])
              .map((q) => ({
                type: q.t,
                temp: typeof q.c === 'number' ? q.c : AMBIENT_TEMP,
                mat: q.mt || null,
              }))
          }
        }
        if (nb && b.t === 'storage' && b.st) {
          nb.outPaused = !!b.st.p
          if (typeof b.st.om === 'number') nb.outMask = b.st.om & 15
          if (typeof b.st.cm === 'number') nb.closedMask = b.st.cm & 15
          if (b.st.pf && typeof b.st.pf === 'object') {
            nb.portFilters = {}
            for (let d = 0; d < 4; d++) if (Array.isArray(b.st.pf[d])) setPortFilterList(nb, d, b.st.pf[d])
          }
          if (Array.isArray(b.st.it))
            nb.items = b.st.it
              .slice(0, STORAGE_CAP)
              .map((x) =>
                typeof x === 'string'
                  ? { type: x, temp: AMBIENT_TEMP, mat: null }
                  : {
                      type: x.t || x.type,
                      temp: typeof x.c === 'number' ? x.c : AMBIENT_TEMP,
                      mat: x.mt || null,
                    },
              )
        }
        if (nb && isThermalChamber(b.t) && b.sm) {
          if (typeof b.sm.so === 'number') nb.solidOutDir = b.sm.so
          if (typeof b.sm.go === 'number') nb.gasOutDir = b.sm.go
          if (typeof b.sm.fi === 'number') nb.fuelInDir = b.sm.fi
          if (typeof b.sm.som === 'number') nb.solidOutMask = b.sm.som & 15
          else nb.solidOutMask = nb.solidOutDir >= 0 && nb.solidOutDir < 4 ? 1 << nb.solidOutDir : 0
          if (typeof b.sm.gom === 'number') nb.gasOutMask = b.sm.gom & 15
          else nb.gasOutMask = nb.gasOutDir >= 0 && nb.gasOutDir < 4 ? 1 << nb.gasOutDir : 0
          if (typeof b.sm.fim === 'number') nb.fuelInMask = b.sm.fim & 15
          else nb.fuelInMask = nb.fuelInDir >= 0 && nb.fuelInDir < 4 ? 1 << nb.fuelInDir : 0
          if (b.sm.pf && typeof b.sm.pf === 'object') {
            nb.portFilters = {}
            for (let d = 0; d < 4; d++) if (Array.isArray(b.sm.pf[d])) setPortFilterList(nb, d, b.sm.pf[d])
          }
          if (Array.isArray(b.sm.fb))
            nb.fuelBuf = b.sm.fb
              .slice(0, FUEL_BUF_CAP)
              .filter((t) => !!FUEL_SPECS[t])
              .map((t) => ({ type: t, temp: AMBIENT_TEMP }))
          if (typeof b.sm.cm === 'number') nb.closedMask = b.sm.cm & 15
          const legSf = b.sm.sf,
            legGf = b.sm.gf
          if (!b.sm.pf) {
            if (legSf && legSf !== 'auto' && ITEMS[legSf] && nb.solidOutDir >= 0)
              setPortFilterList(nb, nb.solidOutDir, [legSf])
            if (legGf && legGf !== 'auto' && FLUIDS[legGf] && nb.gasOutDir >= 0)
              setPortFilterList(nb, nb.gasOutDir, [legGf])
          }
          nb.solidFilter = 'auto'
          nb.gasFilter = 'auto'
          if (b.sm.ar && CHEMICAL_REACTIONS[b.sm.ar]) {
            nb.activeRuleId = b.sm.ar
            nb.lastRuleId = b.sm.ar
            nb.progress = typeof b.sm.pr === 'number' ? Math.max(0, Math.min(0.9999, b.sm.pr)) : 0
          }
          if (typeof b.sm.bp === 'number') nb.backPressBar = b.sm.bp
          if (typeof b.sm.tt === 'number') nb.targetTempC = b.sm.tt
          if (typeof b.sm.be === 'number') nb.burnEnabled = b.sm.be === 1
          if (typeof b.sm.ct === 'number') nb.chamberTemp = b.sm.ct
          if (typeof b.sm.gc === 'number') nb.gasifyCoalRem = b.sm.gc
          if (typeof b.sm.wIn === 'number') nb.waterInL = b.sm.wIn
          if (typeof b.sm.mIn === 'number') nb.ch3ohInL = b.sm.mIn
          if (b.sm.gIn && typeof b.sm.gIn === 'object') nb.gasesIn = { ...b.sm.gIn }
          if (b.sm.goB && typeof b.sm.goB === 'object') nb.gasOutBuf = { ...b.sm.goB }
          if (b.sm.loB && typeof b.sm.loB === 'object') nb.liqOutBuf = { ...b.sm.loB }
          if (Array.isArray(b.sm.sl)) {
            nb.solids = b.sm.sl
              .slice(0, 24)
              .filter((s) => s && ITEMS[s.t])
              .map((s) => ({
                type: s.t,
                temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP,
                mat: s.mt || null,
              }))
          }
          if (Array.isArray(b.sm.oQ)) {
            nb.outputQueue = b.sm.oQ
              .slice(0, 12)
              .filter((s) => s && ITEMS[s.t])
              .map((s) => ({
                type: s.t,
                temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP,
                mat: s.mt || null,
              }))
          }
        }
        if (nb && b.t === 'caster' && b.ca) {
          if (b.ca.md) nb.mold = b.ca.md
          if (b.ca.inf && typeof b.ca.inf === 'object') nb.inFluids = { ...b.ca.inf }
          if (typeof b.ca.it === 'number') nb.inTemp = b.ca.it
          if (typeof b.ca.t === 'number') nb.temp = b.ca.t
        }
        if (nb && b.t === 'chamber_ext' && b.ce) {
          if (b.ce.mr) nb.modRole = b.ce.mr
          if (typeof b.ce.so === 'number') nb.solidOutDir = b.ce.so
          if (typeof b.ce.go === 'number') nb.gasOutDir = b.ce.go
          if (typeof b.ce.fi === 'number') nb.fuelInDir = b.ce.fi
          if (typeof b.ce.som === 'number') nb.solidOutMask = b.ce.som & 15
          else nb.solidOutMask = nb.solidOutDir >= 0 && nb.solidOutDir < 4 ? 1 << nb.solidOutDir : 0
          if (typeof b.ce.gom === 'number') nb.gasOutMask = b.ce.gom & 15
          else nb.gasOutMask = nb.gasOutDir >= 0 && nb.gasOutDir < 4 ? 1 << nb.gasOutDir : 0
          if (typeof b.ce.fim === 'number') nb.fuelInMask = b.ce.fim & 15
          else nb.fuelInMask = nb.fuelInDir >= 0 && nb.fuelInDir < 4 ? 1 << nb.fuelInDir : 0
          if (b.ce.pf && typeof b.ce.pf === 'object') {
            nb.portFilters = {}
            for (let d = 0; d < 4; d++) if (Array.isArray(b.ce.pf[d])) setPortFilterList(nb, d, b.ce.pf[d])
          }
          if (typeof b.ce.cm === 'number') nb.closedMask = b.ce.cm & 15
          const legSf = b.ce.sf,
            legGf = b.ce.gf
          if (!b.ce.pf) {
            if (legSf && legSf !== 'auto' && ITEMS[legSf] && nb.solidOutDir >= 0)
              setPortFilterList(nb, nb.solidOutDir, [legSf])
            if (legGf && legGf !== 'auto' && FLUIDS[legGf] && nb.gasOutDir >= 0)
              setPortFilterList(nb, nb.gasOutDir, [legGf])
          }
          nb.solidFilter = 'auto'
          nb.gasFilter = 'auto'
        }
        if (nb && b.t === 'cell' && b.cl) {
          if (Array.isArray(b.cl.an))
            nb.anode = b.cl.an
              .slice(0, 12)
              .filter((t) => !!ITEMS[t])
              .map((t) => ({ type: t, temp: AMBIENT_TEMP }))
          if (Array.isArray(b.cl.ca))
            nb.cathode = b.cl.ca
              .slice(0, 12)
              .filter((t) => !!ITEMS[t])
              .map((t) => ({ type: t, temp: AMBIENT_TEMP }))
          if (b.cl.el && typeof b.cl.el === 'object') nb.electrolyte = { ...b.cl.el }
          if (b.cl.gi && typeof b.cl.gi === 'object') nb.gasIn = { ...b.cl.gi }
          if (b.cl.go && typeof b.cl.go === 'object') nb.gasOutBuf = { ...b.cl.go }
          if (b.cl.lo && typeof b.cl.lo === 'object') nb.liqOutBuf = { ...b.cl.lo }
          if (typeof b.cl.t === 'number') nb.temp = b.cl.t
          if (typeof b.cl.cm === 'number') nb.closedMask = b.cl.cm & 15
          if (b.cl.md) nb.cellMode = b.cl.md
          if (typeof b.cl.pr === 'number') nb.pbRxnProg = Math.max(0, Math.min(0.9999, b.cl.pr))
          if (typeof b.cl.pc === 'number') nb.pbChargeProg = Math.max(0, Math.min(0.9999, b.cl.pc))
          if (typeof b.cl.ic === 'number') nb.ironConsFrac = Math.max(0, Math.min(0.9999, b.cl.ic))
        }
        if (nb && b.t === 'tank_ext' && b.te) {
          if (b.te.mr) nb.modRole = b.te.mr
          if (typeof b.te.tm === 'number') nb.topPortMask = b.te.tm & 15
          if (typeof b.te.cm === 'number') nb.closedMask = b.te.cm & 15
          if (b.te.pf && typeof b.te.pf === 'object') {
            nb.portFilters = {}
            for (let d = 0; d < 4; d++) if (Array.isArray(b.te.pf[d])) setPortFilterList(nb, d, b.te.pf[d])
          }
        }
        if (nb && b.t === 'gas_sep' && b.gs) {
          if (b.gs.tg && FLUIDS[b.gs.tg]) nb.targetGas = b.gs.tg
          if (typeof b.gs.po === 'number') nb.pureOutDir = b.gs.po
          if (typeof b.gs.wo === 'number') nb.wasteOutDir = b.gs.wo
          if (typeof b.gs.cm === 'number') nb.closedMask = b.gs.cm & 15
          if (typeof b.gs.om === 'number') {
            nb.outMask = b.gs.om & 15
          } else {
            let om = 0
            if (nb.pureOutDir >= 0 && nb.pureOutDir < 4) om |= 1 << nb.pureOutDir
            if (nb.wasteOutDir >= 0 && nb.wasteOutDir < 4) om |= 1 << nb.wasteOutDir
            nb.outMask = om & 15
          }
          nb.portFilters = {}
          if (b.gs.pf && typeof b.gs.pf === 'object') {
            for (let d = 0; d < 4; d++)
              if (Array.isArray(b.gs.pf[d]))
                setPortFilterList(
                  nb,
                  d,
                  b.gs.pf[d].filter((k) => FLUIDS[k]?.kind === 'gas'),
                )
          } else if (
            nb.targetGas &&
            FLUIDS[nb.targetGas]?.kind === 'gas' &&
            nb.pureOutDir >= 0 &&
            nb.pureOutDir < 4
          ) {
            setPortFilterList(nb, nb.pureOutDir, [nb.targetGas])
          }
        }
        if (nb && b.t === 'electrolyzer' && b.el) {
          if (typeof b.el.ho === 'number') nb.h2OutDir = b.el.ho
          if (typeof b.el.oo === 'number') nb.o2OutDir = b.el.oo
          if (typeof b.el.cm === 'number') nb.closedMask = b.el.cm & 15
        }
        if (nb && isFluidContainer(b.t) && b.fl) {
          if (b.t === 'valve' && typeof b.fl.o === 'number') nb.open = b.fl.o === 1
          if (b.t === 'valve' && typeof b.fl.fr === 'number') nb.flowRate = b.fl.fr
          if (isTank(b.t)) {
            if (typeof b.fl.vo === 'number') nb.ventOpen = b.fl.vo === 1
            if (typeof b.fl.tm === 'number') nb.topPortMask = b.fl.tm & 15
            if (typeof b.fl.cm === 'number') nb.closedMask = b.fl.cm & 15
            if (b.fl.pf && typeof b.fl.pf === 'object') {
              nb.portFilters = {}
              for (let d = 0; d < 4; d++) if (Array.isArray(b.fl.pf[d])) setPortFilterList(nb, d, b.fl.pf[d])
            }
            if (b.fl.ar && CHEMICAL_REACTIONS[b.fl.ar]) {
              nb.activeRuleId = b.fl.ar
              nb.lastRuleId = b.fl.ar
              nb.progress = typeof b.fl.pr === 'number' ? Math.max(0, Math.min(0.9999, b.fl.pr)) : 0
            }
            if (Array.isArray(b.fl.sl)) {
              nb.solids = b.fl.sl
                .slice(0, 48)
                .filter((s) => s && ITEMS[s.t])
                .map((s) => ({
                  type: s.t,
                  temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP,
                  mat: s.mt || null,
                }))
            }
            if (Array.isArray(b.fl.oQ)) {
              nb.outputQueue = b.fl.oQ
                .slice(0, 12)
                .filter((s) => s && ITEMS[s.t])
                .map((s) => ({
                  type: s.t,
                  temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP,
                  mat: s.mt || null,
                }))
            }
          }
          if (b.fl.fm && typeof b.fl.fm === 'object') {
            for (const [fk, fv] of Object.entries(b.fl.fm)) {
              if (FLUIDS[fk] && Number(fv) > 0) nb.fluids[fk] = Number(fv)
            }
          } else if (b.fl.f && FLUIDS[b.fl.f]) {
            nb.fluids[b.fl.f] = Number(b.fl.v) || 0
          }
          nb.temp = typeof b.fl.c === 'number' ? b.fl.c : 25
          syncLegacyFluidFields(nb)
        }
        game.world.grid[b.y][b.x] = nb
      }
    }
    recomputePowerGrid(game)
    return true
  } catch (e) {
    return false
  }
}
