      function saveGame() {
        try {
          const compact = [];
          for (let y = 0; y < ROWS; y++) {
            for (let x = 0; x < COLS; x++) {
              const b = grid[y][x];
              if (b) {
                compact.push({
                  x, y,
                  t: b.type,
                  d: b.dir,
                  r: b.recipe || undefined,
                  m: b.mode || undefined,
                  bi: ((isBeltType(b.type) || b.type === 'splitter') && b.item) ? { t: b.item.type, c: Math.round(b.item.temp ?? AMBIENT_TEMP), mt: b.item.mat || undefined, mp: b.item.meltProg > 0.005 ? +b.item.meltProg.toFixed(3) : undefined } : undefined,
                  mi: b.type === 'merger' ? ['L', 'C', 'R'].map(sd => b.inSlots[sd] ? { s: sd, t: b.inSlots[sd].type, c: Math.round(b.inSlots[sd].temp ?? AMBIENT_TEMP), mt: b.inSlots[sd].mat || undefined } : null).filter(Boolean) : undefined,
                  mq: (b.type === 'merger' && Array.isArray(b.syncQueue) && b.syncQueue.length > 0) ? b.syncQueue.map(q => ({ t: typeof q === 'string' ? q : q.type, c: Math.round((typeof q === 'object' && q && typeof q.temp === 'number') ? q.temp : AMBIENT_TEMP), mt: (typeof q === 'object' && q && q.mat) ? q.mat : undefined })) : undefined,
                  st: b.type === 'storage' ? { p: b.outPaused ? 1 : 0, om: b.outMask, cm: b.closedMask || 0, pf: countBuildingPortFilters(b) > 0 ? b.portFilters : undefined, it: b.items.map(it => ({ t: storageItemKey(it), c: Math.round(storageItemTemp(it)), mt: it.mat || undefined })) } : undefined,
                  sm: isThermalChamber(b.type) ? { so: b.solidOutDir, go: b.gasOutDir, fi: typeof b.fuelInDir === 'number' ? b.fuelInDir : -1, som: getChamberSolidOutMask(b), gom: getChamberGasOutMask(b), fim: getChamberFuelInMask(b), pf: countBuildingPortFilters(b) > 0 ? b.portFilters : undefined, fb: (b.fuelBuf || []).length ? b.fuelBuf.map(s => s.type) : undefined, cm: b.closedMask || 0, sf: b.solidFilter || 'auto', gf: b.gasFilter || 'auto', bp: b.backPressBar || 0, tt: b.targetTempC, be: b.burnEnabled ? 1 : 0, ct: Math.round(b.chamberTemp ?? AMBIENT_TEMP), gc: b.gasifyCoalRem > 0.005 ? +b.gasifyCoalRem.toFixed(4) : undefined, wIn: b.waterInL > 0.01 ? +b.waterInL.toFixed(2) : undefined, mIn: b.ch3ohInL > 0.01 ? +b.ch3ohInL.toFixed(2) : undefined, ar: b.activeRuleId || undefined, pr: (b.activeRuleId && b.progress > 1e-4) ? +b.progress.toFixed(4) : undefined, gIn: b.gasesIn && getFluidTotal(b.gasesIn) > 0.1 ? b.gasesIn : undefined, goB: b.gasOutBuf && getFluidTotal(b.gasOutBuf) > 0.1 ? b.gasOutBuf : undefined, loB: b.liqOutBuf && getFluidTotal(b.liqOutBuf) > 0.01 ? b.liqOutBuf : undefined, sl: (b.solids || []).map(s => ({ t: s.type, c: Math.round(s.temp ?? AMBIENT_TEMP), mt: s.mat || undefined })), oQ: (b.outputQueue || []).length ? b.outputQueue.map(s => ({ t: s.type, c: Math.round(s.temp ?? AMBIENT_TEMP), mt: s.mat || undefined })) : undefined } : undefined,
                  ce: b.type === 'chamber_ext' ? { mr: b.modRole, so: b.solidOutDir, go: b.gasOutDir, fi: typeof b.fuelInDir === 'number' ? b.fuelInDir : -1, som: getChamberSolidOutMask(b), gom: getChamberGasOutMask(b), fim: getChamberFuelInMask(b), pf: countBuildingPortFilters(b) > 0 ? b.portFilters : undefined, cm: b.closedMask || 0, sf: b.solidFilter || 'auto', gf: b.gasFilter || 'auto' } : undefined,
                  te: b.type === 'tank_ext' ? { mr: b.modRole, tm: b.topPortMask || 0, cm: b.closedMask || 0, pf: countBuildingPortFilters(b) > 0 ? b.portFilters : undefined } : undefined,
                  cl: b.type === 'cell' ? { an: (b.anode || []).map(s => s.type), ca: (b.cathode || []).map(s => s.type), el: b.electrolyte, gi: b.gasIn, go: b.gasOutBuf, lo: b.liqOutBuf, t: Math.round(b.temp ?? AMBIENT_TEMP), cm: b.closedMask || 0, md: b.cellMode || 'auto', pr: b.pbRxnProg > 1e-4 ? +b.pbRxnProg.toFixed(4) : undefined, pc: b.pbChargeProg > 1e-4 ? +b.pbChargeProg.toFixed(4) : undefined, ic: b.ironConsFrac > 1e-4 ? +b.ironConsFrac.toFixed(4) : undefined } : undefined,
                  ca: b.type === 'caster' ? { md: b.mold || 'gear', inf: b.inFluids && getFluidTotal(b.inFluids) > 0.01 ? b.inFluids : undefined, it: Math.round(b.inTemp ?? AMBIENT_TEMP), t: Math.round(b.temp ?? AMBIENT_TEMP) } : undefined,
                  gs: b.type === 'gas_sep' ? { tg: b.targetGas, po: b.pureOutDir, wo: b.wasteOutDir, om: getGasSepOutMask(b), pf: countBuildingPortFilters(b) > 0 ? b.portFilters : undefined, cm: b.closedMask || 0 } : undefined,
                  el: b.type === 'electrolyzer' ? { ho: b.h2OutDir, oo: b.o2OutDir, cm: b.closedMask || 0 } : undefined,
                  ik: b.type === 'intake' && ((b.blowMode && b.blowMode !== 'auto') || (b.speedMult && b.speedMult !== 1) || (typeof b.targetRpm === 'number' && b.targetRpm !== INTAKE_BASE_RPM)) ? { bm: b.blowMode !== 'auto' ? b.blowMode : undefined, sp: b.speedMult !== 1 ? b.speedMult : undefined, rpm: typeof b.targetRpm === 'number' && b.targetRpm !== INTAKE_BASE_RPM ? Math.round(b.targetRpm) : undefined } : undefined,
                  hp: b.type === 'heat_pipe' ? { cm: b.closedMask || 0, c: Math.round(b.temp ?? AMBIENT_TEMP) } : undefined,
                  hx: b.type === 'heat_exchanger' ? { c: Math.round(b.temp ?? AMBIENT_TEMP), cm: b.closedMask || 0, fcm: b.fluidClosedMask || 0, fm: getFluidTotal(b.fluids || {}) > 0.01 ? ensureFluidsMap(b) : undefined } : undefined,
                  pk: b.type === 'packer' ? { md: b.mode || 'pack', pl: b.packPolicy || 'count', iv: b.packIntervalSec ?? PACKER_DEFAULT_INTERVAL, tc: b.packTargetCount ?? PACKER_DEFAULT_COUNT, tm: b.packTimer > 0.01 ? +b.packTimer.toFixed(2) : undefined, bf: (b.buf || []).length ? b.buf.map(s => ({ t: s.type, c: Math.round(s.temp ?? AMBIENT_TEMP), mt: s.mat || undefined })) : undefined, oq: (b.outQueue || []).length ? b.outQueue.map(s => ({ t: s.type, c: Math.round(s.temp ?? AMBIENT_TEMP), mt: s.mat || undefined })) : undefined } : undefined,
                  bt: b.type === 'bottler' ? { md: b.mode || 'fill', fm: getFluidTotal(b.fluids || {}) > 0.005 ? ensureFluidsMap(b) : undefined, c: Math.round(b.temp ?? AMBIENT_TEMP), oq: (b.outQueue || []).length ? b.outQueue.map(s => ({ t: s.type, c: Math.round(s.temp ?? AMBIENT_TEMP), mt: s.mat || undefined })) : undefined } : undefined,
                  fl: isFluidContainer(b.type) ? { o: b.type === 'valve' ? (b.open ? 1 : 0) : undefined, fr: b.type === 'valve' ? (b.flowRate ?? 1.0) : undefined, vo: isTank(b.type) && b.ventOpen ? 1 : undefined, tm: isTank(b.type) && (b.topPortMask || 0) ? (b.topPortMask & 15) : undefined, cm: (isTank(b.type) || isPipeType(b.type)) && (b.closedMask || 0) ? (b.closedMask & 15) : undefined, pf: isTank(b.type) && countBuildingPortFilters(b) > 0 ? b.portFilters : undefined, ar: isTank(b.type) && b.activeRuleId ? b.activeRuleId : undefined, pr: isTank(b.type) && b.activeRuleId && b.progress > 1e-4 ? +b.progress.toFixed(4) : undefined, sl: isTank(b.type) && (b.solids || []).length ? b.solids.map(s => ({ t: s.type, c: Math.round(s.temp ?? AMBIENT_TEMP), mt: s.mat || undefined })) : undefined, oQ: isTank(b.type) && (b.outputQueue || []).length ? b.outputQueue.map(s => ({ t: s.type, c: Math.round(s.temp ?? AMBIENT_TEMP), mt: s.mat || undefined })) : undefined, fm: ensureFluidsMap(b), c: Math.round(b.temp ?? 25) } : undefined
                });
              }
            }
          }
          const envTemp = (envTempGrid && envTempGrid.length === ROWS) ? envTempGrid.map(r => r.map(v => Math.round(v * 10) / 10)) : undefined;
          const payload = { mapSeed, coins, orderIndex, orderProgress, stageIndex, stageProg, activePerks, freeContracts, selectedContractIdx, deliveredCounts, deliveredFluids, creativeMode, envTemp, buildings: compact };
          localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
        } catch (e) {}
      }

      function loadGame() {
        try {
          const raw = localStorage.getItem(SAVE_KEY);
          if (!raw) return false;
          const data = JSON.parse(raw);
          if (!data || !Array.isArray(data.buildings)) return false;
          generateMapFromSeed(typeof data.mapSeed === 'string' && data.mapSeed ? data.mapSeed : 'F-2026');
          if (Array.isArray(data.envTemp) && data.envTemp.length === ROWS) {
            for (let ey = 0; ey < ROWS; ey++) {
              if (Array.isArray(data.envTemp[ey]) && data.envTemp[ey].length === COLS) {
                for (let ex = 0; ex < COLS; ex++) {
                  const tv = Number(data.envTemp[ey][ex]);
                  if (Number.isFinite(tv)) envTempGrid[ey][ex] = Math.max(-40, Math.min(1200, tv));
                }
              }
            }
          }
          grid = makeEmptyGrid();
          coins = typeof data.coins === 'number' ? data.coins : 120;
          orderIndex = typeof data.orderIndex === 'number' ? data.orderIndex : 0;
          orderProgress = typeof data.orderProgress === 'number' ? data.orderProgress : 0;
          stageIndex = typeof data.stageIndex === 'number' ? data.stageIndex : mapLegacyOrderIndexToStage(orderIndex);
          stageProg = (data.stageProg && typeof data.stageProg === 'object') ? { ...data.stageProg } : {};
          activePerks = Array.isArray(data.activePerks) ? data.activePerks.filter(id => ENG_PERKS.some(p => p.id === id)) : [];
          pendingPerkChoices = [];
          freeContracts = Array.isArray(data.freeContracts) ? data.freeContracts : [];
          selectedContractIdx = typeof data.selectedContractIdx === 'number' ? data.selectedContractIdx : 0;
          creativeMode = !!data.creativeMode;
          deliveredCounts = (data.deliveredCounts && typeof data.deliveredCounts === 'object') ? { ...data.deliveredCounts } : {};
          deliveredFluids = (data.deliveredFluids && typeof data.deliveredFluids === 'object') ? { ...data.deliveredFluids } : {};
          hubFluidCoinFrac = 0;
          currentOrder = getOrderSpec(orderIndex);
          for (const b of data.buildings) {
            if (inBounds(b.x, b.y) && !isHub(b.x, b.y) && (!getObstacle(b.x, b.y) || (b.t === 'pump' && getObstacle(b.x, b.y) === 'water'))) {
              const nb = createBuilding(b.t, b.d || 0, b.r || 'circuit');
              if (nb && b.t === 'merger' && b.m) nb.mode = b.m;
              if (nb && b.t === 'intake' && b.ik) {
                if (b.ik.bm) nb.blowMode = b.ik.bm;
                if (typeof b.ik.rpm === 'number' && b.ik.rpm > 0) {
                  nb.targetRpm = Math.max(INTAKE_MIN_RPM, Math.min(INTAKE_MAX_RPM, Math.round(b.ik.rpm)));
                  nb.speedMult = nb.targetRpm / INTAKE_BASE_RPM;
                } else if (typeof b.ik.sp === 'number' && b.ik.sp > 0) {
                  nb.speedMult = b.ik.sp;
                  nb.targetRpm = Math.max(INTAKE_MIN_RPM, Math.min(INTAKE_MAX_RPM, Math.round(b.ik.sp * INTAKE_BASE_RPM)));
                }
              }
              if (nb && b.t === 'heat_pipe' && b.hp) {
                if (typeof b.hp.cm === 'number') nb.closedMask = b.hp.cm & 15;
                if (typeof b.hp.c === 'number') nb.temp = b.hp.c;
              }
              if (nb && b.t === 'packer' && b.pk) {
                nb.mode = b.pk.md === 'unpack' ? 'unpack' : 'pack';
                nb.packPolicy = b.pk.pl === 'timer' ? 'timer' : 'count';
                if (typeof b.pk.iv === 'number') nb.packIntervalSec = Math.max(0.5, Math.min(30, b.pk.iv));
                if (typeof b.pk.tc === 'number') nb.packTargetCount = Math.max(1, Math.min(PACKER_MAX_ITEMS, Math.round(b.pk.tc)));
                if (typeof b.pk.tm === 'number') nb.packTimer = Math.max(0, b.pk.tm);
                if (Array.isArray(b.pk.bf)) nb.buf = b.pk.bf.filter(s => s && ITEMS[s.t]).map(s => ({ type: s.t, temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP, mat: s.mt || null, meltProg: 0 }));
                if (Array.isArray(b.pk.oq)) nb.outQueue = b.pk.oq.filter(s => s && ITEMS[s.t]).map(s => ({ type: s.t, temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP, mat: s.mt || null, meltProg: 0 }));
              }
              if (nb && b.t === 'bottler' && b.bt) {
                nb.mode = b.bt.md === 'empty' ? 'empty' : 'fill';
                if (typeof b.bt.c === 'number') nb.temp = b.bt.c;
                if (b.bt.fm && typeof b.bt.fm === 'object') {
                  nb.fluids = {};
                  for (const [fk, fv] of Object.entries(b.bt.fm)) {
                    if (FLUIDS[fk] && Number(fv) > 0) nb.fluids[fk] = Number(fv);
                  }
                  syncLegacyFluidFields(nb);
                }
                if (Array.isArray(b.bt.oq)) nb.outQueue = b.bt.oq.filter(s => s && ITEMS[s.t]).map(s => ({ type: s.t, temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP, mat: s.mt || null, meltProg: 0 }));
              }
              if (nb && b.t === 'heat_exchanger' && b.hx) {
                if (typeof b.hx.c === 'number') nb.temp = b.hx.c;
                if (typeof b.hx.cm === 'number') nb.closedMask = b.hx.cm & 15;
                if (typeof b.hx.fcm === 'number') nb.fluidClosedMask = b.hx.fcm & 15;
                if (b.hx.fm && typeof b.hx.fm === 'object') {
                  nb.fluids = {};
                  for (const [fk, fv] of Object.entries(b.hx.fm)) {
                    if (FLUIDS[fk] && Number(fv) > 0) nb.fluids[fk] = Number(fv);
                  }
                  syncLegacyFluidFields(nb);
                }
              }
              if (nb && (isBeltType(b.t) || b.t === 'splitter') && b.bi && ITEMS[b.bi.t]) {
                nb.item = { type: b.bi.t, temp: typeof b.bi.c === 'number' ? b.bi.c : AMBIENT_TEMP, mat: b.bi.mt || null, meltProg: typeof b.bi.mp === 'number' ? b.bi.mp : 0, progress: 0.5, fromDir: ((b.d || 0) + 2) % 4, moved: false };
              }
              if (nb && b.t === 'merger') {
                if (Array.isArray(b.mi)) {
                  for (const sl of b.mi) {
                    if (sl && ITEMS[sl.t] && (sl.s === 'L' || sl.s === 'C' || sl.s === 'R')) {
                      nb.inSlots[sl.s] = { type: sl.t, temp: typeof sl.c === 'number' ? sl.c : AMBIENT_TEMP, mat: sl.mt || null, moved: false };
                    }
                  }
                }
                if (Array.isArray(b.mq)) {
                  nb.syncQueue = b.mq.filter(q => q && ITEMS[q.t]).map(q => ({
                    type: q.t,
                    temp: typeof q.c === 'number' ? q.c : AMBIENT_TEMP,
                    mat: q.mt || null
                  }));
                }
              }
              if (nb && b.t === 'storage' && b.st) {
                nb.outPaused = !!b.st.p;
                if (typeof b.st.om === 'number') nb.outMask = b.st.om & 15;
                if (typeof b.st.cm === 'number') nb.closedMask = b.st.cm & 15;
                if (b.st.pf && typeof b.st.pf === 'object') { nb.portFilters = {}; for (let d = 0; d < 4; d++) if (Array.isArray(b.st.pf[d])) setPortFilterList(nb, d, b.st.pf[d]); }
                if (Array.isArray(b.st.it)) nb.items = b.st.it.slice(0, STORAGE_CAP).map(x => typeof x === 'string' ? { type: x, temp: AMBIENT_TEMP, mat: null } : { type: x.t || x.type, temp: typeof x.c === 'number' ? x.c : AMBIENT_TEMP, mat: x.mt || null });
              }
              if (nb && isThermalChamber(b.t) && b.sm) {
                if (typeof b.sm.so === 'number') nb.solidOutDir = b.sm.so;
                if (typeof b.sm.go === 'number') nb.gasOutDir = b.sm.go;
                if (typeof b.sm.fi === 'number') nb.fuelInDir = b.sm.fi;
                if (typeof b.sm.som === 'number') nb.solidOutMask = b.sm.som & 15;
                else nb.solidOutMask = (nb.solidOutDir >= 0 && nb.solidOutDir < 4) ? (1 << nb.solidOutDir) : 0;
                if (typeof b.sm.gom === 'number') nb.gasOutMask = b.sm.gom & 15;
                else nb.gasOutMask = (nb.gasOutDir >= 0 && nb.gasOutDir < 4) ? (1 << nb.gasOutDir) : 0;
                if (typeof b.sm.fim === 'number') nb.fuelInMask = b.sm.fim & 15;
                else nb.fuelInMask = (nb.fuelInDir >= 0 && nb.fuelInDir < 4) ? (1 << nb.fuelInDir) : 0;
                if (b.sm.pf && typeof b.sm.pf === 'object') { nb.portFilters = {}; for (let d = 0; d < 4; d++) if (Array.isArray(b.sm.pf[d])) setPortFilterList(nb, d, b.sm.pf[d]); }
                if (Array.isArray(b.sm.fb)) nb.fuelBuf = b.sm.fb.slice(0, FUEL_BUF_CAP).filter(t => !!FUEL_SPECS[t]).map(t => ({ type: t, temp: AMBIENT_TEMP }));
                if (typeof b.sm.cm === 'number') nb.closedMask = b.sm.cm & 15;
                const legSf = b.sm.sf, legGf = b.sm.gf;
                if (!b.sm.pf) {
                  if (legSf && legSf !== 'auto' && ITEMS[legSf] && nb.solidOutDir >= 0) setPortFilterList(nb, nb.solidOutDir, [legSf]);
                  if (legGf && legGf !== 'auto' && FLUIDS[legGf] && nb.gasOutDir >= 0) setPortFilterList(nb, nb.gasOutDir, [legGf]);
                }
                nb.solidFilter = 'auto';
                nb.gasFilter = 'auto';
                if (b.sm.ar && CHEMICAL_REACTIONS[b.sm.ar]) {
                  nb.activeRuleId = b.sm.ar;
                  nb.lastRuleId = b.sm.ar;
                  nb.progress = typeof b.sm.pr === 'number' ? Math.max(0, Math.min(0.9999, b.sm.pr)) : 0;
                }
                if (typeof b.sm.bp === 'number') nb.backPressBar = b.sm.bp;
                if (typeof b.sm.tt === 'number') nb.targetTempC = b.sm.tt;
                if (typeof b.sm.be === 'number') nb.burnEnabled = b.sm.be === 1;
                if (typeof b.sm.ct === 'number') nb.chamberTemp = b.sm.ct;
                if (typeof b.sm.gc === 'number') nb.gasifyCoalRem = b.sm.gc;
                if (typeof b.sm.wIn === 'number') nb.waterInL = b.sm.wIn;
                if (typeof b.sm.mIn === 'number') nb.ch3ohInL = b.sm.mIn;
                if (b.sm.gIn && typeof b.sm.gIn === 'object') nb.gasesIn = { ...b.sm.gIn };
                if (b.sm.goB && typeof b.sm.goB === 'object') nb.gasOutBuf = { ...b.sm.goB };
                if (b.sm.loB && typeof b.sm.loB === 'object') nb.liqOutBuf = { ...b.sm.loB };
                if (Array.isArray(b.sm.sl)) {
                  nb.solids = b.sm.sl.slice(0, 24).filter(s => s && ITEMS[s.t]).map(s => ({ type: s.t, temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP, mat: s.mt || null }));
                }
                if (Array.isArray(b.sm.oQ)) {
                  nb.outputQueue = b.sm.oQ.slice(0, 12).filter(s => s && ITEMS[s.t]).map(s => ({ type: s.t, temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP, mat: s.mt || null }));
                }
              }
              if (nb && b.t === 'caster' && b.ca) {
                if (b.ca.md) nb.mold = b.ca.md;
                if (b.ca.inf && typeof b.ca.inf === 'object') nb.inFluids = { ...b.ca.inf };
                if (typeof b.ca.it === 'number') nb.inTemp = b.ca.it;
                if (typeof b.ca.t === 'number') nb.temp = b.ca.t;
              }
              if (nb && b.t === 'chamber_ext' && b.ce) {
                if (b.ce.mr) nb.modRole = b.ce.mr;
                if (typeof b.ce.so === 'number') nb.solidOutDir = b.ce.so;
                if (typeof b.ce.go === 'number') nb.gasOutDir = b.ce.go;
                if (typeof b.ce.fi === 'number') nb.fuelInDir = b.ce.fi;
                if (typeof b.ce.som === 'number') nb.solidOutMask = b.ce.som & 15;
                else nb.solidOutMask = (nb.solidOutDir >= 0 && nb.solidOutDir < 4) ? (1 << nb.solidOutDir) : 0;
                if (typeof b.ce.gom === 'number') nb.gasOutMask = b.ce.gom & 15;
                else nb.gasOutMask = (nb.gasOutDir >= 0 && nb.gasOutDir < 4) ? (1 << nb.gasOutDir) : 0;
                if (typeof b.ce.fim === 'number') nb.fuelInMask = b.ce.fim & 15;
                else nb.fuelInMask = (nb.fuelInDir >= 0 && nb.fuelInDir < 4) ? (1 << nb.fuelInDir) : 0;
                if (b.ce.pf && typeof b.ce.pf === 'object') { nb.portFilters = {}; for (let d = 0; d < 4; d++) if (Array.isArray(b.ce.pf[d])) setPortFilterList(nb, d, b.ce.pf[d]); }
                if (typeof b.ce.cm === 'number') nb.closedMask = b.ce.cm & 15;
                const legSf = b.ce.sf, legGf = b.ce.gf;
                if (!b.ce.pf) {
                  if (legSf && legSf !== 'auto' && ITEMS[legSf] && nb.solidOutDir >= 0) setPortFilterList(nb, nb.solidOutDir, [legSf]);
                  if (legGf && legGf !== 'auto' && FLUIDS[legGf] && nb.gasOutDir >= 0) setPortFilterList(nb, nb.gasOutDir, [legGf]);
                }
                nb.solidFilter = 'auto';
                nb.gasFilter = 'auto';
              }
              if (nb && b.t === 'cell' && b.cl) {
                if (Array.isArray(b.cl.an)) nb.anode = b.cl.an.slice(0, 12).filter(t => !!ITEMS[t]).map(t => ({ type: t, temp: AMBIENT_TEMP }));
                if (Array.isArray(b.cl.ca)) nb.cathode = b.cl.ca.slice(0, 12).filter(t => !!ITEMS[t]).map(t => ({ type: t, temp: AMBIENT_TEMP }));
                if (b.cl.el && typeof b.cl.el === 'object') nb.electrolyte = { ...b.cl.el };
                if (b.cl.gi && typeof b.cl.gi === 'object') nb.gasIn = { ...b.cl.gi };
                if (b.cl.go && typeof b.cl.go === 'object') nb.gasOutBuf = { ...b.cl.go };
                if (b.cl.lo && typeof b.cl.lo === 'object') nb.liqOutBuf = { ...b.cl.lo };
                if (typeof b.cl.t === 'number') nb.temp = b.cl.t;
                if (typeof b.cl.cm === 'number') nb.closedMask = b.cl.cm & 15;
                if (b.cl.md) nb.cellMode = b.cl.md;
                if (typeof b.cl.pr === 'number') nb.pbRxnProg = Math.max(0, Math.min(0.9999, b.cl.pr));
                if (typeof b.cl.pc === 'number') nb.pbChargeProg = Math.max(0, Math.min(0.9999, b.cl.pc));
                if (typeof b.cl.ic === 'number') nb.ironConsFrac = Math.max(0, Math.min(0.9999, b.cl.ic));
              }
              if (nb && b.t === 'tank_ext' && b.te) {
                if (b.te.mr) nb.modRole = b.te.mr;
                if (typeof b.te.tm === 'number') nb.topPortMask = b.te.tm & 15;
                if (typeof b.te.cm === 'number') nb.closedMask = b.te.cm & 15;
                if (b.te.pf && typeof b.te.pf === 'object') { nb.portFilters = {}; for (let d = 0; d < 4; d++) if (Array.isArray(b.te.pf[d])) setPortFilterList(nb, d, b.te.pf[d]); }
              }
              if (nb && b.t === 'gas_sep' && b.gs) {
                if (b.gs.tg && FLUIDS[b.gs.tg]) nb.targetGas = b.gs.tg;
                if (typeof b.gs.po === 'number') nb.pureOutDir = b.gs.po;
                if (typeof b.gs.wo === 'number') nb.wasteOutDir = b.gs.wo;
                if (typeof b.gs.cm === 'number') nb.closedMask = b.gs.cm & 15;
                if (typeof b.gs.om === 'number') {
                  nb.outMask = b.gs.om & 15;
                } else {
                  let om = 0;
                  if (nb.pureOutDir >= 0 && nb.pureOutDir < 4) om |= (1 << nb.pureOutDir);
                  if (nb.wasteOutDir >= 0 && nb.wasteOutDir < 4) om |= (1 << nb.wasteOutDir);
                  nb.outMask = om & 15;
                }
                nb.portFilters = {};
                if (b.gs.pf && typeof b.gs.pf === 'object') {
                  for (let d = 0; d < 4; d++) if (Array.isArray(b.gs.pf[d])) setPortFilterList(nb, d, b.gs.pf[d].filter(k => FLUIDS[k]?.kind === 'gas'));
                } else if (nb.targetGas && FLUIDS[nb.targetGas]?.kind === 'gas' && nb.pureOutDir >= 0 && nb.pureOutDir < 4) {
                  setPortFilterList(nb, nb.pureOutDir, [nb.targetGas]);
                }
              }
              if (nb && b.t === 'electrolyzer' && b.el) {
                if (typeof b.el.ho === 'number') nb.h2OutDir = b.el.ho;
                if (typeof b.el.oo === 'number') nb.o2OutDir = b.el.oo;
                if (typeof b.el.cm === 'number') nb.closedMask = b.el.cm & 15;
              }
              if (nb && isFluidContainer(b.t) && b.fl) {
                if (b.t === 'valve' && typeof b.fl.o === 'number') nb.open = b.fl.o === 1;
                if (b.t === 'valve' && typeof b.fl.fr === 'number') nb.flowRate = b.fl.fr;
                if (isTank(b.t)) {
                  if (typeof b.fl.vo === 'number') nb.ventOpen = b.fl.vo === 1;
                  if (typeof b.fl.tm === 'number') nb.topPortMask = b.fl.tm & 15;
                  if (typeof b.fl.cm === 'number') nb.closedMask = b.fl.cm & 15;
                  if (b.fl.pf && typeof b.fl.pf === 'object') { nb.portFilters = {}; for (let d = 0; d < 4; d++) if (Array.isArray(b.fl.pf[d])) setPortFilterList(nb, d, b.fl.pf[d]); }
                  if (b.fl.ar && CHEMICAL_REACTIONS[b.fl.ar]) {
                    nb.activeRuleId = b.fl.ar;
                    nb.lastRuleId = b.fl.ar;
                    nb.progress = typeof b.fl.pr === 'number' ? Math.max(0, Math.min(0.9999, b.fl.pr)) : 0;
                  }
                  if (Array.isArray(b.fl.sl)) {
                    nb.solids = b.fl.sl.slice(0, 48).filter(s => s && ITEMS[s.t]).map(s => ({ type: s.t, temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP, mat: s.mt || null }));
                  }
                  if (Array.isArray(b.fl.oQ)) {
                    nb.outputQueue = b.fl.oQ.slice(0, 12).filter(s => s && ITEMS[s.t]).map(s => ({ type: s.t, temp: typeof s.c === 'number' ? s.c : AMBIENT_TEMP, mat: s.mt || null }));
                  }
                }
                if (b.fl.fm && typeof b.fl.fm === 'object') {
                  for (const [fk, fv] of Object.entries(b.fl.fm)) {
                    if (FLUIDS[fk] && Number(fv) > 0) nb.fluids[fk] = Number(fv);
                  }
                } else if (b.fl.f && FLUIDS[b.fl.f]) {
                  nb.fluids[b.fl.f] = Number(b.fl.v) || 0;
                }
                nb.temp = typeof b.fl.c === 'number' ? b.fl.c : 25;
                syncLegacyFluidFields(nb);
              }
              grid[b.y][b.x] = nb;
            }
          }
          recomputePowerGrid();
          return true;
        } catch (e) {
          return false;
        }
      }

      // ===== Compact Binary + Deflate + Base64URL Save Codec =====
      const BTYPE_LIST = ['belt', 'miner', 'smelter', 'assembler', 'splitter', 'solar', 'coal_gen', 'relay', 'terminal', 'merger', 'storage', 'pump', 'pipe', 'valve', 'tank', 'hp_pipe', 'hp_tank', 'compressor', 'regulator', 'gas_sep', 'vent', 'intake', 'heat_exchanger', 'turbine', 'electrolyzer', 'steam_trap', 'chamber_ext', 'hydro_turbine', 'furnace', 'bridge', 'tank_ext', 'insulated_pipe', 'caster', 'cell', 'heat_pipe', 'insulated_belt', 'packer', 'bottler'];
      const FLUID_LIST = ['water', 'co', 'co2', 'steam', 'o2', 'h2', 'so2', 'molten_iron', 'molten_copper', 'molten_feo', 'h2so4', 'molten_lead', 'ch3oh'];
      const RECIPE_LIST = ['circuit', 'gear', 'core'];
      const ITEM_LIST = ['iron_ore', 'copper_ore', 'iron_ingot', 'copper_ingot', 'gear', 'circuit', 'core', 'coal', 'feo', 'galena_ore', 'lead_ingot', 'pbo2', 'pbso4', 'package', 'canister'];

      class BitWriter {
        constructor() { this.bytes = []; this.cur = 0; this.bits = 0; }
        write(val, n) {
          for (let i = n - 1; i >= 0; i--) {
            this.cur = (this.cur << 1) | ((val >>> i) & 1);
            this.bits++;
            if (this.bits === 8) { this.bytes.push(this.cur); this.cur = 0; this.bits = 0; }
          }
        }
        writeVarUint(v) {
          v = Math.max(0, Math.floor(v));
          while (v >= 0x80) {
            this.write((v & 0x7f) | 0x80, 8);
            v = Math.floor(v / 128);
          }
          this.write(v & 0x7f, 8);
        }
        finish() {
          if (this.bits > 0) this.bytes.push(this.cur << (8 - this.bits));
          return new Uint8Array(this.bytes);
        }
      }

      class BitReader {
        constructor(u8) { this.u8 = u8; this.pos = 0; this.bitPos = 0; }
        read(n) {
          let val = 0;
          for (let i = 0; i < n; i++) {
            if (this.pos >= this.u8.length) throw new Error('EOF');
            const bit = (this.u8[this.pos] >>> (7 - this.bitPos)) & 1;
            val = (val << 1) | bit;
            this.bitPos++;
            if (this.bitPos === 8) { this.bitPos = 0; this.pos++; }
          }
          return val;
        }
        readVarUint() {
          let res = 0, mult = 1;
          for (let i = 0; i < 6; i++) {
            const b = this.read(8);
            res += (b & 0x7f) * mult;
            if ((b & 0x80) === 0) return res;
            mult *= 128;
          }
          throw new Error('BAD_VARINT');
        }
      }

      function crc8(u8) {
        let c = 0;
        for (let i = 0; i < u8.length; i++) {
          c ^= u8[i];
          for (let b = 0; b < 8; b++) {
            c = (c & 0x80) ? (((c << 1) ^ 0x07) & 0xff) : ((c << 1) & 0xff);
          }
        }
        return c;
      }

      function toBase64Url(u8) {
        let bin = '';
        for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      }

      function fromBase64Url(str) {
        const clean = str.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
        const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
        const bin = atob(clean + pad);
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        return u8;
      }

      async function deflateRaw(u8) {
        if (typeof CompressionStream === 'undefined') return null;
        try {
          const cs = new CompressionStream('deflate-raw');
          const writer = cs.writable.getWriter();
          writer.write(u8);
          writer.close();
          const buf = await new Response(cs.readable).arrayBuffer();
          return new Uint8Array(buf);
        } catch (_) {
          return null;
        }
      }

      async function inflateRaw(u8) {
        if (typeof DecompressionStream === 'undefined') throw new Error('NO_DECOMPRESS');
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(u8);
        writer.close();
        const buf = await new Response(ds.readable).arrayBuffer();
        return new Uint8Array(buf);
      }

      async function encodeSaveString() {
        const bw = new BitWriter();
        bw.writeVarUint(GAME_VERSION);

        const seedBytes = new TextEncoder().encode(mapSeed);
        bw.writeVarUint(seedBytes.length);
        for (let i = 0; i < seedBytes.length; i++) bw.write(seedBytes[i], 8);

        bw.writeVarUint(coins);
        bw.writeVarUint(orderIndex);
        bw.writeVarUint(orderProgress);
        bw.write(placeDir & 3, 2);
        bw.write(speedMult === 2 ? 1 : 0, 1);
        bw.write(creativeMode ? 1 : 0, 1);

        const list = [];
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (b) list.push({ pos: y * COLS + x, b });
          }
        }

        // Build deduplicated composition palette (compPalette) across all solid entities in the world
        const compPalette = [];
        const compPaletteMap = new Map();
        const registerMatComp = (mat) => {
          if (!mat) return -1;
          if (mat.kind === 'package' && Array.isArray(mat.items)) {
            for (const it of mat.items) if (it && it.mat) registerMatComp(it.mat);
            return -1;
          }
          if (!mat.comp) return -1;
          const norm = normalizeComp(mat.comp);
          const sig = compSignature(norm);
          if (compPaletteMap.has(sig)) return compPaletteMap.get(sig);
          const idx = compPalette.length;
          compPalette.push(norm);
          compPaletteMap.set(sig, idx);
          return idx;
        };
        for (const { b } of list) {
          if ((isBeltType(b.type) || b.type === 'splitter') && b.item && b.item.mat) registerMatComp(b.item.mat);
          else if (b.type === 'storage') {
            for (const it of (b.items || [])) if (it && typeof it === 'object' && it.mat) registerMatComp(it.mat);
          } else if (b.type === 'merger') {
            for (const sd of ['L', 'C', 'R']) if (b.inSlots[sd] && b.inSlots[sd].mat) registerMatComp(b.inSlots[sd].mat);
            for (const q of (b.syncQueue || [])) if (q && typeof q === 'object' && q.mat) registerMatComp(q.mat);
          } else if (isTank(b.type) || isThermalChamber(b.type)) {
            for (const s of (b.solids || [])) if (s && s.mat) registerMatComp(s.mat);
            for (const s of (b.outputQueue || [])) if (s && s.mat) registerMatComp(s.mat);
          } else if (b.type === 'caster') {
            if (b.activeMat) registerMatComp(b.activeMat);
            if (b.outputMat) registerMatComp(b.outputMat);
          } else if (b.type === 'packer') {
            for (const s of (b.buf || [])) if (s && s.mat) registerMatComp(s.mat);
            for (const s of (b.outQueue || [])) if (s && s.mat) registerMatComp(s.mat);
          } else if (b.type === 'bottler') {
            for (const s of (b.outQueue || [])) if (s && s.mat) registerMatComp(s.mat);
          }
        }

        // Write compPalette header
        bw.writeVarUint(compPalette.length);
        for (const comp of compPalette) {
          const ents = Object.entries(comp).filter(([k, v]) => v > 0.001 && SUBSTANCE_LIST.indexOf(k) >= 0);
          bw.writeVarUint(ents.length);
          for (const [k, v] of ents) {
            bw.writeVarUint(SUBSTANCE_LIST.indexOf(k));
            bw.write(Math.max(1, Math.min(100, Math.round(v * 100))), 7);
          }
        }

        const TEMP_ENC_OFFSET = 274; // Covers -273°C (0 K) .. +3821°C in 12 bits
        const writeTempCompact = (t) => {
          const clamped = Math.max(-TEMP_ENC_OFFSET, Math.min(4095 - TEMP_ENC_OFFSET, Math.round(typeof t === 'number' ? t : AMBIENT_TEMP)));
          if (clamped === AMBIENT_TEMP) {
            bw.write(0, 1);
          } else {
            bw.write(1, 1);
            bw.write(clamped + TEMP_ENC_OFFSET, 12);
          }
        };
        const writePortFiltersCompact = (b) => {
          let mask = 0;
          for (let d = 0; d < 4; d++) {
            if (getPortFilterList(b, d).length > 0) mask |= (1 << d);
          }
          bw.write(mask, 4);
          for (let d = 0; d < 4; d++) {
            if ((mask & (1 << d)) === 0) continue;
            const flt = getPortFilterList(b, d);
            bw.writeVarUint(flt.length);
            for (const k of flt) {
              const iIdx = ITEM_LIST.indexOf(k);
              if (iIdx >= 0) {
                bw.write(0, 1);
                bw.writeVarUint(iIdx);
              } else {
                const fIdx = FLUID_LIST.indexOf(k);
                bw.write(1, 1);
                bw.writeVarUint(Math.max(0, fIdx));
              }
            }
          }
        };
        const writeActiveRuleCompact = (b) => {
          const rIdx = b.activeRuleId ? (EMERGENT_RULES.findIndex(r => r.id === b.activeRuleId) + 1) : 0;
          bw.writeVarUint(rIdx);
          if (rIdx > 0) bw.writeVarUint(Math.max(0, Math.min(999, Math.round((b.progress || 0) * 1000))));
        };
        const writeFluidBufCompact = (map, scale = 100) => {
          const entries = Object.entries(map || {}).filter(([k, v]) => v > 0.005 && FLUID_LIST.indexOf(k) >= 0).slice(0, 15);
          bw.write(entries.length, 4);
          for (const [k, v] of entries) {
            bw.writeVarUint(FLUID_LIST.indexOf(k));
            bw.writeVarUint(Math.max(0, Math.round(v * scale)));
          }
        };
        const writeMatCompact = (mat) => {
          if (!mat) { bw.write(0, 2); return; }
          if (mat.kind === 'canister') {
            bw.write(2, 2);
            bw.write(mat.fluidKind === 'gas' ? 1 : 0, 1);
            writeTempCompact(mat.temp);
            writeFluidBufCompact(mat.fluids, 100);
            return;
          }
          if (mat.kind === 'package' && Array.isArray(mat.items)) {
            const arr = mat.items.slice(0, PACKER_MAX_ITEMS);
            bw.write(3, 2);
            bw.writeVarUint(arr.length);
            for (const it of arr) {
              const idx = Math.max(0, ITEM_LIST.indexOf(it.type));
              bw.write(idx, 4);
              writeTempCompact(it.temp);
              writeMatCompact(it.mat && it.mat.kind === 'package' ? null : it.mat);
            }
            return;
          }
          if (!mat.comp) { bw.write(0, 2); return; }
          const pIdx = registerMatComp(mat);
          if (pIdx < 0) { bw.write(0, 2); return; }
          const fIdx = Math.max(0, FORM_LIST.indexOf(mat.form || 'gear'));
          bw.write(1, 2);
          bw.writeVarUint(fIdx);
          bw.writeVarUint(pIdx);
        };

        bw.writeVarUint(list.length);
        for (const { pos, b } of list) {
          const tIdx = BTYPE_LIST.indexOf(b.type);
          bw.write(pos, 12);
          bw.write(tIdx, 6);
          bw.write(b.dir & 3, 2);

          if (isBeltType(b.type) || b.type === 'splitter') {
            const iIdx = b.item ? (ITEM_LIST.indexOf(b.item.type) + 1) : 0;
            bw.write(iIdx, 4);
            if (iIdx > 0) {
              writeTempCompact(b.item.temp);
              writeMatCompact(b.item.mat);
              const mpPct = Math.max(0, Math.min(100, Math.round((b.item.meltProg || 0) * 100)));
              if (mpPct > 0) {
                bw.write(1, 1);
                bw.write(mpPct, 7);
              } else {
                bw.write(0, 1);
              }
            }
            if (b.type === 'splitter') bw.write((b.rr || 0) % 3, 2);
          } else if (b.type === 'storage') {
            bw.write(b.outPaused ? 1 : 0, 1);
            bw.write((typeof b.outMask === 'number' ? b.outMask : (1 << (b.dir & 3))) & 15, 4);
            bw.write((b.closedMask || 0) & 15, 4);
            const runs = [];
            for (const it of b.items) {
              const k = storageItemKey(it);
              if (ITEM_LIST.indexOf(k) < 0) continue;
              const tVal = Math.round(storageItemTemp(it));
              const mObj = (typeof it === 'object' && it && it.mat) ? it.mat : null;
              const sig = `${k}|${tVal}|${mObj ? (mObj.kind ? JSON.stringify(mObj) : (mObj.comp ? (mObj.form || 'gear') + ':' + compSignature(mObj.comp) : '')) : ''}`;
              const prev = runs.length > 0 ? runs[runs.length - 1] : null;
              if (prev && prev.sig === sig) prev.cnt += 1;
              else runs.push({ sig, k, tVal, mObj, cnt: 1 });
            }
            bw.writeVarUint(runs.length);
            for (const r of runs) {
              bw.write(ITEM_LIST.indexOf(r.k), 4);
              bw.writeVarUint(r.cnt);
              writeTempCompact(r.tVal);
              writeMatCompact(r.mObj);
            }
            writePortFiltersCompact(b);
          } else if (b.type === 'merger') {
            const mIdx = Math.max(0, MERGER_MODES.findIndex(m => m.id === b.mode));
            bw.write(mIdx, 3);
            for (const sd of ['L', 'C', 'R']) {
              const iIdx = b.inSlots[sd] ? (ITEM_LIST.indexOf(b.inSlots[sd].type) + 1) : 0;
              bw.write(iIdx, 4);
              if (iIdx > 0) {
                writeTempCompact(b.inSlots[sd].temp);
                writeMatCompact(b.inSlots[sd].mat);
              }
            }
            const qList = Array.isArray(b.syncQueue)
              ? b.syncQueue.map(q => (typeof q === 'string' ? { type: q, temp: AMBIENT_TEMP, mat: null } : q))
                  .filter(q => q && ITEM_LIST.indexOf(q.type) >= 0)
                  .slice(0, 7)
              : [];
            bw.write(qList.length, 3);
            for (const q of qList) {
              bw.write(ITEM_LIST.indexOf(q.type) + 1, 4);
              writeTempCompact(q.temp);
              writeMatCompact(q.mat);
            }
          } else if (isFluidContainer(b.type)) {
            if (b.type === 'valve') {
              bw.write(b.open ? 1 : 0, 1);
              bw.write(Math.max(0, Math.min(100, Math.round((b.flowRate ?? 1.0) * 100))), 7);
            }
            writeFluidBufCompact(ensureFluidsMap(b), 10);
            writeTempCompact(b.temp);
            if (isTank(b.type)) {
              bw.write(b.ventOpen ? 1 : 0, 1);
              const tSol = (b.solids || []).slice(0, 256).filter(s => ITEM_LIST.indexOf(s.type) >= 0);
              bw.writeVarUint(tSol.length);
              for (const s of tSol) {
                bw.writeVarUint(ITEM_LIST.indexOf(s.type));
                writeTempCompact(typeof s.temp === 'number' ? s.temp : b.temp);
                writeMatCompact(s.mat);
              }
              bw.write((b.topPortMask || 0) & 15, 4);
              bw.write((b.closedMask || 0) & 15, 4);
              writePortFiltersCompact(b);
              writeActiveRuleCompact(b);
            }
            if (isPipeType(b.type)) {
              bw.write((b.closedMask || 0) & 15, 4);
            }
          } else if (b.type === 'intake') {
            const bmIdx = b.blowMode === 'env' ? 1 : b.blowMode === 'pipe' ? 2 : 0;
            bw.write(bmIdx, 2);
            const rpm = Math.max(INTAKE_MIN_RPM, Math.min(INTAKE_MAX_RPM, Math.round(typeof b.targetRpm === 'number' ? b.targetRpm : INTAKE_BASE_RPM)));
            bw.writeVarUint(rpm);
          } else if (b.type === 'gas_sep') {
            bw.write(getGasSepOutMask(b) & 15, 4);
            bw.write((b.closedMask || 0) & 15, 4);
            writePortFiltersCompact(b);
          } else if (b.type === 'heat_pipe') {
            bw.write((b.closedMask || 0) & 15, 4);
            writeTempCompact(b.temp);
          } else if (b.type === 'heat_exchanger') {
            writeTempCompact(b.temp);
            bw.write((b.closedMask || 0) & 15, 4);
            bw.write((b.fluidClosedMask || 0) & 15, 4);
            writeFluidBufCompact(ensureFluidsMap(b), 10);
          } else if (b.type === 'electrolyzer') {
            bw.write(b.h2OutDir >= 0 ? (b.h2OutDir & 3) : 4, 3);
            bw.write(b.o2OutDir >= 0 ? (b.o2OutDir & 3) : 4, 3);
            bw.write((b.closedMask || 0) & 15, 4);
          } else if (b.type === 'cell') {
            bw.write((b.closedMask || 0) & 15, 4);
            const cmIdx = b.cellMode === 'discharge' ? 1 : b.cellMode === 'charge' ? 2 : 0;
            bw.write(cmIdx, 2);
            writeTempCompact(b.temp ?? AMBIENT_TEMP);
            const anL = (b.anode || []).slice(0, 12).filter(s => ITEM_LIST.indexOf(s.type) >= 0);
            bw.write(anL.length, 4);
            for (const s of anL) bw.write(ITEM_LIST.indexOf(s.type), 4);
            const caL = (b.cathode || []).slice(0, 12).filter(s => ITEM_LIST.indexOf(s.type) >= 0);
            bw.write(caL.length, 4);
            for (const s of caL) bw.write(ITEM_LIST.indexOf(s.type), 4);
            writeFluidBufCompact(b.electrolyte, 100);
            writeFluidBufCompact(b.gasIn, 1);
            bw.writeVarUint(Math.max(0, Math.min(999, Math.round((b.pbRxnProg || 0) * 1000))));
            bw.writeVarUint(Math.max(0, Math.min(999, Math.round((b.pbChargeProg || 0) * 1000))));
            bw.writeVarUint(Math.max(0, Math.min(999, Math.round((b.ironConsFrac || 0) * 1000))));
          } else if (b.type === 'tank_ext') {
            const mrIdx = Math.max(0, TANK_MOD_ROLES.findIndex(m => m.id === (b.modRole || 'cap')));
            bw.write(mrIdx, 2);
            bw.write((b.topPortMask || 0) & 15, 4);
            bw.write((b.closedMask || 0) & 15, 4);
            writePortFiltersCompact(b);
          } else if (b.type === 'chamber_ext') {
            const mrIdx = Math.max(0, CHAMBER_MOD_ROLES.findIndex(m => m.id === (b.modRole || 'port')));
            bw.write(mrIdx, 2);
            bw.write((b.closedMask || 0) & 15, 4);
            bw.write(getChamberSolidOutMask(b), 4);
            bw.write(getChamberGasOutMask(b), 4);
            bw.write(getChamberFuelInMask(b), 4);
            writePortFiltersCompact(b);
          } else if (b.type === 'coal_gen') {
            bw.write(b.burning ? 1 : 0, 1);
            bw.write(Math.min(3, b.fuelQueue.length), 2);
          } else if (b.type === 'miner') {
            bw.write(b.outputItem ? 1 : 0, 1);
          } else if (isThermalChamber(b.type)) {
            bw.write((b.closedMask || 0) & 15, 4);
            bw.write(b.burnEnabled ? 1 : 0, 1);
            bw.writeVarUint(Math.max(0, Math.min(SMELTER_MAX_TEMP_C, Math.round(typeof b.targetTempC === 'number' ? b.targetTempC : 750))));
            bw.writeVarUint(Math.max(0, Math.round((b.backPressBar || 0) * 10)));
            writeTempCompact(b.chamberTemp);
            const sList = (b.solids || []).slice(0, 15).filter(s => ITEM_LIST.indexOf(s.type) >= 0);
            bw.write(sList.length, 4);
            for (const s of sList) {
              bw.write(ITEM_LIST.indexOf(s.type), 4);
              writeTempCompact(s.temp);
              writeMatCompact(s.mat);
            }
            const fList = (b.fuelBuf || []).slice(0, 15).filter(s => ITEM_LIST.indexOf(s.type) >= 0);
            bw.write(fList.length, 4);
            for (const s of fList) bw.write(ITEM_LIST.indexOf(s.type), 4);
            bw.writeVarUint(Math.max(0, Math.round((b.waterInL || 0) * 100)));
            bw.writeVarUint(Math.max(0, Math.round((b.ch3ohInL || 0) * 100)));
            bw.write(getChamberSolidOutMask(b), 4);
            bw.write(getChamberGasOutMask(b), 4);
            bw.write(getChamberFuelInMask(b), 4);
            writePortFiltersCompact(b);
            writeActiveRuleCompact(b);
            writeFluidBufCompact(b.gasesIn, 100);
            writeFluidBufCompact(b.gasOutBuf, 100);
            writeFluidBufCompact(b.liqOutBuf, 100);
            const oqList = (b.outputQueue || []).slice(0, 15).filter(s => s && ITEM_LIST.indexOf(s.type) >= 0);
            bw.write(oqList.length, 4);
            for (const s of oqList) {
              bw.writeVarUint(ITEM_LIST.indexOf(s.type));
              writeTempCompact(typeof s.temp === 'number' ? s.temp : b.chamberTemp);
              writeMatCompact(s.mat);
            }
          } else if (b.type === 'caster') {
            const mdIdx = Math.max(0, CAST_MOLDS.findIndex(m => m.id === (b.mold || 'gear')));
            bw.write(mdIdx, 3);
            writeTempCompact(b.temp);
            writeFluidBufCompact(b.inFluids, 10);
            writeTempCompact(b.inTemp);
            bw.write(b.crafting && b.activeMat ? 1 : 0, 1);
            if (b.crafting && b.activeMat) {
              writeMatCompact(b.activeMat);
              writeTempCompact(b.castTemp);
              bw.writeVarUint(Math.max(0, Math.min(1000, Math.round((b.progress || 0) * 1000))));
            }
            const oIdx = b.outputItem ? (ITEM_LIST.indexOf(b.outputItem) + 1) : 0;
            bw.write(oIdx, 4);
            if (oIdx > 0) {
              writeTempCompact(b.outputTemp);
              writeMatCompact(b.outputMat);
            }
          } else if (b.type === 'assembler') {
            const rIdx = Math.max(0, RECIPE_LIST.indexOf(b.recipe));
            bw.write(rIdx, 2);
            bw.write(b.crafting ? 1 : 0, 1);
            bw.write(b.outputItem ? 1 : 0, 1);
            const rec = ASSEMBLER_RECIPES[b.recipe];
            for (const k of Object.keys(rec.inputs)) {
              bw.write(Math.min(3, b.buffer[k] || 0), 2);
            }
          } else if (b.type === 'packer') {
            bw.write(b.mode === 'unpack' ? 1 : 0, 1);
            bw.write(b.packPolicy === 'timer' ? 1 : 0, 1);
            bw.writeVarUint(Math.max(1, Math.min(60, Math.round((b.packIntervalSec ?? PACKER_DEFAULT_INTERVAL) * 2))));
            bw.write(Math.max(1, Math.min(PACKER_MAX_ITEMS, Math.round(b.packTargetCount ?? PACKER_DEFAULT_COUNT))) - 1, 4);
            bw.writeVarUint(Math.max(0, Math.round((b.packTimer || 0) * 10)));
            const bf = (b.buf || []).slice(0, PACKER_MAX_ITEMS);
            bw.writeVarUint(bf.length);
            for (const it of bf) {
              bw.write(Math.max(0, ITEM_LIST.indexOf(it.type)), 4);
              writeTempCompact(it.temp);
              writeMatCompact(it.mat);
            }
            const oq = (b.outQueue || []).slice(0, PACKER_MAX_ITEMS);
            bw.writeVarUint(oq.length);
            for (const it of oq) {
              bw.write(Math.max(0, ITEM_LIST.indexOf(it.type)), 4);
              writeTempCompact(it.temp);
              writeMatCompact(it.mat);
            }
          } else if (b.type === 'bottler') {
            bw.write(b.mode === 'empty' ? 1 : 0, 1);
            writeTempCompact(b.temp);
            writeFluidBufCompact(ensureFluidsMap(b), 100);
            const oq = (b.outQueue || []).slice(0, 4);
            bw.writeVarUint(oq.length);
            for (const it of oq) {
              bw.write(Math.max(0, ITEM_LIST.indexOf(it.type)), 4);
              writeTempCompact(it.temp);
              writeMatCompact(it.mat);
            }
          }
        }

        const delivEntries = Object.entries(deliveredCounts || {}).filter(([k, v]) => v > 0 && ITEM_LIST.indexOf(k) >= 0);
        bw.write(Math.min(15, delivEntries.length), 4);
        for (const [k, v] of delivEntries.slice(0, 15)) {
          bw.write(ITEM_LIST.indexOf(k), 4);
          bw.writeVarUint(v);
        }
        const delivFluidEntries = Object.entries(deliveredFluids || {}).filter(([k, v]) => v > 0.05 && FLUID_LIST.indexOf(k) >= 0);
        bw.write(Math.min(15, delivFluidEntries.length), 4);
        for (const [k, v] of delivFluidEntries.slice(0, 15)) {
          bw.write(FLUID_LIST.indexOf(k), 4);
          bw.writeVarUint(Math.round(v * 10));
        }
        bw.writeVarUint(stageIndex);
        const stProgEntries = Object.entries(stageProg || {}).filter(([, v]) => typeof v === 'number' && v > 0);
        bw.writeVarUint(stProgEntries.length);
        for (const [pk, pv] of stProgEntries) {
          const kb = new TextEncoder().encode(pk);
          bw.writeVarUint(kb.length);
          for (let j = 0; j < kb.length; j++) bw.write(kb[j], 8);
          bw.writeVarUint(Math.round(pv * 10));
        }
        bw.writeVarUint(activePerks.length);
        for (const pid of activePerks) {
          const pIdx = ENG_PERKS.findIndex(p => p.id === pid);
          bw.writeVarUint(pIdx >= 0 ? pIdx : 0);
        }

        const raw = bw.finish();
        const deflated = await deflateRaw(raw);
        const useDeflate = deflated !== null && deflated.length < raw.length;
        const payload = useDeflate ? deflated : raw;

        // Envelope: [headerByte: bit0=deflate, bits1..7=formatVersion(1)] + payload + [crc8]
        const out = new Uint8Array(1 + payload.length + 1);
        out[0] = ((1 << 1) | (useDeflate ? 1 : 0)) & 0xff;
        out.set(payload, 1);
        out[out.length - 1] = crc8(out.subarray(0, out.length - 1));
        return 'PF' + toBase64Url(out);
      }

      async function decodeAndApplySaveString(rawInput) {
        const trimmed = (rawInput || '').trim().replace(/\s+/g, '');
        if (!trimmed.startsWith('PF') || trimmed.length < 6) {
          throw new Error('存档格式无效（需以 PF 开头）');
        }
        let env;
        try {
          env = fromBase64Url(trimmed.slice(2));
        } catch (_) {
          throw new Error('存档编码损坏，无法解析');
        }
        if (env.length < 3) throw new Error('存档数据不完整');

        const expectedCrc = env[env.length - 1];
        const actualCrc = crc8(env.subarray(0, env.length - 1));
        if (expectedCrc !== actualCrc) {
          throw new Error('存档校验失败，请确认字符串完整无遗漏');
        }

        const header = env[0];
        const fmtVer = header >>> 1;
        const isDeflated = (header & 1) === 1;
        if (fmtVer !== 1) throw new Error('存档格式无效');

        let body = env.subarray(1, env.length - 1);
        if (isDeflated) {
          try {
            body = await inflateRaw(body);
          } catch (_) {
            throw new Error('解压存档失败，当前浏览器不支持或数据损坏');
          }
        }

        const br = new BitReader(body);
        const saveGameVer = br.readVarUint();
        if (saveGameVer !== GAME_VERSION) {
          throw new Error('存档码格式无法识别，请确认存档码有效');
        }

        const seedLen = br.readVarUint();
        if (seedLen > 64) throw new Error('种子长度异常');
        const seedU8 = new Uint8Array(seedLen);
        for (let i = 0; i < seedLen; i++) seedU8[i] = br.read(8);
        const decodedSeed = new TextDecoder().decode(seedU8) || 'F-2026';

        const decodedCoins = br.readVarUint();
        const decodedOrderIndex = br.readVarUint();
        const decodedOrderProgress = br.readVarUint();
        const decodedPlaceDir = br.read(2);
        const decodedSpeed = br.read(1) === 1 ? 2 : 1;
        const decodedCreative = br.read(1) === 1;

        // Read deduplicated compPalette
        const palLen = br.readVarUint();
        const compPalette = [];
        for (let i = 0; i < palLen; i++) {
          const eLen = br.readVarUint();
          const comp = {};
          for (let j = 0; j < eLen; j++) {
            const sIdx = br.readVarUint();
            const pct = br.read(7);
            const sid = SUBSTANCE_LIST[sIdx];
            if (sid && pct > 0) comp[sid] = pct / 100;
          }
          compPalette.push(normalizeComp(comp));
        }

        const TEMP_ENC_OFFSET = 274;
        const readTempCompact = () => br.read(1) === 1 ? (br.read(12) - TEMP_ENC_OFFSET) : AMBIENT_TEMP;
        const readPortFiltersCompact = (b) => {
          const mask = br.read(4);
          b.portFilters = {};
          for (let d = 0; d < 4; d++) {
            if ((mask & (1 << d)) === 0) continue;
            const cnt = br.readVarUint();
            const arr = [];
            for (let j = 0; j < cnt; j++) {
              const isF = br.read(1);
              const idx = br.readVarUint();
              const k = isF ? FLUID_LIST[idx] : ITEM_LIST[idx];
              if (k) arr.push(k);
            }
            if (arr.length > 0) b.portFilters[d] = arr;
          }
        };
        const readActiveRuleCompact = (b) => {
          const rIdx = br.readVarUint();
          if (rIdx > 0 && EMERGENT_RULES[rIdx - 1]) {
            b.activeRuleId = EMERGENT_RULES[rIdx - 1].id;
            b.lastRuleId = b.activeRuleId;
            b.progress = Math.min(0.999, br.readVarUint() / 1000);
          }
        };
        const readFluidBufCompact = (scale = 100) => {
          const out = {};
          const n = br.read(4);
          for (let i = 0; i < n; i++) {
            const fk = FLUID_LIST[br.readVarUint()];
            const val = br.readVarUint() / scale;
            if (fk && val > 0) out[fk] = val;
          }
          return out;
        };
        const readMatCompact = (fallbackForm = 'gear') => {
          const tag = br.read(2);
          if (tag === 0) return null;
          if (tag === 2) {
            const fluidKind = br.read(1) === 1 ? 'gas' : 'liquid';
            const cTemp = readTempCompact();
            const fluids = readFluidBufCompact(100);
            return { kind: 'canister', fluidKind, fluids, temp: cTemp };
          }
          if (tag === 3) {
            const n = Math.min(PACKER_MAX_ITEMS, br.readVarUint());
            const items = [];
            for (let i = 0; i < n; i++) {
              const iKey = ITEM_LIST[br.read(4)] || 'iron_ore';
              const iTemp = readTempCompact();
              const iMat = readMatCompact(iKey);
              items.push({ type: iKey, temp: iTemp, mat: iMat });
            }
            return { kind: 'package', items };
          }
          const fIdx = br.readVarUint();
          const pIdx = br.readVarUint();
          const form = FORM_LIST[fIdx] || fallbackForm;
          const comp = compPalette[pIdx];
          return comp ? evalSolidEntity({ form, comp }) : null;
        };

        const bCount = br.readVarUint();
        if (bCount > COLS * ROWS) throw new Error('建筑数量异常');

        const parsedBuildings = [];
        for (let i = 0; i < bCount; i++) {
          const pos = br.read(12);
          const tIdx = br.read(6);
          const dir = br.read(2);
          const type = BTYPE_LIST[tIdx];
          if (!type || pos >= COLS * ROWS) throw new Error('建筑数据损坏');
          const x = pos % COLS;
          const y = Math.floor(pos / COLS);
          const b = createBuilding(type, dir);

          if (isBeltType(type) || type === 'splitter') {
            const iIdx = br.read(4);
            if (iIdx > 0 && ITEM_LIST[iIdx - 1]) {
              const iTemp = readTempCompact();
              const iMat = readMatCompact(ITEM_LIST[iIdx - 1]);
              const iMeltProg = br.read(1) === 1 ? (br.read(7) / 100) : 0;
              b.item = { type: ITEM_LIST[iIdx - 1], temp: iTemp, mat: iMat, meltProg: iMeltProg, progress: 0.5, fromDir: (dir + 2) % 4, moved: false };
            }
            if (type === 'splitter') b.rr = br.read(2) % 3;
          } else if (type === 'storage') {
            b.outPaused = br.read(1) === 1;
            b.outMask = br.read(4);
            b.closedMask = br.read(4);
            const runCount = br.readVarUint();
            for (let r = 0; r < runCount; r++) {
              const iKey = ITEM_LIST[br.read(4)];
              const cnt = br.readVarUint();
              const tVal = readTempCompact();
              const mObj = readMatCompact(iKey || 'gear');
              if (iKey) {
                for (let k = 0; k < cnt && b.items.length < STORAGE_CAP; k++) {
                  b.items.push({ type: iKey, temp: tVal, mat: mObj });
                }
              }
            }
            readPortFiltersCompact(b);
          } else if (type === 'merger') {
            const mIdx = br.read(3);
            b.mode = (MERGER_MODES[mIdx] && MERGER_MODES[mIdx].id) || 'alt';
            for (const sd of ['L', 'C', 'R']) {
              const iIdx = br.read(4);
              if (iIdx > 0 && ITEM_LIST[iIdx - 1]) {
                const iTemp = readTempCompact();
                const iMat = readMatCompact(ITEM_LIST[iIdx - 1]);
                b.inSlots[sd] = { type: ITEM_LIST[iIdx - 1], temp: iTemp, mat: iMat };
              }
            }
            const qLen = br.read(3);
            for (let q = 0; q < qLen; q++) {
              const iIdx = br.read(4);
              const qTemp = readTempCompact();
              const qMat = readMatCompact(ITEM_LIST[iIdx - 1] || 'gear');
              if (iIdx > 0 && ITEM_LIST[iIdx - 1]) b.syncQueue.push({ type: ITEM_LIST[iIdx - 1], temp: qTemp, mat: qMat });
            }
          } else if (isFluidContainer(type)) {
            if (type === 'valve') {
              b.open = br.read(1) === 1;
              b.flowRate = Math.max(0, Math.min(1, br.read(7) / 100));
            }
            b.fluids = readFluidBufCompact(10);
            b.temp = readTempCompact();
            syncLegacyFluidFields(b);
            if (isTank(type)) {
              b.ventOpen = br.read(1) === 1;
              const sLen = br.readVarUint();
              b.solids = [];
              for (let s = 0; s < sLen; s++) {
                const iKey = ITEM_LIST[br.readVarUint()];
                const sTemp = readTempCompact();
                const sMat = readMatCompact(iKey || 'gear');
                if (iKey) b.solids.push({ type: iKey, temp: sTemp, mat: sMat });
              }
              b.topPortMask = br.read(4);
              b.closedMask = br.read(4);
              readPortFiltersCompact(b);
              readActiveRuleCompact(b);
            }
            if (isPipeType(type)) {
              b.closedMask = br.read(4);
            }
          } else if (type === 'intake') {
            const bmIdx = br.read(2);
            b.blowMode = bmIdx === 1 ? 'env' : bmIdx === 2 ? 'pipe' : 'auto';
            b.targetRpm = Math.max(INTAKE_MIN_RPM, Math.min(INTAKE_MAX_RPM, br.readVarUint()));
            b.speedMult = b.targetRpm / INTAKE_BASE_RPM;
          } else if (type === 'gas_sep') {
            b.outMask = br.read(4);
            b.closedMask = br.read(4);
            readPortFiltersCompact(b);
          } else if (type === 'heat_pipe') {
            b.closedMask = br.read(4);
            b.temp = readTempCompact();
          } else if (type === 'heat_exchanger') {
            b.temp = readTempCompact();
            b.closedMask = br.read(4);
            b.fluidClosedMask = br.read(4);
            b.fluids = readFluidBufCompact(10);
            syncLegacyFluidFields(b);
          } else if (type === 'electrolyzer') {
            const ho = br.read(3);
            const oo = br.read(3);
            b.h2OutDir = ho < 4 ? ho : -1;
            b.o2OutDir = oo < 4 ? oo : -1;
            b.closedMask = br.read(4);
          } else if (type === 'cell') {
            b.closedMask = br.read(4);
            const cmIdx = br.read(2);
            b.cellMode = cmIdx === 1 ? 'discharge' : cmIdx === 2 ? 'charge' : 'auto';
            b.temp = readTempCompact();
            const anL = br.read(4);
            b.anode = [];
            for (let k = 0; k < anL; k++) {
              const ik = ITEM_LIST[br.read(4)];
              if (ik) b.anode.push({ type: ik, temp: b.temp });
            }
            const caL = br.read(4);
            b.cathode = [];
            for (let k = 0; k < caL; k++) {
              const ik = ITEM_LIST[br.read(4)];
              if (ik) b.cathode.push({ type: ik, temp: b.temp });
            }
            b.electrolyte = readFluidBufCompact(100);
            b.gasIn = readFluidBufCompact(1);
            b.pbRxnProg = Math.min(0.999, br.readVarUint() / 1000);
            b.pbChargeProg = Math.min(0.999, br.readVarUint() / 1000);
            b.ironConsFrac = Math.min(0.999, br.readVarUint() / 1000);
          } else if (type === 'tank_ext') {
            const mrIdx = br.read(2);
            b.modRole = (TANK_MOD_ROLES[mrIdx] && TANK_MOD_ROLES[mrIdx].id) || 'cap';
            b.topPortMask = br.read(4);
            b.closedMask = br.read(4);
            readPortFiltersCompact(b);
          } else if (type === 'chamber_ext') {
            const mrIdx = br.read(2);
            b.modRole = (CHAMBER_MOD_ROLES[mrIdx] && CHAMBER_MOD_ROLES[mrIdx].id) || 'port';
            b.closedMask = br.read(4);
            b.solidOutMask = br.read(4);
            b.gasOutMask = br.read(4);
            b.fuelInMask = br.read(4);
            readPortFiltersCompact(b);
            syncLegacyChamberDirs(b);
          } else if (type === 'coal_gen') {
            b.burning = br.read(1) === 1;
            const qCnt = br.read(2);
            b.fuelQueue = new Array(qCnt).fill('coal');
          } else if (type === 'miner') {
            b._hasOut = br.read(1) === 1;
          } else if (isThermalChamber(type)) {
            b.closedMask = br.read(4);
            b.burnEnabled = br.read(1) === 1;
            b.targetTempC = Math.min(SMELTER_MAX_TEMP_C, br.readVarUint());
            b.backPressBar = br.readVarUint() / 10;
            b.chamberTemp = readTempCompact();
            const sLen = br.read(4);
            b.solids = [];
            for (let s = 0; s < sLen; s++) {
              const iKey = ITEM_LIST[br.read(4)];
              const sTemp = readTempCompact();
              const sMat = readMatCompact(iKey || 'gear');
              if (iKey) b.solids.push({ type: iKey, temp: sTemp, mat: sMat });
            }
            const fLen = br.read(4);
            b.fuelBuf = [];
            for (let f = 0; f < fLen; f++) {
              const fKey = ITEM_LIST[br.read(4)];
              if (fKey) b.fuelBuf.push({ type: fKey, temp: AMBIENT_TEMP });
            }
            b.waterInL = br.readVarUint() / 100;
            b.ch3ohInL = br.readVarUint() / 100;
            b.solidOutMask = br.read(4);
            b.gasOutMask = br.read(4);
            b.fuelInMask = br.read(4);
            readPortFiltersCompact(b);
            syncLegacyChamberDirs(b);
            readActiveRuleCompact(b);
            b.gasesIn = readFluidBufCompact(100);
            b.gasOutBuf = readFluidBufCompact(100);
            b.liqOutBuf = readFluidBufCompact(100);
            const oqLen = br.read(4);
            b.outputQueue = [];
            for (let q = 0; q < oqLen; q++) {
              const iKey = ITEM_LIST[br.readVarUint()];
              const qTemp = readTempCompact();
              const qMat = readMatCompact(iKey || 'gear');
              if (iKey) b.outputQueue.push({ type: iKey, temp: qTemp, mat: qMat });
            }
          } else if (type === 'caster') {
            const mdIdx = br.read(3);
            b.mold = (CAST_MOLDS[mdIdx] && CAST_MOLDS[mdIdx].id) || 'gear';
            b.temp = readTempCompact();
            b.inFluids = readFluidBufCompact(10);
            b.inTemp = readTempCompact();
            if (br.read(1) === 1) {
              b.crafting = true;
              b.activeMat = readMatCompact(b.mold);
              b.castTemp = readTempCompact();
              b.progress = Math.min(1, br.readVarUint() / 1000);
            }
            const oIdx = br.read(4);
            if (oIdx > 0 && ITEM_LIST[oIdx - 1]) {
              b.outputItem = ITEM_LIST[oIdx - 1];
              b.outputTemp = readTempCompact();
              b.outputMat = readMatCompact(b.mold);
            }
          } else if (type === 'assembler') {
            const rIdx = br.read(2);
            b.recipe = RECIPE_LIST[rIdx] || 'circuit';
            b.crafting = br.read(1) === 1;
            const hasOut = br.read(1) === 1;
            b.outputItem = hasOut ? b.recipe : null;
            const rec = ASSEMBLER_RECIPES[b.recipe];
            for (const k of Object.keys(rec.inputs)) {
              const cnt = br.read(2);
              if (cnt > 0) b.buffer[k] = cnt;
            }
          } else if (type === 'packer') {
            b.mode = br.read(1) === 1 ? 'unpack' : 'pack';
            b.packPolicy = br.read(1) === 1 ? 'timer' : 'count';
            b.packIntervalSec = Math.max(0.5, br.readVarUint() / 2);
            b.packTargetCount = Math.max(1, Math.min(PACKER_MAX_ITEMS, br.read(4) + 1));
            b.packTimer = br.readVarUint() / 10;
            const bfN = br.readVarUint();
            for (let j = 0; j < bfN; j++) {
              const iKey = ITEM_LIST[br.read(4)];
              const iTemp = readTempCompact();
              const iMat = readMatCompact(iKey || 'gear');
              if (iKey) b.buf.push({ type: iKey, temp: iTemp, mat: iMat, meltProg: 0 });
            }
            const oqN = br.readVarUint();
            for (let j = 0; j < oqN; j++) {
              const iKey = ITEM_LIST[br.read(4)];
              const iTemp = readTempCompact();
              const iMat = readMatCompact(iKey || 'gear');
              if (iKey) b.outQueue.push({ type: iKey, temp: iTemp, mat: iMat, meltProg: 0 });
            }
          } else if (type === 'bottler') {
            b.mode = br.read(1) === 1 ? 'empty' : 'fill';
            b.temp = readTempCompact();
            b.fluids = readFluidBufCompact(100);
            syncLegacyFluidFields(b);
            const oqN = br.readVarUint();
            for (let j = 0; j < oqN; j++) {
              const iKey = ITEM_LIST[br.read(4)];
              const iTemp = readTempCompact();
              const iMat = readMatCompact(iKey || 'canister');
              if (iKey) b.outQueue.push({ type: iKey, temp: iTemp, mat: iMat, meltProg: 0 });
            }
          }
          parsedBuildings.push({ x, y, b });
        }

        // Apply atomically only after full validation succeeds
        generateMapFromSeed(decodedSeed);
        grid = makeEmptyGrid();
        for (const { x, y, b } of parsedBuildings) {
          if (inBounds(x, y) && !isHub(x, y) && (!getObstacle(x, y) || (b.type === 'pump' && getObstacle(x, y) === 'water'))) {
            if (b.type === 'miner' && b._hasOut) {
              const ore = getOre(x, y);
              if (ore) b.outputItem = ore;
              delete b._hasOut;
            }
            grid[y][x] = b;
          }
        }
        coins = decodedCoins;
        orderIndex = decodedOrderIndex;
        orderProgress = decodedOrderProgress;
        currentOrder = getOrderSpec(orderIndex);
        const decodedDelivered = {};
        const dCnt = br.read(4);
        for (let i = 0; i < dCnt; i++) {
          const iIdx = br.read(4);
          const cnt = br.readVarUint();
          if (ITEM_LIST[iIdx] && cnt > 0) decodedDelivered[ITEM_LIST[iIdx]] = cnt;
        }
        const decodedDeliveredFluids = {};
        const dfCnt = br.read(4);
        for (let i = 0; i < dfCnt; i++) {
          const fIdx = br.read(4);
          const volX10 = br.readVarUint();
          if (FLUID_LIST[fIdx] && volX10 > 0) decodedDeliveredFluids[FLUID_LIST[fIdx]] = volX10 / 10;
        }
        placeDir = decodedPlaceDir;
        speedMult = decodedSpeed;
        creativeMode = decodedCreative;
        selectedCell = null;
        selectedTerrain = null;
        deliveredCounts = decodedDelivered;
        deliveredFluids = decodedDeliveredFluids;
        hubFluidCoinFrac = 0;
        stageIndex = br.readVarUint();
        const spCnt = br.readVarUint();
        stageProg = {};
        for (let i = 0; i < spCnt; i++) {
          const kLen = br.readVarUint();
          const kb = new Uint8Array(kLen);
          for (let j = 0; j < kLen; j++) kb[j] = br.read(8);
          const pk = new TextDecoder().decode(kb);
          const pv = br.readVarUint() / 10;
          if (pk) stageProg[pk] = pv;
        }
        activePerks = [];
        pendingPerkChoices = [];
        freeContracts = [];
        selectedContractIdx = 0;
        const pkCnt = br.readVarUint();
        for (let i = 0; i < pkCnt; i++) {
          const pIdx = br.readVarUint();
          if (ENG_PERKS[pIdx] && !activePerks.includes(ENG_PERKS[pIdx].id)) activePerks.push(ENG_PERKS[pIdx].id);
        }
        if (stageIndex >= MAIN_STAGES.length) ensureFreeContracts();
        incomeLog = [];
        particles = [];
        recomputePowerGrid();
        centerCamera(1);
        saveGame();
        updateHUD();
        updateInspector();
        render();
        return { version: saveGameVer, seed: mapSeed, count: parsedBuildings.length };
      }
