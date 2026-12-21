      function createBuilding(type, dir, recipe = 'circuit') {
        const stats = { activeSec: 0, totalSec: 0, stateTag: '待机', powerRatio: 1, powered: false, netId: -1 };
        if (type === 'belt' || type === 'insulated_belt') {
          return { type, dir, item: null, ...stats };
        }
        if (type === 'miner') {
          return { type: 'miner', dir, timer: 0, outputItem: null, ...stats };
        }
        if (type === 'smelter' || type === 'furnace') {
          return {
            type,
            dir,
            solidOutDir: dir,
            gasOutDir: (dir + 1) % 4,
            fuelInDir: -1,
            solidOutMask: (1 << (dir & 3)),
            gasOutMask: (1 << ((dir + 1) % 4)),
            fuelInMask: 0,
            portFilters: {},
            fuelBuf: [],
            activeFuelId: null,
            targetTempC: type === 'smelter' ? 750 : 0,
            backPressBar: 0,
            burnEnabled: true,
            burnTimer: 0,
            chamberTemp: AMBIENT_TEMP,
            chamberPress: 0,
            solids: [],         // [{ type, temp }], dynamic cap
            gasesIn: {},        // { o2, co, co2, steam, h2 } in SL
            waterInL: 0,
            gasOutBuf: {},
            liqOutBuf: {},
            gasOutTemp: AMBIENT_TEMP,
            progress: 0,
            activeRuleId: null,
            lastRuleId: null,
            outputItem: null,
            outputQueue: [],
            solidFilter: 'auto',
            gasFilter: 'auto',
            pendingRuleId: null,
            portWarn: '',
            outputTemp: AMBIENT_TEMP,
            ...stats
          };
        }
        if (type === 'tank_ext') {
          return {
            type: 'tank_ext',
            dir: 0,
            modRole: 'cap', // 'cap' | 'insulate' | 'stir'
            topPortMask: 0,
            closedMask: 0,
            portFilters: {},
            ...stats
          };
        }
        if (type === 'chamber_ext') {
          return {
            type: 'chamber_ext',
            dir: 0,
            modRole: 'port', // 'port' | 'catalyst' | 'insulate'
            solidOutDir: -1,
            gasOutDir: -1,
            fuelInDir: -1,
            solidOutMask: 0,
            gasOutMask: 0,
            fuelInMask: 0,
            portFilters: {},
            solidFilter: 'auto',
            gasFilter: 'auto',
            ...stats
          };
        }
        if (type === 'intake') {
          return { type: 'intake', dir, blowMode: 'auto', speedMult: 1, targetRpm: INTAKE_BASE_RPM, actualRpm: 0, lastFlowSLs: 0, blowingEnv: false, ...stats };
        }
        if (type === 'assembler') {
          return { type: 'assembler', dir, recipe, buffer: {}, bufferTemps: {}, progress: 0, crafting: false, outputItem: null, outputTemp: AMBIENT_TEMP, ...stats };
        }
        if (type === 'bridge') {
          return { type: 'bridge', dir: 0, nsPulse: 0, ewPulse: 0, nsColor: null, ewColor: null, ...stats };
        }
        if (type === 'splitter') {
          return { type: 'splitter', dir, item: null, rr: 0, ...stats };
        }
        if (type === 'merger') {
          return { type: 'merger', dir, mode: 'alternate', inSlots: { L: null, C: null, R: null }, rr: 0, syncQueue: [], ...stats };
        }
        if (type === 'packer') {
          return {
            type: 'packer',
            dir,
            mode: 'pack',
            packPolicy: 'count',
            packIntervalSec: PACKER_DEFAULT_INTERVAL,
            packTargetCount: PACKER_DEFAULT_COUNT,
            packTimer: 0,
            buf: [],
            outQueue: [],
            ...stats
          };
        }
        if (type === 'bottler') {
          return {
            type: 'bottler',
            dir,
            mode: 'fill',
            fluids: {},
            fluidType: null,
            volL: 0,
            temp: AMBIENT_TEMP,
            outQueue: [],
            ...stats
          };
        }
        if (type === 'storage') {
          return { type: 'storage', dir, outMask: (1 << (dir & 3)), rr: 0, items: [], outTimer: 0, outPaused: false, portFilters: {}, ...stats };
        }
        if (type === 'pump') {
          return { type: 'pump', dir, ...stats };
        }
        if (type === 'pipe' || type === 'insulated_pipe' || type === 'hp_pipe') {
          return { type, dir: 0, fluids: {}, fluidType: null, volL: 0, temp: 25, pressure: 0, lastFlowLS: 0, ...stats };
        }
        if (type === 'caster') {
          return { type: 'caster', dir, mold: 'gear', temp: AMBIENT_TEMP, inFluids: {}, inTemp: AMBIENT_TEMP, castTemp: AMBIENT_TEMP, crafting: false, progress: 0, activeMat: null, outputItem: null, outputTemp: AMBIENT_TEMP, outputMat: null, ...stats };
        }
        if (type === 'valve') {
          return { type: 'valve', dir, open: true, flowRate: 1.0, fluids: {}, fluidType: null, volL: 0, temp: 25, pressure: 0, lastFlowLS: 0, ...stats };
        }
        if (type === 'steam_trap') {
          return { type: 'steam_trap', dir, draining: false, lastDrainLS: 0, ...stats };
        }
        if (type === 'tank' || type === 'hp_tank') {
          return {
            type,
            dir: 0,
            fluids: {},
            fluidType: null,
            volL: 0,
            solids: [],
            outputQueue: [],
            topPortMask: 0,
            closedMask: 0,
            portFilters: {},
            gasMix: 0,
            gasPress: 0,
            liqHead: 0,
            ventOpen: false,
            ventingNow: false,
            activeRuleId: null,
            lastRuleId: null,
            progress: 0,
            boilingNow: false,
            temp: 25,
            pressure: 0,
            lastFlowLS: 0,
            ...stats
          };
        }
        if (type === 'compressor') {
          return { type: 'compressor', dir, ...stats };
        }
        if (type === 'regulator') {
          return { type: 'regulator', dir, genKW: 0, ...stats };
        }
        if (type === 'gas_sep') {
          const pDir = dir;
          const wDir = (dir + 1) % 4;
          return {
            type: 'gas_sep',
            dir,
            targetGas: 'co',
            pureOutDir: pDir,
            wasteOutDir: wDir,
            outMask: (1 << pDir) | (1 << wDir),
            portFilters: { [pDir]: ['co'] },
            ...stats
          };
        }
        if (type === 'electrolyzer') {
          return {
            type: 'electrolyzer',
            dir,
            h2OutDir: dir,
            o2OutDir: (dir + 1) % 4,
            waterInL: 0,
            working: false,
            ...stats
          };
        }
        if (type === 'vent') {
          return { type: 'vent', dir: 0, venting: false, ventRate: 0, ...stats };
        }
        if (type === 'heat_pipe') {
          return { type: 'heat_pipe', dir: 0, temp: AMBIENT_TEMP, lastTransferKW: 0, heatFlowDir: -1, closedMask: 0, ...stats };
        }
        if (type === 'heat_exchanger') {
          return { type: 'heat_exchanger', dir: 0, temp: AMBIENT_TEMP, fluids: {}, fluidType: null, volL: 0, pressure: 0, lastFlowLS: 0, lastTransferKW: 0, closedMask: 0, fluidClosedMask: 0, ...stats };
        }
        if (type === 'turbine') {
          return { type: 'turbine', dir, genKW: 0, lastInTemp: AMBIENT_TEMP, ...stats };
        }
        if (type === 'hydro_turbine') {
          return { type: 'hydro_turbine', dir, genKW: 0, lastInPress: 0, ...stats };
        }
        if (type === 'cell') {
          return {
            type: 'cell', dir,
            anode: [], cathode: [],
            electrolyte: {}, gasIn: {},
            gasOutBuf: {}, liqOutBuf: {},
            temp: AMBIENT_TEMP,
            genKW: 0, smoothKW: 0,
            chargeKW: 0, smoothChargeKW: 0,
            cellMode: 'auto',
            activeSystemId: null, voltageV: 0,
            socPct: 0,
            ironConsFrac: 0,
            pbRxnProg: 0,
            pbChargeProg: 0,
            closedMask: 0,
            ...stats
          };
        }
        if (type === 'solar') {
          return { type: 'solar', dir: 0, ...stats };
        }
        if (type === 'coal_gen') {
          return { type: 'coal_gen', dir: 0, fuelQueue: [], burnTimer: 0, burning: false, ...stats };
        }
        if (type === 'relay') {
          return { type: 'relay', dir: 0, ...stats };
        }
        if (type === 'terminal') {
          return { type: 'terminal', dir: 0, ...stats };
        }
        return null;
      }

      function isThermalChamber(type) {
        return type === 'smelter' || type === 'furnace';
      }

      function isPowerFacility(type) {
        return type === 'solar' || type === 'coal_gen' || type === 'turbine' || type === 'hydro_turbine' || type === 'cell' || type === 'regulator' || type === 'relay' || type === 'terminal';
      }

      function isConsumerMachine(type) {
        return (POWER_DEMAND[type] || 0) > 0;
      }

      function getBuildingPowerDemand(b) {
        if (!b) return 0;
        const base = POWER_DEMAND[b.type] || 0;
        if (b.type === 'intake') {
          const sp = typeof b.targetRpm === 'number' ? (b.targetRpm / INTAKE_BASE_RPM) : (typeof b.speedMult === 'number' ? b.speedMult : 1);
          return Math.max(3, Math.round(base * Math.pow(Math.max(0.2, sp), 1.35)));
        }
        return base;
      }

      function hasAdjacentChamber(x, y) {
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          if (!inBounds(nx, ny)) continue;
          const nb = grid[ny][nx];
          if (nb && (isThermalChamber(nb.type) || nb.type === 'chamber_ext')) return true;
        }
        return false;
      }

      function getAdjacentChamberHosts(x, y, onlyViaExt = false) {
        const hosts = new Set();
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          if (!inBounds(nx, ny)) continue;
          const nb = grid[ny][nx];
          if (!nb) continue;
          if (onlyViaExt && nb.type !== 'chamber_ext') continue;
          if (isThermalChamber(nb.type)) {
            hosts.add(keyOf(nx, ny));
          } else if (nb.type === 'chamber_ext') {
            const h = getChamberHost(nx, ny);
            if (h) hosts.add(keyOf(h.x, h.y));
          }
        }
        return hosts;
      }

      function getChamberExtensions(sx, sy) {
        const exts = [];
        const visited = new Set([keyOf(sx, sy)]);
        const q = [{ x: sx, y: sy }];
        let head = 0;
        while (head < q.length) {
          const cur = q[head++];
          for (let d = 0; d < 4; d++) {
            const nx = cur.x + DX[d], ny = cur.y + DY[d];
            if (!inBounds(nx, ny)) continue;
            const k = keyOf(nx, ny);
            if (visited.has(k)) continue;
            const nb = grid[ny][nx];
            if (nb && nb.type === 'chamber_ext') {
              visited.add(k);
              exts.push({ x: nx, y: ny, b: nb });
              q.push({ x: nx, y: ny });
            }
          }
        }
        return exts;
      }

      function getChamberHost(startX, startY) {
        if (!inBounds(startX, startY)) return null;
        const startB = grid[startY][startX];
        if (!startB) return null;
        if (isThermalChamber(startB.type)) return { x: startX, y: startY, b: startB };
        if (startB.type !== 'chamber_ext') return null;
        const visited = new Set([keyOf(startX, startY)]);
        const q = [{ x: startX, y: startY }];
        let head = 0;
        while (head < q.length) {
          const cur = q[head++];
          for (let d = 0; d < 4; d++) {
            const nx = cur.x + DX[d], ny = cur.y + DY[d];
            if (!inBounds(nx, ny)) continue;
            const k = keyOf(nx, ny);
            if (visited.has(k)) continue;
            const nb = grid[ny][nx];
            if (!nb) continue;
            if (isThermalChamber(nb.type)) return { x: nx, y: ny, b: nb };
            if (nb.type === 'chamber_ext') {
              visited.add(k);
              q.push({ x: nx, y: ny });
            }
          }
        }
        return null;
      }

      function getChamberStats(sx, sy) {
        const exts = getChamberExtensions(sx, sy);
        let portCnt = 0, catCnt = 0, insCnt = 0;
        for (const e of exts) {
          if (e.b.modRole === 'catalyst') catCnt++;
          else if (e.b.modRole === 'insulate') insCnt++;
          else portCnt++;
        }
        const geoVolL = CHAMBER_BASE_VOL_L + exts.length * CHAMBER_EXT_VOL_L;
        const maxBar = 10 + insCnt * 5 + (hasPerk('hp_casing') ? 5 : 0);
        return {
          exts,
          extCount: exts.length,
          solidCap: 4 + exts.length * 2 + portCnt * 2,
          gasInCap: 2400 + exts.length * 1200,
          // Scale gas buffer ceiling with real Ideal Gas Law capacity at maxBar so pressurized boilers can reach 15bar+ without false '气口堵塞'
          gasOutBlock: Math.round(geoVolL * (maxBar + 1) * 0.85),
          geoVolL,
          maxBar,
          tempReduction: Math.min(200, catCnt * 80),
          speedMult: (1 + Math.min(1.5, catCnt * 0.35)) * (hasPerk('catalyst_bed') ? 1.3 : 1.0),
          coolMult: Math.pow(0.5, insCnt)
        };
      }

      function getChamberSolidOutMask(b) {
        if (!b) return 0;
        if (typeof b.solidOutMask === 'number') return b.solidOutMask & 15;
        const sd = isThermalChamber(b.type) ? (typeof b.solidOutDir === 'number' ? b.solidOutDir : b.dir) : (typeof b.solidOutDir === 'number' ? b.solidOutDir : -1);
        return (sd >= 0 && sd < 4) ? (1 << sd) : 0;
      }
      function getChamberGasOutMask(b) {
        if (!b) return 0;
        if (typeof b.gasOutMask === 'number') return b.gasOutMask & 15;
        const gd = isThermalChamber(b.type) ? (typeof b.gasOutDir === 'number' ? b.gasOutDir : ((b.dir + 1) % 4)) : (typeof b.gasOutDir === 'number' ? b.gasOutDir : -1);
        return (gd >= 0 && gd < 4) ? (1 << gd) : 0;
      }
      function getChamberFuelInMask(b) {
        if (!b) return 0;
        if (typeof b.fuelInMask === 'number') return b.fuelInMask & 15;
        const fd = typeof b.fuelInDir === 'number' ? b.fuelInDir : -1;
        return (fd >= 0 && fd < 4) ? (1 << fd) : 0;
      }
      function syncLegacyChamberDirs(b) {
        if (!b) return;
        const sm = getChamberSolidOutMask(b);
        const gm = getChamberGasOutMask(b);
        const fm = getChamberFuelInMask(b);
        b.solidOutMask = sm;
        b.gasOutMask = gm;
        b.fuelInMask = fm;
        let sd = -1, gd = -1, fd = -1;
        for (let d = 0; d < 4; d++) {
          if (sd < 0 && (sm & (1 << d))) sd = d;
          if (gd < 0 && (gm & (1 << d))) gd = d;
          if (fd < 0 && (fm & (1 << d))) fd = d;
        }
        b.solidOutDir = sd;
        b.gasOutDir = gd;
        b.fuelInDir = fd;
      }
      function isChamberDirSolidOut(b, d) {
        return !!b && d >= 0 && d < 4 && !isPortClosed(b, d) && ((getChamberSolidOutMask(b) & (1 << d)) !== 0);
      }
      function isChamberDirGasOut(b, d) {
        return !!b && d >= 0 && d < 4 && !isPortClosed(b, d) && ((getChamberGasOutMask(b) & (1 << d)) !== 0);
      }
      function isChamberDirFuelIn(b, d) {
        return !!b && d >= 0 && d < 4 && !isPortClosed(b, d) && ((getChamberFuelInMask(b) & (1 << d)) !== 0);
      }
      function getPortFilterList(b, d) {
        if (!b || !b.portFilters || !Array.isArray(b.portFilters[d])) return [];
        return b.portFilters[d].filter(k => !!(ITEMS[k] || FLUIDS[k]));
      }
      function setPortFilterList(b, d, arr) {
        if (!b) return;
        if (!b.portFilters || typeof b.portFilters !== 'object') b.portFilters = {};
        const clean = [...new Set((arr || []).filter(k => !!(ITEMS[k] || FLUIDS[k])))];
        if (clean.length === 0) delete b.portFilters[d];
        else b.portFilters[d] = clean;
        if (b.solidFilter && b.solidFilter !== 'auto') b.solidFilter = 'auto';
        if (b.gasFilter && b.gasFilter !== 'auto') b.gasFilter = 'auto';
        if (b.type === 'gas_sep') {
          const m = getGasSepOutMask(b);
          let pD = -1, wD = -1;
          for (let dd = 0; dd < 4; dd++) {
            if ((m & (1 << dd)) === 0 || isPortClosed(b, dd)) continue;
            const fl = getPortFilterList(b, dd).filter(k => FLUIDS[k]?.kind === 'gas');
            if (fl.length > 0 && pD < 0) { pD = dd; b.targetGas = fl[0]; }
            else if (fl.length === 0 && wD < 0) { wD = dd; }
          }
          b.pureOutDir = pD;
          b.wasteOutDir = wD;
        }
      }
      function togglePortFilterKey(b, d, key) {
        const cur = getPortFilterList(b, d);
        const idx = cur.indexOf(key);
        if (idx >= 0) cur.splice(idx, 1);
        else cur.push(key);
        setPortFilterList(b, d, cur);
      }
      function countBuildingPortFilters(b) {
        if (!b || !b.portFilters) return 0;
        let cnt = 0;
        for (let d = 0; d < 4; d++) {
          if (getPortFilterList(b, d).length > 0) cnt++;
        }
        return cnt;
      }
      function rotatePortFiltersCW(pf) {
        if (!pf || typeof pf !== 'object') return {};
        const out = {};
        for (let d = 0; d < 4; d++) {
          if (Array.isArray(pf[d]) && pf[d].length > 0) {
            out[(d + 1) % 4] = [...pf[d]];
          }
        }
        return out;
      }
      function setChamberPortRole(b, d, role) {
        const bit = 1 << d;
        b.solidOutMask = getChamberSolidOutMask(b) & ~bit;
        b.gasOutMask = getChamberGasOutMask(b) & ~bit;
        b.fuelInMask = getChamberFuelInMask(b) & ~bit;
        b.closedMask = (b.closedMask || 0) & ~bit;
        if (role === 'solid') {
          b.solidOutMask |= bit;
          setPortFilterList(b, d, getPortFilterList(b, d).filter(k => !!ITEMS[k]));
        } else if (role === 'gas') {
          b.gasOutMask |= bit;
          setPortFilterList(b, d, getPortFilterList(b, d).filter(k => !!FLUIDS[k]));
        } else if (role === 'fuel') {
          b.fuelInMask |= bit;
          setPortFilterList(b, d, []);
        } else if (role === 'closed') {
          b.closedMask |= bit;
          setPortFilterList(b, d, []);
        } else {
          setPortFilterList(b, d, []);
        }
        syncLegacyChamberDirs(b);
      }
      function getTankClusterClaimedFluids(tankX, tankY, tankObj) {
        const claimed = new Set();
        if (!tankObj || !isTank(tankObj.type)) return claimed;
        const tSt = getTankStats(tankX, tankY);
        const tiles = [tankObj, ...tSt.exts.map(e => e.b)];
        for (const obj of tiles) {
          for (let d = 0; d < 4; d++) {
            if (isPortClosed(obj, d)) continue;
            for (const fk of getPortFilterList(obj, d)) {
              if (FLUIDS[fk]) claimed.add(fk);
            }
          }
        }
        return claimed;
      }
      function isTankPortFluidAllowed(tankX, tankY, tankObj, portObj, outDir, fluidKey) {
        if (!tankObj || !isTank(tankObj.type)) return true;
        const pObj = portObj || tankObj;
        const flt = getPortFilterList(pObj, outDir).filter(k => !!FLUIDS[k]);
        if (flt.length > 0) return flt.includes(fluidKey);
        return !getTankClusterClaimedFluids(tankX, tankY, tankObj).has(fluidKey);
      }
      function filterTankPortFluidMap(tankX, tankY, tankObj, portObj, outDir, rawMap) {
        if (!tankObj || !isTank(tankObj.type)) return rawMap;
        const pObj = portObj || tankObj;
        const flt = getPortFilterList(pObj, outDir).filter(k => !!FLUIDS[k]);
        const claimed = flt.length === 0 ? getTankClusterClaimedFluids(tankX, tankY, tankObj) : null;
        const out = {};
        for (const [fk, fv] of Object.entries(rawMap || {})) {
          if (fv <= 1e-6) continue;
          if (flt.length > 0 ? flt.includes(fk) : !claimed.has(fk)) out[fk] = fv;
        }
        return out;
      }
      function getGasSepOutMask(b) {
        if (!b || b.type !== 'gas_sep') return 0;
        if (typeof b.outMask === 'number') return b.outMask & 15;
        let m = 0;
        const pDir = typeof b.pureOutDir === 'number' ? b.pureOutDir : b.dir;
        const wDir = typeof b.wasteOutDir === 'number' ? b.wasteOutDir : ((b.dir + 1) % 4);
        if (pDir >= 0 && pDir < 4) m |= (1 << pDir);
        if (wDir >= 0 && wDir < 4) m |= (1 << wDir);
        return m & 15;
      }

      function isHxFluidOpen(b, dir) {
        if (!b || b.type !== 'heat_exchanger' || dir < 0 || dir > 3) return false;
        if (isPortClosed(b, dir)) return false;
        return (((b.fluidClosedMask || 0) & (1 << dir)) === 0);
      }

      function isPortClosed(b, dir) {
        return !!(b && typeof b.closedMask === 'number' && dir >= 0 && (b.closedMask & (1 << dir)) !== 0);
      }

      function isTank(type) {
        return type === 'tank' || type === 'hp_tank';
      }

      function hasAdjacentTank(x, y) {
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          if (!inBounds(nx, ny)) continue;
          const nb = grid[ny][nx];
          if (nb && (isTank(nb.type) || nb.type === 'tank_ext')) return true;
        }
        return false;
      }

      function getTankHost(startX, startY) {
        const visited = new Set([keyOf(startX, startY)]);
        const q = [{ x: startX, y: startY }];
        let head = 0;
        while (head < q.length) {
          const cur = q[head++];
          const cb = grid[cur.y][cur.x];
          if (cb && isTank(cb.type)) return { x: cur.x, y: cur.y, b: cb };
          for (let d = 0; d < 4; d++) {
            const nx = cur.x + DX[d], ny = cur.y + DY[d];
            if (!inBounds(nx, ny)) continue;
            const k = keyOf(nx, ny);
            if (visited.has(k)) continue;
            const nb = grid[ny][nx];
            if (nb && (isTank(nb.type) || nb.type === 'tank_ext')) {
              visited.add(k);
              q.push({ x: nx, y: ny });
            }
          }
        }
        return null;
      }

      function getAdjacentTankHosts(x, y, onlyViaExt = false) {
        const hosts = new Set();
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          if (!inBounds(nx, ny)) continue;
          const nb = grid[ny][nx];
          if (!nb) continue;
          if (!onlyViaExt && isTank(nb.type)) {
            hosts.add(keyOf(nx, ny));
          } else if (nb.type === 'tank_ext') {
            const h = getTankHost(nx, ny);
            if (h) hosts.add(keyOf(h.x, h.y));
          }
        }
        return hosts;
      }

      function getTankExtensions(hx, hy) {
        const exts = [];
        const visited = new Set([keyOf(hx, hy)]);
        const q = [{ x: hx, y: hy }];
        let head = 0;
        while (head < q.length) {
          const cur = q[head++];
          for (let d = 0; d < 4; d++) {
            const nx = cur.x + DX[d], ny = cur.y + DY[d];
            if (!inBounds(nx, ny)) continue;
            const k = keyOf(nx, ny);
            if (visited.has(k)) continue;
            const nb = grid[ny][nx];
            if (nb && nb.type === 'tank_ext') {
              visited.add(k);
              exts.push({ x: nx, y: ny, b: nb });
              q.push({ x: nx, y: ny });
            }
          }
        }
        return exts;
      }

      function getTankStats(hx, hy) {
        const host = grid[hy]?.[hx];
        const isHP = host && host.type === 'hp_tank';
        const exts = getTankExtensions(hx, hy);
        let capCnt = 0, insCnt = 0, stirCnt = 0;
        for (const e of exts) {
          if (e.b.modRole === 'insulate') insCnt++;
          else if (e.b.modRole === 'stir') stirCnt++;
          else capCnt++;
        }
        const capL = TANK_CAP_L + capCnt * 2000 + (insCnt + stirCnt) * 1000;
        const solidCap = TANK_SOLID_CAP + capCnt * 12 + (insCnt + stirCnt) * 6;
        const maxBar = (isHP ? HIGH_MAX_BAR : LOW_MAX_BAR) + insCnt * (isHP ? 20 : 5) + (hasPerk('hp_casing') ? 5 : 0);
        const speedMult = (1 + Math.min(2.1, stirCnt * 0.35)) * (hasPerk('catalyst_bed') ? 1.3 : 1.0);
        const coolMult = Math.pow(0.5, insCnt);
        const mixMult = 1 + stirCnt * 1.5;
        if (host) {
          host._capL = capL;
          host._solidCap = solidCap;
          host._maxBar = maxBar;
        }
        return { exts, extCount: exts.length, capL, solidCap, maxBar, speedMult, coolMult, mixMult };
      }

      function isBeltType(type) {
        return type === 'belt' || type === 'insulated_belt';
      }

      function isPipeType(type) {
        return type === 'pipe' || type === 'insulated_pipe' || type === 'hp_pipe';
      }

      function isHeatPipe(type) {
        return type === 'heat_pipe';
      }

      function isThermalConduit(type) {
        return type === 'heat_pipe' || type === 'heat_exchanger';
      }

      function isDragPipeTool(type) {
        return isPipeType(type) || type === 'heat_pipe';
      }

      function isFluidContainer(type) {
        return isPipeType(type) || type === 'valve' || type === 'tank' || type === 'hp_tank';
      }

      function canHeatConductTarget(type) {
        return type === 'heat_pipe' || type === 'heat_exchanger' || isThermalChamber(type) || type === 'chamber_ext' ||
          isFluidContainer(type) || type === 'tank_ext' || type === 'cell' || type === 'caster' || type === 'bottler';
      }

      function isHeatPortLockedDir(x, y, d) {
        const selfB = inBounds(x, y) ? grid[y][x] : null;
        if (!selfB || !canHeatConductTarget(selfB.type)) return false;
        const sx = x + DX[d], sy = y + DY[d];
        if (!inBounds(sx, sy)) return false;
        const res = resolveThroughBridge(sx, sy, d);
        const nb = res ? res.b : null;
        if (!nb) return false;
        const opp = (d + 2) % 4;
        if (nb.type === 'heat_exchanger') return !isPortClosed(nb, opp);
        if (nb.type === 'heat_pipe') return !isPortClosed(nb, opp);
        return false;
      }

      function getHeatPortLockedMask(x, y) {
        let mask = 0;
        for (let d = 0; d < 4; d++) {
          if (isHeatPortLockedDir(x, y, d)) mask |= (1 << d);
        }
        return mask;
      }

      function resolveThroughBridge(nx, ny, dir) {
        let cx = nx, cy = ny;
        const bridges = [];
        for (let hop = 0; hop < 8; hop++) {
          if (!inBounds(cx, cy)) return { x: cx, y: cy, b: null, bridges };
          const cell = grid[cy][cx];
          if (!cell || cell.type !== 'bridge') return { x: cx, y: cy, b: cell, bridges };
          bridges.push(cell);
          cx += DX[dir];
          cy += DY[dir];
        }
        return { x: cx, y: cy, b: null, bridges };
      }

      // Unified Phase 4 Port & Bridge Resolver: resolves fluid/gas source across any bridge(s) and tank_ext while respecting closedMask!
      function resolveFluidSourceAcrossBridge(x, y, dir) {
        const startX = x + DX[dir], startY = y + DY[dir];
        if (!inBounds(startX, startY)) return null;
        const res = resolveThroughBridge(startX, startY, dir);
        if (!res.b || !inBounds(res.x, res.y)) return null;
        const farFace = (dir + 2) % 4;
        if (isPortClosed(res.b, farFace)) return null;
        if (res.b.type === 'tank_ext') {
          const th = getTankHost(res.x, res.y);
          if (!th) return null;
          return { x: th.x, y: th.y, b: th.b, portObj: res.b, bridges: res.bridges };
        }
        return { x: res.x, y: res.y, b: res.b, portObj: res.b, bridges: res.bridges };
      }

      function isIncomingBeltAt(nx, ny, pushDir) {
        if (!inBounds(nx, ny)) return false;
        const nb = grid[ny][nx];
        return !!(nb && isBeltType(nb.type) && nb.dir === (pushDir + 2) % 4);
      }

      // Single source of truth: whether building `src` at (sx, sy) outputs solids toward `outDir`
      // Shared by UI belt connection rendering (getBeltInputs) and simulation (getConnectedMergerSides)
      function canBuildingOutputSolidToDir(sx, sy, src, outDir) {
        if (!src) return false;
        if (isPortClosed(src, outDir)) return false;
        if (isBeltType(src.type) || src.type === 'miner' || src.type === 'assembler' || src.type === 'merger' || src.type === 'caster' || src.type === 'packer' || (src.type === 'bottler' && src.mode !== 'empty')) {
          return src.dir === outDir;
        }
        if (isThermalChamber(src.type) || src.type === 'chamber_ext') {
          return isChamberDirSolidOut(src, outDir);
        }
        if (src.type === 'storage') {
          return (getEffectiveStorageOutMask(sx, sy, src) & (1 << outDir)) !== 0;
        }
        if (src.type === 'splitter') {
          return outDir === src.dir || outDir === (src.dir + 1) % 4 || outDir === (src.dir + 3) % 4;
        }
        return false;
      }

      function getEndpointTransportKinds(tx, ty, intoBridgeDir) {
        const kinds = new Set();
        if (!inBounds(tx, ty)) return kinds;
        if (isHub(tx, ty)) { kinds.add('belt'); return kinds; }
        const nb = grid[ty][tx];
        if (!nb) return kinds;
        if (isPortClosed(nb, intoBridgeDir)) return kinds;
        // Solid / belt-compatible endpoints
        if (isBeltType(nb.type) || nb.type === 'splitter' || nb.type === 'merger' || nb.type === 'miner' ||
            nb.type === 'assembler' || nb.type === 'caster' || nb.type === 'storage' || nb.type === 'packer' || nb.type === 'bottler' || nb.type === 'coal_gen' ||
            isThermalChamber(nb.type) || nb.type === 'chamber_ext' || isTank(nb.type)) {
          kinds.add('belt');
        }
        // Low-pressure fluid endpoints
        if (nb.type === 'pipe' || nb.type === 'insulated_pipe' || nb.type === 'valve' || nb.type === 'tank' || nb.type === 'pump' || nb.type === 'caster' || nb.type === 'bottler' ||
            nb.type === 'intake' || nb.type === 'gas_sep' || nb.type === 'electrolyzer' ||
            nb.type === 'steam_trap' || nb.type === 'vent' || isThermalChamber(nb.type) ||
            nb.type === 'chamber_ext' || nb.type === 'compressor' || nb.type === 'regulator' ||
            nb.type === 'turbine' || nb.type === 'hydro_turbine' || nb.type === 'cell' || nb.type === 'heat_exchanger') {
          kinds.add('low');
        }
        // High-pressure fluid endpoints
        if (nb.type === 'hp_pipe' || nb.type === 'hp_tank' || nb.type === 'compressor' ||
            nb.type === 'regulator' || nb.type === 'turbine' || nb.type === 'hydro_turbine' || nb.type === 'vent') {
          kinds.add('high');
        }
        // Thermal conduction endpoints (heat_pipe & heat_exchanger, plus thermal facilities when paired with a thermal conduit)
        if (canHeatConductTarget(nb.type)) {
          kinds.add('heat');
          if (isThermalConduit(nb.type)) kinds.add('heat_conduit');
        }
        return kinds;
      }

      function getBridgeAxisInfo(x, y, axis) {
        // axis 0: N(0) <-> S(2); axis 1: E(1) <-> W(3)
        const dA = axis === 0 ? 0 : 1;
        const dB = axis === 0 ? 2 : 3;
        const rA = resolveThroughBridge(x + DX[dA], y + DY[dA], dA);
        const rB = resolveThroughBridge(x + DX[dB], y + DY[dB], dB);
        const kA = getEndpointTransportKinds(rA.x, rA.y, dB);
        const kB = getEndpointTransportKinds(rB.x, rB.y, dA);
        if (kA.size === 0 && kB.size === 0) return { mode: 'empty', color: '#334155', label: '空置' };
        if (kA.size === 0 || kB.size === 0) return { mode: 'open', color: '#475569', label: '仅接一端' };
        const fluidColor = (obj) => (obj && obj.fluidType && FLUIDS[obj.fluidType]) ? FLUIDS[obj.fluidType].color : null;
        if (kA.has('high') && kB.has('high')) {
          return { mode: 'high', color: fluidColor(rA.b) || fluidColor(rB.b) || '#f59e0b', label: '高压管道' };
        }
        if (kA.has('low') && kB.has('low')) {
          return { mode: 'low', color: fluidColor(rA.b) || fluidColor(rB.b) || '#38bdf8', label: '低压管道' };
        }
        if (kA.has('belt') && kB.has('belt')) {
          return { mode: 'belt', color: '#60a5fa', label: '传送带' };
        }
        if (kA.has('heat') && kB.has('heat') && (kA.has('heat_conduit') || kB.has('heat_conduit'))) {
          return { mode: 'heat', color: '#f97316', label: '导热管' };
        }
        return { mode: 'mismatch', color: '#ef4444', label: '类型不匹配' };
      }

      function getPressureTier(type) {
        if (type === 'hp_pipe' || type === 'hp_tank') return 'high';
        if (type === 'pipe' || type === 'insulated_pipe' || type === 'valve' || type === 'tank') return 'low';
        return null;
      }

      function getMaxBarForType(type) {
        return getPressureTier(type) === 'high' ? HIGH_MAX_BAR : LOW_MAX_BAR;
      }

      function getFluidCap(type) {
        return (type === 'tank' || type === 'hp_tank') ? TANK_CAP_L : PIPE_CAP_L;
      }

      function getGasCapSL(type) {
        // Max Standard Liters = geometric capL * (maxGaugeBar + 1)
        return getFluidCap(type) * (getMaxBarForType(type) + 1);
      }

      function ensureFluidsMap(b) {
        if (!b.fluids || typeof b.fluids !== 'object') {
          b.fluids = {};
          if (b.fluidType && b.volL > 0.005) {
            b.fluids[b.fluidType] = b.volL;
          }
        }
        return b.fluids;
      }

      function getFluidMapKind(fMap) {
        for (const [k, v] of Object.entries(fMap || {})) {
          if (v > 0.005 && FLUIDS[k]) return FLUIDS[k].kind;
        }
        return null;
      }

      function getFluidTotal(fMap) {
        let sum = 0;
        for (const v of Object.values(fMap || {})) {
          if (v > 0) sum += v;
        }
        return sum;
      }

      function getLiquidTotal(fMap) {
        let sum = 0;
        for (const [k, v] of Object.entries(fMap || {})) {
          if (v > 0 && FLUIDS[k] && FLUIDS[k].kind === 'liquid') sum += v;
        }
        return sum;
      }

      function getGasTotal(fMap) {
        let sum = 0;
        for (const [k, v] of Object.entries(fMap || {})) {
          if (v > 0 && FLUIDS[k] && FLUIDS[k].kind === 'gas') sum += v;
        }
        return sum;
      }

      function getPhaseSubMap(fMap, kind) {
        const out = {};
        for (const [k, v] of Object.entries(fMap || {})) {
          if (v > 0.005 && FLUIDS[k] && FLUIDS[k].kind === kind) out[k] = v;
        }
        return out;
      }

      function getEffectiveFluidDensity(fluidKey, tempC = AMBIENT_TEMP, gaugeBar = 0) {
        const def = FLUIDS[fluidKey];
        if (!def) return 1.0;
        if (def.kind === 'liquid') return def.density || 1.0;
        const st = getFluidMatterState(fluidKey, tempC, gaugeBar);
        if (st.id === 'liquid' && typeof def.liqDensity === 'number') {
          return def.liqDensity;
        }
        const pAbs = Math.max(0.05, P_ATM_BAR + (Number(gaugeBar) || 0));
        const tK = Math.max(50, (Number(tempC) || AMBIENT_TEMP) + 273.15);
        return (def.density || 0.0012) * (pAbs / P_ATM_BAR) * (298.15 / tK);
      }

      function getTankPortPressure(tank, dir, portObj = null) {
        if (!tank) return 0;
        const pObj = portObj || tank;
        const isTop = (((pObj.topPortMask || 0) & (1 << dir)) !== 0);
        const maxBar = tank._maxBar || getMaxBarForType(tank.type);
        const capL = tank._capL || TANK_CAP_L;
        const gP = tank.gasPress || 0;
        const lH = tank.liqHead || 0;
        if (isTop) {
          const liqFrac = getLiquidTotal(tank.fluids) / capL;
          const overflow = liqFrac > 0.92 ? ((liqFrac - 0.92) / 0.08) * 0.4 : 0;
          return +Math.min(maxBar, gP + overflow).toFixed(2);
        }
        return +Math.min(maxBar, gP + lH).toFixed(2);
      }

      function getTankVerticalLayers(tank) {
        const fMap = ensureFluidsMap(tank);
        const tempC = tank.temp ?? AMBIENT_TEMP;
        const pBar = tank.pressure || 0;
        const layers = [];
        const gasItems = [];

        for (const [k, v] of Object.entries(fMap)) {
          if (v <= 0.005 || !FLUIDS[k]) continue;
          const def = FLUIDS[k];
          const rho = getEffectiveFluidDensity(k, tempC, pBar);
          if (def.kind === 'liquid') {
            layers.push({ id: k, label: def.name, pipeKind: 'liquid', density: rho, map: { [k]: v }, total: v, isMix: false });
          } else {
            const st = getFluidMatterState(k, tempC, pBar);
            if (st.id === 'liquid' && typeof def.liqDensity === 'number') {
              // Liquefied gas (e.g. liquid SO2 1.37 g/cm³ sinks under water; liquid CO2 0.77 g/cm³ floats above water)
              layers.push({ id: k, label: `液${def.formula}`, pipeKind: 'gas', density: rho, map: { [k]: v }, total: v, isMix: false });
            } else {
              gasItems.push({ k, v, def, rho });
            }
          }
        }

        if (gasItems.length === 1) {
          const g = gasItems[0];
          layers.push({ id: g.k, label: g.def.formula, pipeKind: 'gas', density: g.rho, map: { [g.k]: g.v }, total: g.v, isMix: false });
        } else if (gasItems.length > 1) {
          const m = Math.max(0, Math.min(1, tank.gasMix || 0));
          if (m > 0.05) {
            const mixMap = {};
            let mixTot = 0;
            let mixMass = 0;
            const mixNames = [];
            for (const g of gasItems) {
              const mv = g.v * m;
              if (mv > 0.005) {
                mixMap[g.k] = mv;
                mixTot += mv;
                mixMass += mv * g.rho;
                mixNames.push(g.def.formula);
              }
            }
            if (mixTot > 0.005) {
              const mixRho = mixMass / mixTot;
              layers.push({
                id: 'mix_gas',
                label: mixNames.join('+') + (m < 0.95 ? '混' : ''),
                pipeKind: 'gas',
                density: mixRho,
                map: mixMap,
                total: mixTot,
                isMix: true
              });
            }
          }
          if (m < 0.95) {
            for (const g of gasItems) {
              const uv = g.v * (1 - m);
              if (uv > 0.005) {
                layers.push({ id: g.k, label: g.def.formula, pipeKind: 'gas', density: g.rho, map: { [g.k]: uv }, total: uv, isMix: false });
              }
            }
          }
        }

        // Strict buoyancy sort: lowest density floats to top (index 0), highest density sinks to bottom (last index)
        layers.sort((a, c) => a.density - c.density);
        return layers;
      }

      function getPrimaryFluidKey(fMap) {
        let bestK = null, bestV = 0;
        for (const [k, v] of Object.entries(fMap || {})) {
          if (v > bestV && FLUIDS[k]) { bestV = v; bestK = k; }
        }
        return bestK;
      }

      function syncLegacyFluidFields(b) {
        const fMap = ensureFluidsMap(b);
        let total = 0;
        let primary = null, bestV = 0;
        for (const [k, v] of Object.entries(fMap)) {
          if (v < 0.005) { delete fMap[k]; continue; }
          total += v;
          if (v > bestV) { bestV = v; primary = k; }
        }
        b.volL = total;
        b.fluidType = primary;
        return total;
      }

      function getFluidPhasePoints(fluidKey, gaugeBar = 0) {
        const pAbs = Math.max(0.05, P_ATM_ABS + (Number(gaugeBar) || 0));
        const ptsK = getSubstancePhasePointsK(fluidKey, pAbs);
        return { meltC: kToC(ptsK.meltK), boilC: kToC(ptsK.boilK), meltK: ptsK.meltK, boilK: ptsK.boilK, pAbs: ptsK.pAbs };
      }

      function getFluidMatterState(fluidKey, tempC, gaugeBar = 0) {
        const sid = resolveSubstanceId(fluidKey);
        const sDef = sid ? SUBSTANCES[sid] : null;
        const fDef = FLUIDS[fluidKey];
        const pAbs = Math.max(0.05, P_ATM_ABS + (Number(gaugeBar) || 0));
        if (fDef && typeof fDef.critTempC === 'number' && typeof fDef.critPressBar === 'number' &&
            tempC >= fDef.critTempC && pAbs >= fDef.critPressBar) {
          return { id: 'gas', phase: 'supercritical', name: '超临界', color: '#c084fc' };
        }
        const phase = getSubstancePhase(sid || fluidKey, cToK(tempC), pAbs);
        if (phase === 'supercritical') return { id: 'gas', phase, name: '超临界', color: '#c084fc' };
        if (phase === 'solid') return { id: 'solid', phase, name: '固态', color: (sDef && sDef.color.solid) || '#cbd5e1' };
        if (phase === 'gas') return { id: 'gas', phase, name: '气态', color: (sDef && sDef.color.gas) || (fDef && fDef.color) || '#cbd5e1' };
        return { id: 'liquid', phase: 'liquid', name: '液态', color: (sDef && sDef.color.liquid) || (fDef && fDef.color) || '#38bdf8' };
      }

      function applyPressureThermalEffect(fluidKey, tempC, oldGaugeBar, newGaugeBar) {
        const def = FLUIDS[fluidKey];
        if (!def) return tempC;
        const dP = (newGaugeBar || 0) - (oldGaugeBar || 0);
        if (Math.abs(dP) < 1e-4) return tempC;
        const oldAbs = Math.max(0.05, P_ATM_BAR + (oldGaugeBar || 0));
        const newAbs = Math.max(0.05, P_ATM_BAR + (newGaugeBar || 0));
        const st = getFluidMatterState(fluidKey, tempC, oldGaugeBar);
        if (st.id === 'gas') {
          // Adiabatic gas compression/expansion: T2 = T1 * (P2/P1)^((gamma-1)/gamma)
          const g = def.gamma || 1.33;
          const tK = Math.max(1, tempC + 273.15) * Math.pow(newAbs / oldAbs, (g - 1) / g);
          return tK - 273.15;
        }
        // Real liquid isentropic compression heating: dT/dP = (alpha*T)/(rho*cp) ≈ 0.0015°C/bar for 20°C water
        return tempC + dP * 0.0015;
      }

      function inferPipeDir(x, y) {
        const hasL = inBounds(x - 1, y) && grid[y][x - 1] && (isFluidContainer(grid[y][x - 1].type) || grid[y][x - 1].type === 'pump');
        const hasR = inBounds(x + 1, y) && grid[y][x + 1] && (isFluidContainer(grid[y][x + 1].type) || grid[y][x + 1].type === 'pump');
        const hasT = inBounds(x, y - 1) && grid[y - 1][x] && (isFluidContainer(grid[y - 1][x].type) || grid[y - 1][x].type === 'pump');
        const hasB = inBounds(x, y + 1) && grid[y + 1][x] && (isFluidContainer(grid[y + 1][x].type) || grid[y + 1][x].type === 'pump');
        if (hasL && !hasT && !hasB) return 1;
        if (hasR && !hasL && !hasT && !hasB) return 3;
        if (hasT && !hasL && !hasR) return 2;
        if (hasB && !hasT && !hasL && !hasR) return 0;
        return placeDir;
      }

      function circleIntersectsTile(cx, cy, r, tx, ty) {
        const closestX = Math.max(tx, Math.min(cx, tx + 1));
        const closestY = Math.max(ty, Math.min(cy, ty + 1));
        const dx = cx - closestX;
        const dy = cy - closestY;
        return dx * dx + dy * dy <= r * r + 1e-6;
      }

      let powerState = {
        networks: [],
        links: [],
        totalSupply: 0,
        totalDemand: 0
      };

      function recomputePowerGrid() {
        const nodes = [];
        const consumers = [];
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (!b) continue;
            if (isPowerFacility(b.type)) {
              b.netId = -1;
              nodes.push({ x, y, b, idx: nodes.length, links: [] });
            } else if (isConsumerMachine(b.type)) {
              b.powered = false;
              b.powerRatio = 0;
              b.netId = -1;
              consumers.push({ x, y, b });
            }
          }
        }

        const links = [];
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i];
            const c = nodes[j];
            const aRelay = a.b.type === 'relay';
            const cRelay = c.b.type === 'relay';
            const aTerm = a.b.type === 'terminal';
            const cTerm = c.b.type === 'terminal';
            // Relays and Terminals can connect to other power facilities; Generators don't link directly to each other without relay/terminal
            let maxRange = 0;
            if (aRelay || cRelay) maxRange = RELAY_RANGE;
            else if (aTerm || cTerm) maxRange = TERMINAL_LINK_RANGE;
            if (maxRange <= 0) continue;

            const dist = Math.hypot(a.x - c.x, a.y - c.y);
            if (dist <= maxRange + 1e-6) {
              a.links.push(j);
              c.links.push(i);
              links.push({ x1: a.x, y1: a.y, x2: c.x, y2: c.y, aIdx: i, bIdx: j });
            }
          }
        }

        const visited = new Uint8Array(nodes.length);
        const networks = [];
        for (let i = 0; i < nodes.length; i++) {
          if (visited[i]) continue;
          const comp = [];
          const q = [i];
          visited[i] = 1;
          while (q.length) {
            const cur = q.shift();
            comp.push(nodes[cur]);
            for (const nb of nodes[cur].links) {
              if (!visited[nb]) {
                visited[nb] = 1;
                q.push(nb);
              }
            }
          }
          const netId = networks.length;
          let supply = 0;
          let baseSupply = 0;
          let batteryDischargeKW = 0;
          let batteryChargeKW = 0;
          let batteryCount = 0;
          const terminals = [];
          for (const n of comp) {
            n.b.netId = netId;
            if (n.b.type === 'solar') { supply += SOLAR_OUTPUT; baseSupply += SOLAR_OUTPUT; }
            else if (n.b.type === 'coal_gen' && n.b.burning) { supply += COAL_GEN_OUTPUT; baseSupply += COAL_GEN_OUTPUT; }
            else if (n.b.type === 'regulator' || n.b.type === 'turbine' || n.b.type === 'hydro_turbine') {
              const g = Math.round(n.b.genKW || 0);
              supply += g; baseSupply += g;
            } else if (n.b.type === 'cell') {
              const g = Math.round(n.b.genKW || 0);
              const ch = Math.round(n.b.chargeKW || 0);
              supply += g;
              if (n.b.activeSystemId === 'lead_acid_battery') {
                batteryDischargeKW += g;
                batteryChargeKW += ch;
                batteryCount += 1;
              } else {
                baseSupply += g;
              }
            } else if (n.b.type === 'terminal') terminals.push(n);
          }
          networks.push({ id: netId, nodes: comp, terminals, supply, baseSupply, batteryDischargeKW, batteryChargeKW, batteryCount, baseDemand: 0, demand: batteryChargeKW, ratio: 0 });
        }

        // Assign each consumer to covering terminal networks (prefer highest supply network if overlapped)
        for (const c of consumers) {
          let bestNet = null;
          for (const net of networks) {
            let covered = false;
            for (const t of net.terminals) {
              if (circleIntersectsTile(t.x + 0.5, t.y + 0.5, TERMINAL_SUPPLY_RADIUS, c.x, c.y)) {
                covered = true;
                break;
              }
            }
            if (covered) {
              if (!bestNet || net.supply > bestNet.supply) bestNet = net;
            }
          }
          if (bestNet) {
            c.b.powered = true;
            c.b.netId = bestNet.id;
            const dVal = getBuildingPowerDemand(c.b);
            bestNet.baseDemand += dVal;
            bestNet.demand += dVal;
          }
        }

        let totalSupply = 0;
        let totalDemand = 0;
        for (const net of networks) {
          net.ratio = net.demand > 0 ? Math.min(1, net.supply / net.demand) : (net.supply > 0 ? 1 : 0);
          totalSupply += net.supply;
          totalDemand += net.demand;
        }
        // Unpowered consumers also count toward global demand display
        for (const c of consumers) {
          if (c.b.powered && c.b.netId >= 0) {
            c.b.powerRatio = networks[c.b.netId].ratio;
          } else {
            c.b.powerRatio = 0;
            totalDemand += getBuildingPowerDemand(c.b);
          }
        }

        powerState = { networks, links, totalSupply, totalDemand };
      }

      function recordBuildingWork(b, dt, isWorking, stateTag) {
        const WINDOW = 10;
        b.activeSec = (b.activeSec || 0) + (isWorking ? dt : 0);
        b.totalSec = (b.totalSec || 0) + dt;
        if (b.totalSec > WINDOW) {
          const factor = WINDOW / b.totalSec;
          b.activeSec *= factor;
          b.totalSec = WINDOW;
        }
        b.stateTag = stateTag;
      }

      function getBuildingEfficiencyInfo(b) {
        const ratio = b.totalSec > 0.05 ? Math.max(0, Math.min(1, b.activeSec / b.totalSec)) : 0;
        let maxPerMin = 0;
        let unit = '个/分';
        if (b.type === 'miner') maxPerMin = 60 / 1.35;
        else if (isThermalChamber(b.type)) maxPerMin = 60 / 1.5;
        else if (b.type === 'assembler') {
          const rec = ASSEMBLER_RECIPES[b.recipe];
          maxPerMin = rec ? (60 / rec.time) : 30;
        } else if (isBeltType(b.type) || b.type === 'bridge') {
          maxPerMin = 1.85 * 60;
          unit = '格/分';
        } else if (b.type === 'splitter') {
          maxPerMin = 1.85 * 1.25 * 60;
          unit = '格/分';
        } else if (b.type === 'merger' || b.type === 'storage' || b.type === 'packer' || b.type === 'bottler') {
          maxPerMin = 60 / STORAGE_OUT_TIME;
          unit = '个/分';
        }
        const scaledMax = maxPerMin * speedMult;
        const actual = scaledMax * ratio;
        let outMassG = 0;
        if (b.type === 'miner' && selectedCell) {
          const ore = getOre(selectedCell.x, selectedCell.y);
          if (ore && ITEMS[ore]) outMassG = ITEMS[ore].massG;
        } else if (isThermalChamber(b.type)) {
          const r = b.activeRuleId ? CHEMICAL_REACTIONS[b.activeRuleId] : null;
          const key = (r && r.primaryOutput) || b.outputItem || null;
          if (key && ITEMS[key]) outMassG = ITEMS[key].massG;
        } else if (b.type === 'assembler' && ITEMS[b.recipe]) {
          outMassG = ITEMS[b.recipe].massG;
        }
        return {
          pct: Math.round(ratio * 100),
          actual: actual.toFixed(1),
          actualNum: actual,
          max: scaledMax.toFixed(0),
          unit,
          massRateStr: outMassG > 0 ? `${formatMass(actual * outMassG)}/分` : '',
          stateTag: b.stateTag || '待机'
        };
      }

      function getOrderSpec(idx) {
        if (idx < BASE_ORDERS.length) return { ...BASE_ORDERS[idx], num: idx + 1 };
        const cycle = ['iron_ingot', 'copper_ingot', 'gear', 'circuit', 'core'];
        const item = cycle[(idx - BASE_ORDERS.length) % cycle.length];
        const tier = Math.floor((idx - BASE_ORDERS.length) / cycle.length) + 1;
        const baseCount = item === 'core' ? 6 : item === 'circuit' ? 12 : 16;
        const target = baseCount + tier * 4;
        const reward = Math.round(target * ITEMS[item].value * 1.4);
        return { item, target, reward, num: idx + 1 };
      }

      function mapLegacyOrderIndexToStage(oldIdx) {
        if (oldIdx <= 0) return 0;
        if (oldIdx <= 2) return 1;
        if (oldIdx <= 4) return 2;
        if (oldIdx === 5) return 3;
        return 4;
      }

      function hasPerk(id) {
        return activePerks.includes(id);
      }

      function rollPerkChoices() {
        const avail = ENG_PERKS.filter(p => !activePerks.includes(p.id));
        if (avail.length === 0) return [];
        const pool = [...avail];
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        return pool.slice(0, 3).map(p => p.id);
      }

      function pickContractTemplate(excludeKeys = new Set()) {
        const candidates = CONTRACT_POOL.filter(c => !excludeKeys.has(c.label));
        const srcPool = candidates.length > 0 ? candidates : CONTRACT_POOL;
        const tpl = srcPool[Math.floor(Math.random() * srcPool.length)];
        return { ...tpl, id: 'ct_' + (contractSeq++) };
      }

      function ensureFreeContracts() {
        if (stageIndex < MAIN_STAGES.length) return;
        if (!Array.isArray(freeContracts) || freeContracts.length < 3) {
          const used = new Set((freeContracts || []).map(c => c.label));
          freeContracts = Array.isArray(freeContracts) ? freeContracts.slice(0, 3) : [];
          while (freeContracts.length < 3) {
            const c = pickContractTemplate(used);
            used.add(c.label);
            freeContracts.push(c);
          }
        }
        if (selectedContractIdx < 0 || selectedContractIdx >= freeContracts.length) selectedContractIdx = 0;
      }

      function refreshFreeContracts(chargeCoin = true) {
        if (chargeCoin && !creativeMode) {
          if (coins < 100) { showToast('金币不足 $100，无法刷新合同'); return false; }
          coins -= 100;
        }
        freeContracts = [];
        const used = new Set();
        for (let i = 0; i < 3; i++) {
          const c = pickContractTemplate(used);
          used.add(c.label);
          freeContracts.push(c);
        }
        selectedContractIdx = 0;
        stageProg = {};
        saveGame();
        updateHUD();
        if (document.getElementById('recipesModal')?.classList.contains('show')) renderGoalsTab();
        return true;
      }

      function openPerkChoiceModal(choices, stageNum) {
        if (!choices || choices.length === 0) return;
        pendingPerkChoices = choices;
        const modal = document.getElementById('perkModal');
        const gridEl = document.getElementById('perkChoiceGrid');
        const titleEl = document.getElementById('perkModalTitle');
        if (!modal || !gridEl) return;
        if (titleEl) titleEl.textContent = stageNum ? `🏆 阶段 ${stageNum} 突破 · 选择 1 项工程专精` : '🏆 选择 1 项工程专精';
        gridEl.innerHTML = '';
        choices.forEach(pid => {
          const p = ENG_PERKS.find(x => x.id === pid);
          if (!p) return;
          const card = document.createElement('div');
          card.className = 'perk-choice-card';
          card.innerHTML = `
            <div style="font-size:22px;">${p.icon}</div>
            <div style="font-size:13px;font-weight:800;color:#e0f2fe;">${p.name}</div>
            <div style="font-size:11px;color:#94a3b8;line-height:1.45;">${p.desc}</div>
          `;
          card.addEventListener('click', () => {
            if (!activePerks.includes(p.id)) activePerks.push(p.id);
            pendingPerkChoices = [];
            modal.classList.remove('show');
            sfxOrder();
            showToast(`🛠️ 已激活专精：${p.icon} ${p.name}`);
            saveGame();
            updateHUD();
            if (document.getElementById('recipesModal')?.classList.contains('show')) renderGoalsTab();
          });
          gridEl.appendChild(card);
        });
        modal.classList.add('show');
      }

      function getCurrentStageSpec() {
        if (stageIndex < MAIN_STAGES.length) return MAIN_STAGES[stageIndex];
        ensureFreeContracts();
        const ct = freeContracts[selectedContractIdx] || freeContracts[0];
        const mult = hasPerk('trade_protocol') ? 1.35 : 1.0;
        const reward = Math.round((ct.reward || 800) * mult);
        return {
          id: ct.id,
          num: stageIndex + 1,
          title: '自由合同',
          subtitle: `已通关 ${MAIN_STAGES.length} 阶段主线 · 自由接单`,
          isEndless: true,
          reqCount: 1,
          reward,
          goals: [ct]
        };
      }

      function getGoalProgressValue(goal) {
        if (!goal) return 0;
        if (goal.id === 'endless_goal') return orderProgress;
        if (goal.kind === 'fluid_pair') {
          const v0 = stageProg[goal.id + '_' + goal.fluids[0]] || 0;
          const v1 = stageProg[goal.id + '_' + goal.fluids[1]] || 0;
          return Math.min(v0, v1);
        }
        return stageProg[goal.id] || 0;
      }

      function isGoalComplete(goal) {
        return getGoalProgressValue(goal) >= (goal.target - 1e-6);
      }

      function formatGoalProgressText(goal) {
        const val = getGoalProgressValue(goal);
        const tgt = goal.target;
        if (goal.kind === 'fluid_pair') {
          const f0 = goal.fluids[0], f1 = goal.fluids[1];
          const v0 = Math.min(tgt, Math.round(stageProg[goal.id + '_' + f0] || 0));
          const v1 = Math.min(tgt, Math.round(stageProg[goal.id + '_' + f1] || 0));
          return `${FLUIDS[f0]?.formula || f0} ${v0}/${tgt} · ${FLUIDS[f1]?.formula || f1} ${v1}/${tgt}${goal.unit || ''}`;
        }
        if (goal.kind === 'steady_power' || goal.kind === 'steady_turbine' || goal.kind === 'steady_press' || goal.kind === 'steady_cell') {
          return `${Math.min(tgt, Math.floor(val))}/${tgt}s`;
        }
        if (goal.kind === 'fluid') {
          return `${Math.min(tgt, Math.round(val))}/${tgt}${goal.unit || 'SL'}`;
        }
        return `${Math.min(tgt, Math.floor(val))}/${tgt}`;
      }

      function getStageSummary() {
        const st = getCurrentStageSpec();
        let doneCount = 0;
        let fracSum = 0;
        let focusGoal = st.goals[0];
        let bestIncompleteFrac = -1;
        for (const g of st.goals) {
          const f = Math.max(0, Math.min(1, getGoalProgressValue(g) / Math.max(1, g.target)));
          if (f >= 1) doneCount++;
          else if (f > bestIncompleteFrac) { bestIncompleteFrac = f; focusGoal = g; }
          fracSum += f;
        }
        const pct = st.reqCount >= st.goals.length
          ? Math.min(100, Math.round((fracSum / Math.max(1, st.goals.length)) * 100))
          : Math.min(100, Math.round((Math.min(st.reqCount, doneCount + Math.max(0, bestIncompleteFrac)) / Math.max(1, st.reqCount)) * 100));
        return { stage: st, doneCount, pct, focusGoal };
      }

      function advanceStageIfComplete() {
        const st = getCurrentStageSpec();
        let doneCount = 0;
        for (const g of st.goals) if (isGoalComplete(g)) doneCount++;
        if (doneCount >= st.reqCount) {
          if (st.isEndless) {
            const reward = st.reward;
            coins += reward;
            sfxOrder();
            showToast(`📜 合同完成「${st.goals[0].label}」！奖励 +$${reward}`);
            const used = new Set(freeContracts.map(c => c.label));
            freeContracts[selectedContractIdx] = pickContractTemplate(used);
            stageProg = {};
            saveGame();
            updateHUD();
            if (document.getElementById('recipesModal')?.classList.contains('show')) renderGoalsTab();
            return true;
          }
          const reward = Math.round(st.reward * (hasPerk('trade_protocol') ? 1.35 : 1.0));
          coins += reward;
          sfxOrder();
          showToast(`🏆 阶段 ${st.num}「${st.title}」完成！奖励 +$${reward}`);
          const completedStageNum = st.num;
          stageIndex += 1;
          stageProg = {};
          orderIndex = Math.max(orderIndex, stageIndex);
          if (stageIndex >= MAIN_STAGES.length) {
            ensureFreeContracts();
          }
          const choices = rollPerkChoices();
          saveGame();
          updateHUD();
          if (choices.length > 0 && typeof document !== 'undefined' && document.getElementById('perkModal')) {
            openPerkChoiceModal(choices, completedStageNum);
          }
          if (document.getElementById('recipesModal')?.classList.contains('show')) renderGoalsTab();
          return true;
        }
        return false;
      }

      function recordStageSolidDelivery(itemType, mat = null) {
        const st = getCurrentStageSpec();
        let changed = false;
        const entityObj = { type: itemType, mat };
        for (const g of st.goals) {
          if (isGoalComplete(g)) continue;
          if (g.kind === 'solid' && g.item === itemType) {
            stageProg[g.id] = Math.min(g.target, (stageProg[g.id] || 0) + 1);
            changed = true;
          } else if (g.kind === 'entity_match' && matchEntityPredicate(entityObj, g)) {
            stageProg[g.id] = Math.min(g.target, (stageProg[g.id] || 0) + 1);
            changed = true;
          }
        }
        if (changed) advanceStageIfComplete();
        return changed;
      }

      function deliverFluidToHub(srcMap, totalSend, tx, ty, addTemp = AMBIENT_TEMP) {
        if (!srcMap || totalSend <= 1e-5) return 0;
        const srcTot = getFluidTotal(srcMap);
        if (srcTot <= 1e-6) return 0;
        const actual = Math.min(srcTot, totalSend);
        const frac = actual / srcTot;
        let coinGain = 0;
        let primaryCol = '#38bdf8';
        let maxAmt = 0;
        const st = getCurrentStageSpec();
        let goalChanged = false;

        for (const [fk, fv] of Object.entries(srcMap)) {
          const amt = fv * frac;
          if (amt <= 1e-5 || !FLUIDS[fk]) continue;
          deliveredFluids[fk] = (deliveredFluids[fk] || 0) + amt;
          if (amt > maxAmt) { maxAmt = amt; primaryCol = FLUIDS[fk].color || '#38bdf8'; }
          const rate = FLUID_HUB_VALUE[fk] || 4;
          const fMult = (FLUIDS[fk].kind === 'gas' && hasPerk('trade_protocol')) ? 1.35 : 1.0;
          coinGain += (FLUIDS[fk].kind === 'gas' ? (amt / 1000) * rate : (amt / 10) * rate) * fMult;

          if (true) {
            for (const g of st.goals) {
              if (isGoalComplete(g)) continue;
              if (g.kind === 'fluid' && g.fluid === fk) {
                stageProg[g.id] = Math.min(g.target, (stageProg[g.id] || 0) + amt);
                goalChanged = true;
              } else if (g.kind === 'fluid_pair' && g.fluids.includes(fk)) {
                const pk = g.id + '_' + fk;
                stageProg[pk] = Math.min(g.target, (stageProg[pk] || 0) + amt);
                goalChanged = true;
              }
            }
          }
        }

        hubFluidCoinFrac += coinGain;
        if (hubFluidCoinFrac >= 1) {
          const whole = Math.floor(hubFluidCoinFrac);
          hubFluidCoinFrac -= whole;
          coins += whole;
          incomeLog.push({ time: performance.now(), amount: whole });
          spawnFloatText(tx + 0.5, ty + 0.35, `+$${whole}`, primaryCol);
          spawnSpark(tx + 0.5, ty + 0.5, primaryCol);
        }
        if (goalChanged) {
          if (!advanceStageIfComplete()) updateHUD();
        }
        return actual;
      }

      function tickStageSteadyGoals(dt) {
        const st = getCurrentStageSpec();
        const needTurb = st.goals.some(g => g.kind === 'steady_turbine' && !isGoalComplete(g));
        const needPress = st.goals.some(g => g.kind === 'steady_press' && !isGoalComplete(g));
        const needCell = st.goals.some(g => g.kind === 'steady_cell' && !isGoalComplete(g));
        let turbKW = 0;
        let cellKW = 0;
        let maxChamberBar = 0;
        if (needTurb || needPress || needCell) {
          for (let y = 0; y < ROWS; y++) {
            for (let x = 0; x < COLS; x++) {
              const b = grid[y][x];
              if (!b) continue;
              if (needTurb && (b.type === 'turbine' || b.type === 'hydro_turbine')) {
                turbKW += (b.genKW || 0);
              }
              if (needCell && b.type === 'cell') {
                cellKW += (b.genKW || 0);
              }
              if (needPress && isThermalChamber(b.type)) {
                if ((b.chamberPress || 0) > maxChamberBar) maxChamberBar = b.chamberPress || 0;
              }
            }
          }
        }
        let changed = false;
        for (const g of st.goals) {
          if (isGoalComplete(g)) continue;
          let met = false;
          if (g.kind === 'steady_power') met = (powerState.totalSupply || 0) >= g.threshold;
          else if (g.kind === 'steady_turbine') met = turbKW >= g.threshold;
          else if (g.kind === 'steady_cell') met = cellKW >= g.threshold;
          else if (g.kind === 'steady_press') met = maxChamberBar >= g.threshold;
          else continue;

          const cur = stageProg[g.id] || 0;
          const next = met ? Math.min(g.target, cur + dt) : Math.max(0, cur - dt * 0.4);
          if (Math.abs(next - cur) > 1e-5) {
            stageProg[g.id] = next;
            changed = true;
          }
        }
        if (changed) {
          if (!advanceStageIfComplete() && Math.floor(telemetryAccum * 10) % 5 === 0) {
            updateHUD();
          }
        }
      }

      function setupStarterFactory(seedOverride = null) {
        generateMapFromSeed(seedOverride !== null ? seedOverride : mapSeed);
        grid = makeEmptyGrid();
        coins = 120;
        orderIndex = 0;
        orderProgress = 0;
        stageIndex = 0;
        stageProg = {};
        activePerks = [];
        pendingPerkChoices = [];
        freeContracts = [];
        selectedContractIdx = 0;
        deliveredFluids = {};
        hubFluidCoinFrac = 0;
        currentOrder = getOrderSpec(0);
        selectedCell = null;
        selectedTerrain = null;
        deliveredCounts = {};
        incomeLog = [];
        particles = [];

        // Find shortest path from any Iron Ore tile to the Hub via BFS
        const distMap = new Map();
        const nextStep = new Map();
        const q = [];
        for (const hk of HUB_TILES) {
          const [cx, cy] = hk.split(',').map(Number);
          distMap.set(hk, 0);
          q.push({ x: cx, y: cy });
        }
        let bestIron = null;
        let head = 0;
        while (head < q.length) {
          const cur = q[head++];
          const ck = keyOf(cur.x, cur.y);
          const cd = distMap.get(ck);
          for (let d = 0; d < 4; d++) {
            const nx = cur.x + DX[d];
            const ny = cur.y + DY[d];
            const nk = keyOf(nx, ny);
            if (!inBounds(nx, ny) || OBSTACLE_MAP[nk] || distMap.has(nk)) continue;
            distMap.set(nk, cd + 1);
            nextStep.set(nk, { x: cur.x, y: cur.y, dir: (d + 2) % 4 });
            if (ORE_MAP[nk] === 'iron_ore' && !bestIron && cd + 1 >= 2) {
              bestIron = { x: nx, y: ny };
            }
            if (!HUB_TILES.has(nk)) q.push({ x: nx, y: ny });
          }
        }

        if (bestIron) {
          let cur = bestIron;
          let stepIdx = 0;
          while (cur && !HUB_TILES.has(keyOf(cur.x, cur.y)) && stepIdx < 20) {
            const ns = nextStep.get(keyOf(cur.x, cur.y));
            if (!ns) break;
            if (stepIdx === 0) {
              grid[cur.y][cur.x] = createBuilding('miner', ns.dir);
            } else {
              grid[cur.y][cur.x] = createBuilding('belt', ns.dir);
              if (stepIdx === 1) {
                grid[cur.y][cur.x].item = { type: 'iron_ore', progress: 0.35, fromDir: (ns.dir + 2) % 4, moved: false };
              }
            }
            cur = { x: ns.x, y: ns.y };
            stepIdx++;
          }
          // Place a starter Solar + Wireless Terminal near the starter Miner so it runs immediately
          const candidates = [];
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const px = bestIron.x + dx;
              const py = bestIron.y + dy;
              if (inBounds(px, py) && !isHub(px, py) && !getObstacle(px, py) && !getOre(px, py) && !grid[py][px]) {
                candidates.push({ x: px, y: py, d: Math.abs(dx) + Math.abs(dy) });
              }
            }
          }
          candidates.sort((a, b) => a.d - b.d);
          if (candidates.length >= 2) {
            grid[candidates[0].y][candidates[0].x] = createBuilding('terminal', 0);
            grid[candidates[1].y][candidates[1].x] = createBuilding('solar', 0);
          }
        }
        recomputePowerGrid();
      }

      // ===== Persistence =====
