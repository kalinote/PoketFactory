      // Exposed conveyor item thermal exchange with local air (envTempGrid + envWindBoost)
      // and generic phase-change melting based purely on material meltC (returns true if melted away)
      function stepExposedItemThermals(x, y, itemObj, dt) {
        if (!itemObj || dt <= 0) return false;
        const ev = evalSolidEntity(itemObj);
        const massFactor = ev && ev.massG ? Math.max(0.5, Math.min(2.2, 1200 / ev.massG)) : 1.0;
        const rate = 0.085 * massFactor;
        const emitScale = 0.09 / Math.max(0.5, massFactor);
        itemObj.temp = coolAndEmitEnvHeat(x, y, typeof itemObj.temp === 'number' ? itemObj.temp : AMBIENT_TEMP, dt, rate, emitScale);
        const curK = cToK(itemObj.temp);
        if (ev && typeof ev.meltK === 'number' && curK > ev.meltK + 0.5) {
          const overK = curK - ev.meltK;
          itemObj.meltProg = (itemObj.meltProg || 0) + (0.06 + Math.min(2.5, overK * 0.008)) * dt;
          addEnvHeat(x, y, -Math.min(1.5, overK * 0.04) * dt);
          if (itemObj.meltProg >= 1) {
            if (typeof spawnSpark === 'function') spawnSpark(x + 0.5, y + 0.5, ev.color || '#38bdf8');
            if (typeof spawnFloatText === 'function') spawnFloatText(x + 0.5, y + 0.25, `${ev.fullName} 超熔点融化`, '#fb923c');
            return true;
          }
        } else if (itemObj.meltProg) {
          itemObj.meltProg = Math.max(0, itemObj.meltProg - 0.1 * dt);
        }
        return false;
      }

      function stepSimulation(dt) {
        beltAnimTime += dt;

        // Anti-softlock safety net: slowly recover +$1 every 5s when coins < $50 (non-creative mode)
        if (!creativeMode && coins < BAILOUT_COIN_FLOOR) {
          bailoutTimer += dt;
          if (bailoutTimer >= BAILOUT_INTERVAL_SEC) {
            const gain = Math.min(BAILOUT_COIN_FLOOR - coins, Math.floor(bailoutTimer / BAILOUT_INTERVAL_SEC));
            bailoutTimer %= BAILOUT_INTERVAL_SEC;
            if (gain > 0) {
              coins += gain;
              if (typeof hubX === 'number' && typeof hubY === 'number') {
                spawnFloatText(hubX + 1, hubY + 0.35, `+$${gain} 补贴`, '#38bdf8');
              }
              updateHUD();
              saveGame();
            }
          }
        } else {
          bailoutTimer = 0;
        }

        // Reset moved flags & decay bridge pulses
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (!b) continue;
            if (b.type === 'bridge') {
              const passing = (b.nsPulse > 0) || (b.ewPulse > 0);
              recordBuildingWork(b, dt, passing, passing ? '通行中' : '待机');
              if (b.nsPulse > 0) b.nsPulse = Math.max(0, b.nsPulse - dt);
              if (b.ewPulse > 0) b.ewPulse = Math.max(0, b.ewPulse - dt);
            }
            if (b.item) b.item.moved = false;
            if (b.type === 'merger') {
              for (const k of ['L', 'C', 'R']) {
                if (b.inSlots[k]) b.inSlots[k].moved = false;
              }
            }
          }
        }

        // Uses top-level BELT_SPEED, MINER_TIME, SMELT_TIME constants
        // Multi-Component Fluid & Gas Network Simulation (Low/High Pressure Tiers + Compressor + Regulator + Gas Separator + Vent)
        const mixFluidMapInto = (target, srcMap, totalSend, addTemp) => {
          if (totalSend <= 1e-6) return 0;
          const srcKind = getFluidMapKind(srcMap);
          if (!srcKind) return 0;
          const tMap = ensureFluidsMap(target);
          const targetIsTank = isTank(target.type);
          if (!targetIsTank) {
            const tKind = getFluidMapKind(tMap);
            if (tKind && tKind !== srcKind) {
              // Hot gas (>=120°C) flashes microscopic trace condensed water (<=0.05L) in a pipe back into steam, preventing invisible liquid-lock!
              if (srcKind === 'gas' && tKind === 'liquid' && addTemp >= 120 && (tMap.water || 0) > 0 && getFluidTotal(tMap) <= 0.05) {
                const traceSteam = (tMap.water || 0) * 1358.7;
                for (const k of Object.keys(tMap)) delete tMap[k];
                if (traceSteam > 0.01) tMap.steam = traceSteam;
                target.temp = Math.max(105, addTemp * 0.5);
                syncLegacyFluidFields(target);
              } else {
                return 0;
              }
            }
          }

          let cap, curPhaseTot;
          if (targetIsTank) {
            const dynCapL = target._capL || TANK_CAP_L;
            const dynMaxBar = target._maxBar || getMaxBarForType(target.type);
            const liqNow = getLiquidTotal(tMap);
            if (srcKind === 'liquid') {
              cap = dynCapL;
              curPhaseTot = liqNow;
            } else {
              const headFrac = Math.max(0.1, 1 - liqNow / dynCapL);
              cap = Math.max(120, dynCapL * (dynMaxBar + 1) * headFrac);
              curPhaseTot = getGasTotal(tMap);
            }
          } else {
            cap = srcKind === 'gas' ? getGasCapSL(target.type) : getFluidCap(target.type);
            curPhaseTot = getFluidTotal(tMap);
          }

          const room = Math.max(0, cap - curPhaseTot);
          const actual = Math.min(room, totalSend);
          if (actual <= 1e-6) return 0;

          const srcTot = getFluidTotal(srcMap);
          if (srcTot <= 1e-6) return 0;
          const frac = actual / srcTot;
          for (const [k, v] of Object.entries(srcMap)) {
            if (v > 0 && FLUIDS[k] && FLUIDS[k].kind === srcKind) {
              tMap[k] = (tMap[k] || 0) + v * frac;
            }
          }
          if (targetIsTank) {
            if (srcKind === 'gas') {
              const newGasTot = getGasTotal(tMap);
              if (newGasTot > 0.01) {
                const keepRatio = Math.max(0, (newGasTot - actual) / newGasTot);
                target.gasMix = (target.gasMix || 0) * keepRatio;
              }
            }
            const wCur = getLiquidTotal(tMap) * 800 + getGasTotal(tMap) * 1.2 + (target.solids ? target.solids.length * 150 : 0);
            const wAdd = actual * (srcKind === 'liquid' ? 800 : 1.2);
            const prevW = Math.max(1, wCur - wAdd);
            target.temp = (prevW * (target.temp ?? addTemp) + wAdd * addTemp) / (prevW + wAdd);
          } else {
            const newTot = curPhaseTot + actual;
            target.temp = (curPhaseTot * (target.temp ?? addTemp) + actual * addTemp) / newTot;
          }
          syncLegacyFluidFields(target);
          return actual;
        };

        const pushFluidToTarget = (tx, ty, outDir, srcMap, totalSend, addTemp, outTier = 'low', outPress = 0) => {
          if (totalSend <= 1e-6 || !inBounds(tx, ty)) return 0;
          const srcKind = getFluidMapKind(srcMap);
          if (!srcKind) return 0;
          const srcTot = getFluidTotal(srcMap);
          if (srcTot <= 1e-6) return 0;
          if (isHub(tx, ty)) {
            return deliverFluidToHub(srcMap, totalSend, tx, ty, addTemp);
          }
          let dst = grid[ty][tx];
          if (!dst) return 0;
          if (dst.type === 'bridge') {
            const dest = resolveThroughBridge(tx, ty, outDir);
            if (!dest.b || !dest.bridges.length) return 0;
            const moved = pushFluidToTarget(dest.x, dest.y, outDir, srcMap, totalSend, addTemp, outTier, outPress);
            if (moved > 1e-5) {
              const pKey = getPrimaryFluidKey(srcMap);
              const col = (pKey && FLUIDS[pKey]) ? FLUIDS[pKey].color : (outTier === 'high' ? '#f59e0b' : '#38bdf8');
              for (const br of dest.bridges) {
                if (outDir % 2 === 0) { br.nsPulse = 0.22; br.nsColor = col; }
                else { br.ewPulse = 0.22; br.ewColor = col; }
              }
            }
            return moved;
          }
          const fromDir = (outDir + 2) % 4;
          if (isPortClosed(dst, fromDir)) return 0;

          // 1. Exhaust vent (gas only)
          if (dst.type === 'vent') {
            if (srcKind !== 'gas') return 0;
            dst.venting = true;
            dst.ventRate = (dst.ventRate || 0) + totalSend;
            return totalSend;
          }

          // 2. Standard fluid container (pipe, hp_pipe, valve, tank, hp_tank) + tank_ext
          if (dst.type === 'tank_ext') {
            const th = getTankHost(tx, ty);
            if (!th || getPressureTier(th.b.type) !== outTier) return 0;
            getTankStats(th.x, th.y);
            return mixFluidMapInto(th.b, srcMap, totalSend, addTemp);
          }
          if (isFluidContainer(dst.type)) {
            if (getPressureTier(dst.type) !== outTier) return 0;
            if (dst.type === 'valve' && (!dst.open || dst.dir !== outDir)) return 0;
            const vMult = dst.type === 'valve' ? (dst.flowRate ?? 1.0) : 1.0;
            return mixFluidMapInto(dst, srcMap, totalSend * vMult, addTemp);
          }

          // 3. Direct push into Thermal Chamber (smelter / furnace / chamber_ext)
          if (isThermalChamber(dst.type) || dst.type === 'chamber_ext') {
            if (isChamberDirSolidOut(dst, fromDir) || isChamberDirGasOut(dst, fromDir) || isChamberDirFuelIn(dst, fromDir)) return 0;
            const host = isThermalChamber(dst.type) ? { x: tx, y: ty, b: dst } : getChamberHost(tx, ty);
            if (!host) return 0;
            const st = getChamberStats(host.x, host.y);
            if (srcKind === 'liquid') {
              const maxL = 2.5 + st.extCount * 1.5;
              let movedSum = 0;
              const wIn = srcMap.water || 0;
              if (wIn > 1e-6) {
                const room = Math.max(0, maxL - (host.b.waterInL || 0));
                const actual = Math.min(room, totalSend * (wIn / srcTot));
                if (actual > 1e-6) { host.b.waterInL = (host.b.waterInL || 0) + actual; movedSum += actual; }
              }
              const mIn = srcMap.ch3oh || 0;
              if (mIn > 1e-6) {
                const room = Math.max(0, maxL - (host.b.ch3ohInL || 0));
                const actual = Math.min(room, totalSend * (mIn / srcTot));
                if (actual > 1e-6) { host.b.ch3ohInL = (host.b.ch3ohInL || 0) + actual; movedSum += actual; }
              }
              return movedSum;
            } else {
              if (!host.b.gasesIn) host.b.gasesIn = {};
              let movedSum = 0;
              for (const gk of ['o2', 'co', 'co2', 'steam', 'h2']) {
                const v = srcMap[gk] || 0;
                if (v <= 1e-6) continue;
                const want = totalSend * (v / srcTot);
                const room = Math.max(0, st.gasInCap - (host.b.gasesIn[gk] || 0));
                const add = Math.min(room, want);
                if (add > 1e-6) {
                  host.b.gasesIn[gk] = (host.b.gasesIn[gk] || 0) + add;
                  movedSum += add;
                }
              }
              if (movedSum > 1e-6 && addTemp > (host.b.chamberTemp ?? AMBIENT_TEMP)) {
                host.b.chamberTemp = (host.b.chamberTemp ?? AMBIENT_TEMP) + (addTemp - (host.b.chamberTemp ?? AMBIENT_TEMP)) * Math.min(0.08, movedSum * 0.00012);
              }
              return movedSum;
            }
          }

          // 3a. Direct push into Heat Exchanger (accepts low-pressure liquid OR gas when that side's fluid port is open)
          if (dst.type === 'heat_exchanger') {
            const intoSide = (outDir + 2) % 4;
            if (!isHxFluidOpen(dst, intoSide)) return 0;
            if (srcKind !== 'liquid' && srcKind !== 'gas') return 0;
            const dstMap = ensureFluidsMap(dst);
            const dstKind = getFluidMapKind(dstMap);
            if (dstKind && dstKind !== srcKind) return 0;
            const curTot = getFluidTotal(dstMap);
            const capMax = srcKind === 'gas' ? getGasCapSL('pipe') : PIPE_CAP_L;
            const room = Math.max(0, capMax - curTot);
            const actual = Math.min(room, totalSend);
            if (actual <= 1e-5) return 0;
            const frac = actual / srcTot;
            for (const [k, v] of Object.entries(srcMap)) {
              dstMap[k] = (dstMap[k] || 0) + v * frac;
            }
            const unitCp = srcKind === 'gas' ? 0.28 : 35;
            const cCore = 180 + curTot * unitCp;
            const cAdd = actual * unitCp;
            dst.temp = (cCore * (typeof dst.temp === 'number' ? dst.temp : AMBIENT_TEMP) + cAdd * addTemp) / (cCore + cAdd);
            syncLegacyFluidFields(dst);
            return actual;
          }

          // 3b. Direct push into Casting Machine (accepts ANY liquid / molten alloy!)
          if (dst.type === 'caster') {
            if (srcKind !== 'liquid' || fromDir === dst.dir) return 0;
            if (!dst.inFluids) dst.inFluids = {};
            const curTot = getFluidTotal(dst.inFluids);
            const room = Math.max(0, 6.0 - curTot);
            const actual = Math.min(room, totalSend);
            if (actual <= 1e-5) return 0;
            const frac = actual / srcTot;
            for (const [k, v] of Object.entries(srcMap)) {
              if (v > 0 && FLUIDS[k] && FLUIDS[k].kind === 'liquid') {
                dst.inFluids[k] = (dst.inFluids[k] || 0) + v * frac;
              }
            }
            dst.inTemp = (curTot * (dst.inTemp ?? addTemp) + actual * addTemp) / (curTot + actual);
            return actual;
          }

          // 3c. Direct push into Electrochemical Cell (electrolyte liquid or H2/O2 fuel gas)
          if (dst.type === 'cell') {
            if (fromDir === dst.dir) return 0;
            if (srcKind === 'liquid') {
              if (!dst.electrolyte) dst.electrolyte = {};
              let movedSum = 0;
              for (const lk of ['h2so4', 'water', 'ch3oh']) {
                const v = srcMap[lk] || 0;
                if (v <= 1e-6) continue;
                const curTot = getFluidTotal(dst.electrolyte);
                const room = Math.max(0, 20.0 - curTot);
                const add = Math.min(room, totalSend * (v / srcTot));
                if (add > 1e-6) {
                  dst.electrolyte[lk] = (dst.electrolyte[lk] || 0) + add;
                  movedSum += add;
                }
              }
              return movedSum;
            } else if (srcKind === 'gas') {
              if (!dst.gasIn) dst.gasIn = {};
              let movedSum = 0;
              for (const gk of ['h2', 'o2']) {
                const v = srcMap[gk] || 0;
                if (v <= 1e-6) continue;
                const room = Math.max(0, 1600 - (dst.gasIn[gk] || 0));
                const add = Math.min(room, totalSend * (v / srcTot));
                if (add > 1e-6) {
                  dst.gasIn[gk] = (dst.gasIn[gk] || 0) + add;
                  movedSum += add;
                }
              }
              return movedSum;
            }
            return 0;
          }

          // 4. Direct push into Electrolyzer (liquid water only)
          if (dst.type === 'electrolyzer') {
            if (srcKind !== 'liquid' || !(srcMap.water > 0)) return 0;
            const hDir = typeof dst.h2OutDir === 'number' ? dst.h2OutDir : dst.dir;
            const oDir = typeof dst.o2OutDir === 'number' ? dst.o2OutDir : ((dst.dir + 1) % 4);
            if (fromDir === hDir || fromDir === oDir) return 0;
            const room = Math.max(0, 3.0 - (dst.waterInL || 0));
            const actual = Math.min(room, totalSend * ((srcMap.water || 0) / srcTot));
            if (actual > 1e-6) dst.waterInL = (dst.waterInL || 0) + actual;
            return actual;
          }

          // 5. Direct serial chaining into fluid machines via built-in intake manifold (inFluids)
          let accept = false;
          let inCap = srcKind === 'gas' ? 1400 : 100;
          if (dst.type === 'turbine' && fromDir === (dst.dir + 2) % 4 && srcKind === 'gas') {
            accept = true;
          } else if (dst.type === 'hydro_turbine' && fromDir === (dst.dir + 2) % 4 && srcKind === 'liquid' && (srcMap.water || 0) > 0) {
            accept = true;
          } else if (dst.type === 'compressor' && fromDir === (dst.dir + 2) % 4 && outTier === 'low') {
            accept = true;
          } else if (dst.type === 'regulator' && fromDir === (dst.dir + 2) % 4 && outTier === 'high') {
            accept = true;
            inCap = srcKind === 'gas' ? 8100 : 100;
          } else if (dst.type === 'gas_sep' && srcKind === 'gas') {
            const pDir = typeof dst.pureOutDir === 'number' ? dst.pureOutDir : dst.dir;
            const wDir = typeof dst.wasteOutDir === 'number' ? dst.wasteOutDir : ((dst.dir + 1) % 4);
            if (fromDir !== pDir && fromDir !== wDir) accept = true;
          } else if (dst.type === 'steam_trap' && srcKind === 'liquid' && (srcMap.water || 0) > 0 && fromDir !== dst.dir) {
            accept = true;
          }

          if (!accept) return 0;
          if (!dst.inFluids) dst.inFluids = {};
          const curKind = getFluidMapKind(dst.inFluids);
          if (curKind && curKind !== srcKind) return 0;
          const curTot = getFluidTotal(dst.inFluids);
          const room = Math.max(0, inCap - curTot);
          const actual = Math.min(room, totalSend);
          if (actual <= 1e-6) return 0;
          const frac = actual / srcTot;
          for (const [k, v] of Object.entries(srcMap)) {
            if (v > 0) dst.inFluids[k] = (dst.inFluids[k] || 0) + v * frac;
          }
          const newTot = curTot + actual;
          dst.inTemp = (curTot * (dst.inTemp ?? addTemp) + actual * addTemp) / newTot;
          dst.inPress = Math.max(dst.inPress || 0, outPress);
          return actual;
        };

        const getDirectIntakeProxy = (b) => {
          if (!b.inFluids) return null;
          const tot = getFluidTotal(b.inFluids);
          if (tot <= 0.01) {
            b.inFluids = {};
            b.inPress = 0;
            return null;
          }
          return {
            isDirect: true,
            fluids: b.inFluids,
            temp: b.inTemp ?? AMBIENT_TEMP,
            pressure: b.inPress ?? 0
          };
        };



        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (!b) continue;

            if (isBeltType(b.type)) {
              let working = false;
              let tag = '空载';
              if (b.item && b.type === 'belt') {
                if (stepExposedItemThermals(x, y, b.item, dt)) {
                  b.item = null;
                }
              }
              if (b.item) {
                if (!b.item.moved) {
                  const prevP = b.item.progress;
                  b.item.progress = Math.min(1, b.item.progress + dt * BELT_SPEED);
                  if (b.item.progress > prevP) { working = true; tag = '传输中'; }
                  if (b.item.progress >= 1) {
                    const nx = x + DX[b.dir];
                    const ny = y + DY[b.dir];
                    if (tryInsertItem(nx, ny, b.item.type, b.dir, b.item.temp, b.item.mat || null, b.item.meltProg || 0)) {
                      b.item = null;
                      working = true;
                      tag = '传输中';
                    } else {
                      tag = '出口堵塞';
                    }
                  }
                } else {
                  working = true;
                  tag = '传输中';
                }
              }
              recordBuildingWork(b, dt, working, tag);
            } else if (b.type === 'splitter') {
              let working = false;
              let tag = '空载';
              if (b.item) {
                if (stepExposedItemThermals(x, y, b.item, dt)) {
                  b.item = null;
                }
              }
              if (b.item) {
                if (!b.item.moved) {
                  const prevP = b.item.progress;
                  b.item.progress = Math.min(1, b.item.progress + dt * BELT_SPEED * 1.25);
                  if (b.item.progress > prevP) { working = true; tag = '分流中'; }
                  if (b.item.progress >= 1) {
                    const dirs = [b.dir, (b.dir + 1) % 4, (b.dir + 3) % 4];
                    let sent = false;
                    for (let k = 0; k < 3; k++) {
                      const idx = (b.rr + k) % 3;
                      const d = dirs[idx];
                      const nx = x + DX[d];
                      const ny = y + DY[d];
                      if (tryInsertItem(nx, ny, b.item.type, d, b.item.temp, b.item.mat || null, b.item.meltProg || 0)) {
                        b.item = null;
                        b.rr = (idx + 1) % 3;
                        sent = true;
                        break;
                      }
                    }
                    if (sent) { working = true; tag = '分流中'; }
                    else { tag = '出口堵塞'; }
                  }
                } else {
                  working = true;
                  tag = '分流中';
                }
              }
              recordBuildingWork(b, dt, working, tag);
            } else if (b.type === 'merger') {
              const sides = ['L', 'C', 'R'];
              for (const sd of sides) {
                if (b.inSlots[sd] && stepExposedItemThermals(x, y, b.inSlots[sd], dt)) {
                  b.inSlots[sd] = null;
                }
              }
              if (Array.isArray(b.syncQueue) && b.syncQueue.length > 0) {
                for (let qi = b.syncQueue.length - 1; qi >= 0; qi--) {
                  const qIt = b.syncQueue[qi];
                  if (qIt && typeof qIt === 'object' && stepExposedItemThermals(x, y, qIt, dt)) {
                    b.syncQueue.splice(qi, 1);
                  }
                }
              }
              const nx = x + DX[b.dir];
              const ny = y + DY[b.dir];
              let working = false;
              let tag = '空载';

              if (b.mode === 'sync') {
                const pushQueued = () => {
                  const q = b.syncQueue[0];
                  const qType = typeof q === 'string' ? q : q.type;
                  const qTemp = typeof q === 'object' && q && typeof q.temp === 'number' ? q.temp : AMBIENT_TEMP;
                  const qMat = typeof q === 'object' && q ? (q.mat || null) : null;
                  return tryInsertItem(nx, ny, qType, b.dir, qTemp, qMat);
                };
                // If we have a pending synchronized batch, try to push next item out
                if (b.syncQueue.length > 0) {
                  if (pushQueued()) {
                    b.syncQueue.shift();
                    working = true;
                    tag = '同步放行';
                  } else {
                    tag = '出口堵塞';
                  }
                }
                if (b.syncQueue.length === 0) {
                  const conn = getConnectedMergerSides(x, y, b.dir);
                  if (conn.length > 0 && conn.every(sd => b.inSlots[sd] !== null && !b.inSlots[sd].moved)) {
                    for (const sd of conn) {
                      const sl = b.inSlots[sd];
                      b.syncQueue.push({
                        type: sl.type,
                        temp: typeof sl.temp === 'number' ? sl.temp : AMBIENT_TEMP,
                        mat: sl.mat || null
                      });
                      b.inSlots[sd] = null;
                    }
                    if (b.syncQueue.length > 0 && pushQueued()) {
                      b.syncQueue.shift();
                      working = true;
                      tag = '同步放行';
                    }
                  } else if (sides.some(sd => b.inSlots[sd] !== null)) {
                    tag = '等待缺料侧';
                  }
                }
              } else {
                const ready = sides.filter(sd => b.inSlots[sd] !== null && !b.inSlots[sd].moved);
                if (ready.length > 0) {
                  let chosen = null;
                  if (b.mode === 'alternate') {
                    for (let k = 0; k < 3; k++) {
                      const idx = (b.rr + k) % 3;
                      const sd = sides[idx];
                      if (b.inSlots[sd] && !b.inSlots[sd].moved) {
                        chosen = { sd, nextRr: (idx + 1) % 3 };
                        break;
                      }
                    }
                  } else if (b.mode === 'prio_left') {
                    const order = ['L', 'C', 'R'];
                    const sd = order.find(s0 => b.inSlots[s0] && !b.inSlots[s0].moved);
                    if (sd) chosen = { sd };
                  } else if (b.mode === 'prio_center') {
                    const order = ['C', 'L', 'R'];
                    const sd = order.find(s0 => b.inSlots[s0] && !b.inSlots[s0].moved);
                    if (sd) chosen = { sd };
                  } else if (b.mode === 'prio_right') {
                    const order = ['R', 'C', 'L'];
                    const sd = order.find(s0 => b.inSlots[s0] && !b.inSlots[s0].moved);
                    if (sd) chosen = { sd };
                  } else if (b.mode === 'random') {
                    const sd = ready[Math.floor(Math.random() * ready.length)];
                    chosen = { sd };
                  }

                  if (chosen) {
                    const itemObj = b.inSlots[chosen.sd];
                    if (tryInsertItem(nx, ny, itemObj.type, b.dir, itemObj.temp, itemObj.mat || null)) {
                      b.inSlots[chosen.sd] = null;
                      if (typeof chosen.nextRr === 'number') b.rr = chosen.nextRr;
                      working = true;
                      tag = '合流输出';
                    } else {
                      tag = '出口堵塞';
                    }
                  }
                }
              }
              recordBuildingWork(b, dt, working, tag);
            } else if (b.type === 'storage') {
              let working = false;
              const effOut = getEffectiveStorageOutMask(x, y, b);
              const outDirs = [];
              for (let d = 0; d < 4; d++) {
                if (effOut & (1 << d)) outDirs.push(d);
              }
              let tag = b.items.length === 0 ? '空箱' : (b.outPaused || outDirs.length === 0) ? '仅存储' : '缓存中';
              for (let si = 0; si < b.items.length; si++) {
                if (typeof b.items[si] === 'string') b.items[si] = { type: b.items[si], temp: AMBIENT_TEMP };
                else b.items[si].temp = coolAndEmitEnvHeat(x, y, b.items[si].temp, dt, 0.025, 0.06);
              }
              if (!b.outPaused && outDirs.length > 0 && b.items.length > 0) {
                b.outTimer += dt;
                if (b.outTimer >= STORAGE_OUT_TIME) {
                  let sent = false;
                  const claimedItems = new Set();
                  const dirFilters = {};
                  for (const d of outDirs) {
                    const flt = getPortFilterList(b, d).filter(k => !!ITEMS[k]);
                    dirFilters[d] = flt;
                    for (const k of flt) claimedItems.add(k);
                  }
                  const trySendFromStorage = (onlyFiltered) => {
                    for (let k = 0; k < outDirs.length; k++) {
                      const idx = ((b.rr || 0) + k) % outDirs.length;
                      const d = outDirs[idx];
                      const flt = dirFilters[d];
                      if (onlyFiltered ? flt.length === 0 : flt.length > 0) continue;
                      const nx = x + DX[d];
                      const ny = y + DY[d];
                      if (isIncomingBeltAt(nx, ny, d)) continue;
                      const pickIdx = b.items.findIndex(it => {
                        const ik = storageItemKey(it);
                        return onlyFiltered ? flt.includes(ik) : !claimedItems.has(ik);
                      });
                      if (pickIdx < 0) continue;
                      const itObj = b.items[pickIdx];
                      if (tryInsertItem(nx, ny, storageItemKey(itObj), d, storageItemTemp(itObj), itObj?.mat || null)) {
                        b.items.splice(pickIdx, 1);
                        b.outTimer = 0;
                        b.rr = (idx + 1) % outDirs.length;
                        working = true;
                        sent = true;
                        tag = '输出中';
                        return true;
                      }
                    }
                    return false;
                  };
                  if (!trySendFromStorage(true)) trySendFromStorage(false);
                  if (!sent) {
                    b.outTimer = STORAGE_OUT_TIME;
                    tag = b.items.length >= STORAGE_CAP ? '已满堵塞' : '出口堵塞';
                  }
                } else {
                  working = true;
                  tag = '输出中';
                }
              } else if (b.items.length >= STORAGE_CAP) {
                tag = '已存满';
              }
              recordBuildingWork(b, dt, working, tag);
            } else if (b.type === 'coal_gen') {
              const wasBurning = b.burning;
              if (!b.burning && b.fuelQueue.length > 0) {
                b.fuelQueue.shift();
                b.burning = true;
                b.activeReactionId = 'coal_combustion';
                b.burnTimer = COAL_BURN_TIME;
              }
              if (b.burning) {
                if (!b.activeReactionId) b.activeReactionId = 'coal_combustion';
                b.burnTimer -= dt;
                if (b.burnTimer <= 0) {
                  if (b.fuelQueue.length > 0) {
                    b.fuelQueue.shift();
                    b.burnTimer = COAL_BURN_TIME;
                    b.burning = true;
                  } else {
                    b.burning = false;
                    b.activeReactionId = null;
                    b.burnTimer = 0;
                  }
                }
              }
              if (wasBurning !== b.burning) {
                recomputePowerGrid();
                updateHUD();
              }
            } else if (b.type === 'miner') {
              const ore = getOre(x, y);
              if (!ore) {
                recordBuildingWork(b, dt, false, '无矿脉');
                continue;
              }
              const pFactor = b.powered ? b.powerRatio : 0;
              let working = false;
              if (!b.outputItem && pFactor > 0) {
                working = true;
                b.timer += dt * pFactor;
                if (b.timer >= MINER_TIME) {
                  b.timer = 0;
                  b.outputItem = ore;
                }
              }
              if (b.outputItem) {
                const nx = x + DX[b.dir];
                const ny = y + DY[b.dir];
                if (tryInsertItem(nx, ny, b.outputItem, b.dir)) {
                  b.outputItem = null;
                  working = pFactor > 0;
                }
              }
              const tag = !b.powered ? '未供电' : pFactor <= 0 ? '电网停电' : (working ? (pFactor < 1 ? '电力不足' : '采矿中') : '出口堵塞');
              recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag);
            } else if (isThermalChamber(b.type)) {
              const isFurnace = b.type === 'furnace';
              const pFactor = isFurnace ? 1 : (b.powered ? b.powerRatio : 0);
              if (!Array.isArray(b.solids)) b.solids = [];
              if (!b.gasesIn) b.gasesIn = {};
              if (!b.gasOutBuf) b.gasOutBuf = {};
              if (typeof b.chamberTemp !== 'number') b.chamberTemp = AMBIENT_TEMP;
              const targetT = typeof b.targetTempC === 'number' ? b.targetTempC : 750;

              const cStats = getChamberStats(x, y);
              const chamberTiles = [{ x, y, obj: b }];
              for (const e of cStats.exts) {
                chamberTiles.push({ x: e.x, y: e.y, obj: e.b });
              }

              // 1. Pull reactant gases & liquid water across all connected chamber tiles (host + extensions)
              for (const ct of chamberTiles) {
                for (let d = 0; d < 4; d++) {
                  if (isPortClosed(ct.obj, d) || isChamberDirSolidOut(ct.obj, d) || isChamberDirGasOut(ct.obj, d) || isChamberDirFuelIn(ct.obj, d)) continue;
                  const _cSrc = resolveFluidSourceAcrossBridge(ct.x, ct.y, d);
                  const nb = _cSrc ? _cSrc.b : null;
                  if (!nb || !isFluidContainer(nb.type)) continue;
                  const nbTier = getPressureTier(nb.type);
                  const fMap = ensureFluidsMap(nb);
                  let tookAny = false;
                  const vMult = nb.type === 'valve' ? (nb.open ? (nb.flowRate ?? 1.0) : 0) : 1.0;
                  if (vMult > 0) {
                    const nbOutDir = (d + 2) % 4;
                    if (nbTier === 'low') {
                    for (const gk of ['o2', 'co', 'co2', 'steam', 'h2']) {
                      if ((b.gasesIn[gk] || 0) < cStats.gasInCap && (fMap[gk] || 0) > 0.5 && isTankPortFluidAllowed(_cSrc.x, _cSrc.y, nb, _cSrc.portObj, nbOutDir, gk)) {
                        const take = Math.min(fMap[gk], cStats.gasInCap - (b.gasesIn[gk] || 0), 900 * vMult * dt);
                        fMap[gk] -= take;
                        b.gasesIn[gk] = (b.gasesIn[gk] || 0) + take;
                        if ((nb.temp ?? AMBIENT_TEMP) > b.chamberTemp) {
                          b.chamberTemp += ((nb.temp - b.chamberTemp) * Math.min(0.08, take * 0.00012));
                        }
                        tookAny = true;
                      }
                    }
                    }
                    if ((b.waterInL || 0) < (2.5 + cStats.extCount * 1.5) && (fMap.water || 0) > 0.001 && isTankPortFluidAllowed(_cSrc.x, _cSrc.y, nb, _cSrc.portObj, nbOutDir, 'water')) {
                      const feedRate = nbTier === 'high' ? 3.5 : 2.0;
                      const takeW = Math.min(fMap.water, (2.5 + cStats.extCount * 1.5) - (b.waterInL || 0), feedRate * vMult * dt);
                      fMap.water -= takeW;
                      b.waterInL = (b.waterInL || 0) + takeW;
                      tookAny = true;
                    }
                    if ((b.ch3ohInL || 0) < (2.5 + cStats.extCount * 1.5) && (fMap.ch3oh || 0) > 0.001 && isTankPortFluidAllowed(_cSrc.x, _cSrc.y, nb, _cSrc.portObj, nbOutDir, 'ch3oh')) {
                      const feedRate = nbTier === 'high' ? 3.5 : 2.0;
                      const takeM = Math.min(fMap.ch3oh, (2.5 + cStats.extCount * 1.5) - (b.ch3ohInL || 0), feedRate * vMult * dt);
                      fMap.ch3oh -= takeM;
                      b.ch3ohInL = (b.ch3ohInL || 0) + takeM;
                      tookAny = true;
                    }
                  }
                  if (tookAny) syncLegacyFluidFields(nb);
                }
              }

              // 2. Push buffered output liquids & gases across ALL gasOutMask ports (v40 multi-port + 2-pass whitelist routing)
              const openGasPushPorts = [];
              for (const ct of chamberTiles) {
                for (let d = 0; d < 4; d++) {
                  if (!isChamberDirGasOut(ct.obj, d)) continue;
                  const gx = ct.x + DX[d];
                  const gy = ct.y + DY[d];
                  if (!inBounds(gx, gy)) continue;
                  const gTarget = grid[gy][gx];
                  if (gTarget && (isThermalChamber(gTarget.type) || gTarget.type === 'chamber_ext')) {
                    const gHost = isThermalChamber(gTarget.type) ? { b: gTarget } : getChamberHost(gx, gy);
                    if (gHost && gHost.b === b) continue; // never loop fluid back into own chamber
                  }
                  const flt = getPortFilterList(ct.obj, d).filter(k => !!FLUIDS[k]);
                  openGasPushPorts.push({ ct, d, gx, gy, filter: flt });
                }
              }
              const claimedFluidsAll = new Set();
              for (const p of openGasPushPorts) {
                for (const k of p.filter) claimedFluidsAll.add(k);
              }
              const canExportGasViaPorts = (gk) => openGasPushPorts.some(p => p.filter.length === 0 || p.filter.includes(gk));
              if (openGasPushPorts.length > 0 && b.liqOutBuf && getFluidTotal(b.liqOutBuf) > 0.005) {
                const outT = Math.max(AMBIENT_TEMP, b.gasOutTemp || b.chamberTemp);
                const pushLiqSubset = (p, keys) => {
                  const subMap = {};
                  let subTot = 0;
                  for (const k of keys) {
                    const v = b.liqOutBuf[k] || 0;
                    if (v > 0.002) { subMap[k] = v; subTot += v; }
                  }
                  if (subTot <= 0.005) return;
                  const sentL = pushFluidToTarget(p.gx, p.gy, p.d, subMap, Math.min(subTot, 12 * dt), outT, 'low', 2.4);
                  if (sentL > 1e-5) {
                    const frac = Math.min(1, sentL / subTot);
                    for (const k of Object.keys(subMap)) {
                      b.liqOutBuf[k] = Math.max(0, (b.liqOutBuf[k] || 0) - subMap[k] * frac);
                      if (b.liqOutBuf[k] < 0.002) delete b.liqOutBuf[k];
                    }
                  }
                };
                // Pass A: explicit whitelist ports
                for (const p of openGasPushPorts) {
                  if (p.filter.length === 0) continue;
                  pushLiqSubset(p, p.filter);
                }
                // Pass B: unfiltered auto ports (only unclaimed liquids)
                const autoLiqPorts = openGasPushPorts.filter(p => p.filter.length === 0);
                for (const p of autoLiqPorts) {
                  const unclaimed = Object.keys(b.liqOutBuf).filter(k => (b.liqOutBuf[k] || 0) > 0.005 && !claimedFluidsAll.has(k));
                  if (unclaimed.length === 0) break;
                  pushLiqSubset(p, unclaimed);
                }
              }
              const rawBp = Math.min(cStats.maxBar * 0.96, b.backPressBar || 0);
              const bpEff = isFurnace
                ? ((b.burnTimer || 0) > 0 ? 1.0 : (b.burnEnabled === false ? 0.35 : Math.max(0.35, Math.min(1.0, ((b.chamberTemp ?? AMBIENT_TEMP) - AMBIENT_TEMP) / 600))))
                : pFactor;
              const targetBp = +(rawBp * bpEff).toFixed(2);
              b.effectiveBackPressBar = targetBp;
              const bpOpenFrac = targetBp <= 0.05
                ? 1.0
                : Math.max(0, Math.min(1, ((b.chamberPress || 0) - targetBp) / Math.max(0.4, Math.min(1.0, targetBp * 0.08))));
              if (openGasPushPorts.length > 0 && getFluidTotal(b.gasOutBuf) > 0.01 && bpOpenFrac > 0.01) {
                const outT = Math.max(AMBIENT_TEMP, b.gasOutTemp || b.chamberTemp);
                const outP = Math.max(targetBp > 0 ? targetBp : 1.2, b.chamberPress || 0);
                const getOutTier = (gx, gy) => {
                  const gt = inBounds(gx, gy) ? grid[gy][gx] : null;
                  return (gt && getPressureTier(gt.type) === 'high' && outP >= 3.0) ? 'high' : 'low';
                };
                const pushGasSubset = (p, keys) => {
                  const subMap = {};
                  let subTot = 0;
                  for (const k of keys) {
                    const v = b.gasOutBuf[k] || 0;
                    if (v > 0.01) { subMap[k] = v; subTot += v; }
                  }
                  if (subTot <= 0.01) return false;
                  const sendWant = Math.min(subTot, 1200 * bpOpenFrac * dt);
                  const sent = pushFluidToTarget(p.gx, p.gy, p.d, subMap, sendWant, outT, getOutTier(p.gx, p.gy), outP);
                  if (sent > 1e-4) {
                    const frac = Math.min(1, sent / subTot);
                    for (const k of Object.keys(subMap)) {
                      b.gasOutBuf[k] = Math.max(0, (b.gasOutBuf[k] || 0) - subMap[k] * frac);
                      if (b.gasOutBuf[k] < 0.005) delete b.gasOutBuf[k];
                    }
                    return true;
                  }
                  return false;
                };
                // Pass A: explicit whitelist ports (round-robin start when multiple ports claim same gas)
                const fltGasPorts = openGasPushPorts.filter(p => p.filter.length > 0);
                const rrG = (b.gasPortRR || 0) % Math.max(1, fltGasPorts.length);
                let anyFltGasSent = false;
                for (let i = 0; i < fltGasPorts.length; i++) {
                  const p = fltGasPorts[(rrG + i) % fltGasPorts.length];
                  if (pushGasSubset(p, p.filter)) anyFltGasSent = true;
                }
                if (anyFltGasSent && fltGasPorts.length > 1) b.gasPortRR = (rrG + 1) % fltGasPorts.length;
                // Pass B: auto gas ports (exclude explicitly claimed gases; auto-split distinct gases across multiple auto ports)
                const autoGasPorts = openGasPushPorts.filter(p => p.filter.length === 0);
                const unclaimedKeys = Object.keys(b.gasOutBuf).filter(k => (b.gasOutBuf[k] || 0) > 0.01 && !claimedFluidsAll.has(k));
                for (let apIdx = 0; apIdx < autoGasPorts.length; apIdx++) {
                  const p = autoGasPorts[apIdx];
                  const activeKeys = unclaimedKeys.filter(k => (b.gasOutBuf[k] || 0) > 0.01);
                  if (activeKeys.length === 0) break;
                  if (autoGasPorts.length > 1 && activeKeys.length > 1) {
                    pushGasSubset(p, [activeKeys[apIdx % activeKeys.length]]);
                  } else {
                    pushGasSubset(p, activeKeys);
                  }
                }
              }

              // 3. Thermal dynamics & real chamber pressure via Ideal Gas Law
              let heatCap = 320 + cStats.extCount * 110;
              for (const s of b.solids) {
                const dDef = ITEMS[s.type];
                if (dDef) heatCap += (dDef.massG * (dDef.cp || 0.5)) * 0.22;
              }
              heatCap += (b.waterInL || 0) * 1000 * (FLUIDS.water.cp || 4.184) * 0.15;

              let heating = false;
              if (isFurnace) {
                if (!Array.isArray(b.fuelBuf)) b.fuelBuf = [];
                const hasFuelPort = chamberTiles.some(ct => typeof ct.obj.fuelInDir === 'number' && ct.obj.fuelInDir >= 0 && !isPortClosed(ct.obj, ct.obj.fuelInDir));
                // Continuous firebox combustion: strictly burns isolated fuelBuf when fuelInDir is set (never reacts with chamber steam/ores!)
                if ((b.burnTimer || 0) <= 0.05 && b.burnEnabled !== false && b.chamberTemp < 979) {
                  const fIdx = b.fuelBuf.findIndex(s => !!FUEL_SPECS[s.type]);
                  if (fIdx >= 0) {
                    const fItem = b.fuelBuf.splice(fIdx, 1)[0];
                    const fSpec = FUEL_SPECS[fItem.type] || FUEL_SPECS.coal;
                    b.activeFuelId = fSpec.id;
                    b.burnTimer = (b.burnTimer || 0) + fSpec.burnTime;
                  } else if (!hasFuelPort) {
                    const coalIdx = b.solids.findIndex(s => !!FUEL_SPECS[s.type]);
                    if (coalIdx >= 0) {
                      const fItem = b.solids.splice(coalIdx, 1)[0];
                      const fSpec = FUEL_SPECS[fItem.type] || FUEL_SPECS.coal;
                      b.activeFuelId = fSpec.id;
                      b.burnTimer = (b.burnTimer || 0) + fSpec.burnTime;
                    }
                  }
                }
                if ((b.burnTimer || 0) > 0) {
                  const fSpec = FUEL_SPECS[b.activeFuelId] || FUEL_SPECS.coal;
                  const damper = b.chamberTemp >= 975 ? Math.max(0.18, (982 - b.chamberTemp) / 7) : 1.0;
                  const burnStep = Math.min(b.burnTimer, dt * damper);
                  b.burnTimer = Math.max(0, b.burnTimer - burnStep);
                  const dT = ((fSpec.heatPower * 3200) / Math.max(250, heatCap)) * burnStep;
                  b.chamberTemp = Math.min(980, b.chamberTemp + dT);
                  heating = true;
                  // When dedicated fuel port is used, firebox flue exhaust stays isolated from the reaction chamber!
                  if (!hasFuelPort && fSpec.co2PerUnit > 0) {
                    const gx = x + DX[gOutDir], gy = y + DY[gOutDir];
                    const gNb = inBounds(gx, gy) ? grid[gy][gx] : null;
                    if (gNb && (isFluidContainer(gNb.type) || gNb.type === 'vent')) {
                      b.gasOutBuf.co2 = (b.gasOutBuf.co2 || 0) + (fSpec.co2PerUnit / fSpec.burnTime) * burnStep;
                      b.gasOutTemp = Math.max(450, b.chamberTemp);
                    }
                  }
                }
              } else if (!isFurnace) {
                const envT = getEnvTemp(x, y);
                const rawSetT = targetT >= 9000 ? SMELTER_MAX_TEMP_C : Math.min(SMELTER_MAX_TEMP_C, Math.max(0, targetT));
                const effTargetT = rawSetT <= 0 ? 0 : (envT + (rawSetT - envT) * pFactor);
                b.effectiveTargetTempC = Math.round(effTargetT);
                if (rawSetT > 0 && pFactor > 0) {
                  if (b.chamberTemp < effTargetT) {
                    const boost = rawSetT >= 1300 ? 2.6 : 1.0;
                    const dT = ((POWER_DEMAND.smelter * 3200 * boost * pFactor) / Math.max(250, heatCap)) * dt;
                    b.chamberTemp = Math.min(effTargetT, b.chamberTemp + dT);
                    heating = true;
                  } else if (b.chamberTemp > effTargetT) {
                    // Active thermostat heat rejection when exothermic reactions push chamber above effective setpoint
                    const overT = b.chamberTemp - effTargetT;
                    const regDrop = Math.min(overT, overT * 2.4 * pFactor * dt);
                    b.chamberTemp -= regDrop;
                    addEnvHeat(x, y, regDrop * 0.25);
                  }
                }
              }
              const effHeatCap = Math.max(250, heatCap);
              const chamberCoolRate = (0.024 * cStats.coolMult * 320) / effHeatCap;
              b.chamberTemp = coolAndEmitEnvHeat(x, y, b.chamberTemp, dt, chamberCoolRate, 0.45 * (effHeatCap / 320));

              let inFlightGasSL = 0;
              if (b.activeRuleId) {
                const actRule = CHEMICAL_REACTIONS[b.activeRuleId];
                if (actRule && actRule.gasInputs) {
                  const remFrac = Math.max(0, 1 - Math.min(1, b.progress || 0));
                  for (const amt of Object.values(actRule.gasInputs)) inFlightGasSL += amt * remFrac;
                }
              }
              const totChamberGasSL = getFluidTotal(b.gasesIn) + getFluidTotal(b.gasOutBuf) + inFlightGasSL;
              const tChamberK = Math.max(50, b.chamberTemp + 273.15);
              const pChamberAbs = (totChamberGasSL / cStats.geoVolL) * (tChamberK / 298.15);
              b.chamberPress = totChamberGasSL > 1 ? +Math.min(cStats.maxBar, Math.max(0, pChamberAbs - 1.0)).toFixed(2) : 0;

              // 3b. Continuous smooth boiling for liquid water (realistic boiler physics, zero 1.2s pulsing!)
              const gasBlocked = getFluidTotal(b.gasOutBuf) >= cStats.gasOutBlock;
              const boilPtC = getFluidPhasePoints('water', b.chamberPress || 0).boilC;
              b.boilingNow = false;
              if ((b.waterInL || 0) > 0.002 && b.chamberTemp >= boilPtC + 0.5 && !gasBlocked) {
                const superheat = Math.min(2.4, Math.max(0.45, (b.chamberTemp - boilPtC) / 180));
                const boilL = Math.min(b.waterInL, 0.42 * superheat * dt);
                if (boilL > 1e-5) {
                  const steamSL = boilL * 1358.7; // exact mass conservation: 1 L water = 1358.7 SL steam
                  b.waterInL = Math.max(0, b.waterInL - boilL);
                  b.gasOutBuf.steam = (b.gasOutBuf.steam || 0) + steamSL;
                  b.gasOutTemp = b.chamberTemp;
                  b.chamberTemp = Math.max(boilPtC, b.chamberTemp - (boilL * 64000) / effHeatCap);
                  b.boilingNow = true;
                  if (!b.activeRuleId) b.lastRuleId = 'water_vaporization';
                }
              }

              // 3b2. Continuous coal-bed water-gasification (C + H2O(g) -> CO + H2 at >=800°C):
              // Eliminates 1020SL batch bursts / 2.5s waiting gaps while keeping exact 1:1020:1020:1020 stoichiometry!
              b.gasifyingNow = false;
              const wgReqT = Math.max(150, 800 - cStats.tempReduction);
              if (!gasBlocked && openGasPushPorts.length > 0 && b.chamberTemp >= wgReqT) {
                const availWgSteam = (b.gasesIn.steam || 0) + (b.gasOutBuf.steam || 0);
                const hasCoalBed = (b.gasifyCoalRem || 0) > 1e-4 || b.solids.some(s => s.type === 'coal');
                if (availWgSteam > 0.5 && hasCoalBed) {
                  const maxRateSL = (1020 / 1.5) * cStats.speedMult * dt;
                  const reactSL = Math.min(availWgSteam, maxRateSL);
                  const coalNeed = reactSL / 1020;
                  if ((b.gasifyCoalRem || 0) < coalNeed) {
                    const ci = b.solids.findIndex(s => s.type === 'coal');
                    if (ci >= 0) {
                      b.solids.splice(ci, 1);
                      b.gasifyCoalRem = (b.gasifyCoalRem || 0) + 1.0;
                    }
                  }
                  const actualCoal = Math.min(coalNeed, b.gasifyCoalRem || 0);
                  const actualSL = actualCoal * 1020;
                  if (actualSL > 0.05) {
                    b.gasifyCoalRem = Math.max(0, (b.gasifyCoalRem || 0) - actualCoal);
                    let remS = actualSL;
                    const fromIn = Math.min(b.gasesIn.steam || 0, remS);
                    b.gasesIn.steam = Math.max(0, (b.gasesIn.steam || 0) - fromIn);
                    if (b.gasesIn.steam < 0.005) delete b.gasesIn.steam;
                    remS -= fromIn;
                    if (remS > 0 && (b.gasOutBuf.steam || 0) > 0) {
                      b.gasOutBuf.steam = Math.max(0, b.gasOutBuf.steam - remS);
                      if (b.gasOutBuf.steam < 0.005) delete b.gasOutBuf.steam;
                    }
                    b.gasOutBuf.co = (b.gasOutBuf.co || 0) + actualSL;
                    b.gasOutBuf.h2 = (b.gasOutBuf.h2 || 0) + actualSL;
                    b.gasOutTemp = b.chamberTemp;
                    b.chamberTemp = Math.max(-40, b.chamberTemp - 65 * actualCoal);
                    b.gasifyingNow = true;
                    if (!b.activeRuleId) b.lastRuleId = 'water_gas_reaction';
                  }
                }
              }

              // 3b3. Continuous coal-bed Boudouard reduction (C + CO2 -> 2CO at >=850°C):
              const boudReqT = Math.max(150, 850 - cStats.tempReduction);
              if (!gasBlocked && openGasPushPorts.length > 0 && b.chamberTemp >= boudReqT) {
                const availCo2 = (b.gasesIn.co2 || 0) + (b.gasOutBuf.co2 || 0);
                const hasCoalBed = (b.gasifyCoalRem || 0) > 1e-4 || b.solids.some(s => s.type === 'coal');
                if (availCo2 > 0.5 && hasCoalBed) {
                  const maxRateSL = (1020 / 1.5) * cStats.speedMult * dt;
                  const reactSL = Math.min(availCo2, maxRateSL);
                  const coalNeed = reactSL / 1020;
                  if ((b.gasifyCoalRem || 0) < coalNeed) {
                    const ci = b.solids.findIndex(s => s.type === 'coal');
                    if (ci >= 0) {
                      b.solids.splice(ci, 1);
                      b.gasifyCoalRem = (b.gasifyCoalRem || 0) + 1.0;
                    }
                  }
                  const actualCoal = Math.min(coalNeed, b.gasifyCoalRem || 0);
                  const actualSL = actualCoal * 1020;
                  if (actualSL > 0.05) {
                    b.gasifyCoalRem = Math.max(0, (b.gasifyCoalRem || 0) - actualCoal);
                    let remC = actualSL;
                    const fromIn = Math.min(b.gasesIn.co2 || 0, remC);
                    b.gasesIn.co2 = Math.max(0, (b.gasesIn.co2 || 0) - fromIn);
                    if (b.gasesIn.co2 < 0.005) delete b.gasesIn.co2;
                    remC -= fromIn;
                    if (remC > 0 && (b.gasOutBuf.co2 || 0) > 0) {
                      b.gasOutBuf.co2 = Math.max(0, b.gasOutBuf.co2 - remC);
                      if (b.gasOutBuf.co2 < 0.005) delete b.gasOutBuf.co2;
                    }
                    b.gasOutBuf.co = (b.gasOutBuf.co || 0) + actualSL * 2;
                    b.gasOutTemp = b.chamberTemp;
                    b.chamberTemp = Math.max(-40, b.chamberTemp - 75 * actualCoal);
                    b.gasifyingNow = true;
                    if (!b.activeRuleId) b.lastRuleId = 'boudouard_reaction';
                  }
                }
              }

              // 3b4. Continuous coal-bed oxidation (2C + O2 -> 2CO under high-carbon/limited-O2, or C + O2 -> CO2):
              b.combustingNow = false;
              const combReqT = Math.max(150, 450 - cStats.tempReduction);
              if (!gasBlocked && openGasPushPorts.length > 0 && b.chamberTemp >= combReqT) {
                const availO2 = (b.gasesIn.o2 || 0) + (b.gasOutBuf.o2 || 0);
                const coalCount = b.solids.filter(s => s.type === 'coal').length;
                const hasCoalBed = (b.gasifyCoalRem || 0) > 1e-4 || coalCount > 0;
                if (availO2 > 0.5 && hasCoalBed) {
                  const partialReqT = Math.max(150, 550 - cStats.tempReduction);
                  const highCarbReqT = Math.max(150, 650 - cStats.tempReduction);
                  const effCoalBeds = coalCount + ((b.gasifyCoalRem || 0) > 0.1 ? 1 : 0);
                  const o2RateLS = availO2 / Math.max(0.016, dt);
                  const isHighCarbon = effCoalBeds >= 2 && b.chamberTemp >= highCarbReqT;
                  const isLimitedO2 = o2RateLS < 360;
                  const doPartial = b.chamberTemp >= partialReqT && b.gasFilter !== 'co2' && (isHighCarbon || isLimitedO2 || b.gasFilter === 'co');
                  const o2PerCoal = doPartial ? 510 : 1020;
                  const maxRateSL = (o2PerCoal / 1.4) * cStats.speedMult * dt;
                  const reactSL = Math.min(availO2, maxRateSL);
                  const coalNeed = reactSL / o2PerCoal;
                  if ((b.gasifyCoalRem || 0) < coalNeed) {
                    const ci = b.solids.findIndex(s => s.type === 'coal');
                    if (ci >= 0) {
                      b.solids.splice(ci, 1);
                      b.gasifyCoalRem = (b.gasifyCoalRem || 0) + 1.0;
                    }
                  }
                  const actualCoal = Math.min(coalNeed, b.gasifyCoalRem || 0);
                  const actualO2 = actualCoal * o2PerCoal;
                  if (actualO2 > 0.05) {
                    b.gasifyCoalRem = Math.max(0, (b.gasifyCoalRem || 0) - actualCoal);
                    let remO = actualO2;
                    const fromIn = Math.min(b.gasesIn.o2 || 0, remO);
                    b.gasesIn.o2 = Math.max(0, (b.gasesIn.o2 || 0) - fromIn);
                    if (b.gasesIn.o2 < 0.005) delete b.gasesIn.o2;
                    remO -= fromIn;
                    if (remO > 0 && (b.gasOutBuf.o2 || 0) > 0) {
                      b.gasOutBuf.o2 = Math.max(0, b.gasOutBuf.o2 - remO);
                      if (b.gasOutBuf.o2 < 0.005) delete b.gasOutBuf.o2;
                    }
                    if (doPartial) {
                      b.gasOutBuf.co = (b.gasOutBuf.co || 0) + actualCoal * 1020;
                      b.chamberTemp = Math.min(3200, b.chamberTemp + 85 * actualCoal);
                      if (!b.activeRuleId) b.lastRuleId = 'coal_partial_combustion';
                    } else {
                      b.gasOutBuf.co2 = (b.gasOutBuf.co2 || 0) + actualCoal * 1020;
                      b.chamberTemp = Math.min(3200, b.chamberTemp + 190 * actualCoal);
                      if (!b.activeRuleId) b.lastRuleId = 'coal_complete_combustion';
                    }
                    b.gasOutTemp = b.chamberTemp;
                    b.combustingNow = true;
                  }
                }
              }

              if (!Array.isArray(b.outputQueue)) b.outputQueue = [];
              if (b.outputItem) { b.outputQueue.push({ type: b.outputItem, temp: b.outputTemp ?? b.chamberTemp }); b.outputItem = null; }

              // Count usable open solid & gas output ports across the entire chamber system (host + extensions, multi-port v40)
              const openSolidPorts = [];
              const openGasPorts = [];
              for (const ct of chamberTiles) {
                for (let d = 0; d < 4; d++) {
                  const nx = ct.x + DX[d], ny = ct.y + DY[d];
                  const isInt = inBounds(nx, ny) && grid[ny][nx] && (isThermalChamber(grid[ny][nx].type) || grid[ny][nx].type === 'chamber_ext');
                  if (isInt) continue;
                  if (isChamberDirSolidOut(ct.obj, d)) {
                    openSolidPorts.push({ ct, d, sx: nx, sy: ny, filter: getPortFilterList(ct.obj, d).filter(k => !!ITEMS[k]) });
                  } else if (isChamberDirGasOut(ct.obj, d)) {
                    openGasPorts.push({ ct, d, gx: nx, gy: ny, filter: getPortFilterList(ct.obj, d).filter(k => !!FLUIDS[k]) });
                  }
                }
              }

              // 3c. Emergent remelting of composed cast solids (e.g. ice gears -> water, alloy gears -> molten alloy!)
              if (!b.liqOutBuf) b.liqOutBuf = {};
              tryRemeltComposedSolids(b, b.liqOutBuf, b.chamberTemp, true);

              // 4. Emergent chemical rule matching purely by (chamberTemp, chamberPress, reactants, catalyst, C/O ratio)
              b.portWarn = '';
              b.pendingRuleId = null;
              const outQueueFull = b.outputQueue.length >= (4 + cStats.extCount * 2);
              if (!b.activeRuleId && !outQueueFull) {
                for (const rule of EMERGENT_RULES) {
                  if (rule.id === 'water_vaporization' || rule.id === 'water_gas_reaction' || rule.id === 'boudouard_reaction' || rule.id === 'coal_partial_combustion' || rule.id === 'coal_complete_combustion') continue; // handled continuously in step 3b/3b2/3b3/3b4 above
                  if (gasBlocked) {
                    if (!rule.gasInputs) continue;
                    let drawFromOut = 0;
                    for (const [gk, amt] of Object.entries(rule.gasInputs)) {
                      drawFromOut += Math.min(b.gasOutBuf[gk] || 0, amt);
                    }
                    const outGasSum = rule.gasOutputs ? Object.values(rule.gasOutputs).reduce((s, v) => s + v, 0) : 0;
                    const outAllExportable = !rule.gasOutputs || Object.keys(rule.gasOutputs).every(gk => canExportGasViaPorts(gk));
                    if (drawFromOut <= 0.5 || (outGasSum > drawFromOut + 0.5 && !outAllExportable)) continue;
                  }
                  const reqTemp = rule.useBoilPoint
                    ? getFluidPhasePoints(rule.useBoilPoint, b.chamberPress || 0).boilC
                    : Math.max(150, rule.minTempC - cStats.tempReduction);
                  if (b.chamberTemp + 0.5 < reqTemp) continue;
                  if (rule.minPressBar && (b.chamberPress || 0) + 0.05 < rule.minPressBar) continue;
                  let ok = true;
                  if (rule.liquidInputs) {
                    for (const [lk, amt] of Object.entries(rule.liquidInputs)) {
                      if (lk === 'water' && (b.waterInL || 0) < amt) { ok = false; break; }
                      if (lk === 'ch3oh' && (b.ch3ohInL || 0) < amt) { ok = false; break; }
                    }
                  }
                  if (ok && rule.solidInputs) {
                    for (const [sk, cnt] of Object.entries(rule.solidInputs)) {
                      const have = b.solids.filter(s => s.type === sk).length;
                      if (have < cnt) { ok = false; break; }
                    }
                  }
                  const availGas = (gk) => (b.gasesIn[gk] || 0) + (b.gasOutBuf[gk] || 0);
                  if (ok && rule.gasInputs) {
                    for (const [gk, amt] of Object.entries(rule.gasInputs)) {
                      if (availGas(gk) < amt) { ok = false; break; }
                    }
                  }
                  if (ok && rule.highCarbonOrLimitedO2) {
                    const o2Now = availGas('o2');
                    const coalNow = b.solids.filter(s => s.type === 'coal').length;
                    const isLimitedO2 = o2Now < 1020;
                    const isHighCarbon = coalNow >= 2 && b.chamberTemp >= 650;
                    if (!isLimitedO2 && !isHighCarbon) ok = false;
                  }
                  if (ok && rule.maxGasIn) {
                    for (const [gk, maxAmt] of Object.entries(rule.maxGasIn)) {
                      if (availGas(gk) >= maxAmt) { ok = false; break; }
                    }
                  }
                  if (ok) {
                    // Check if output species count exceeds usable output ports -> prompt player to add extension modules!
                    const outSolidsList = rule.solidOutputs ? rule.solidOutputs : (rule.primaryOutput ? [rule.primaryOutput] : []);
                    const needSolidKinds = new Set(outSolidsList).size;
                    const needGasKinds = rule.gasOutputs ? Object.keys(rule.gasOutputs).length : 0;
                    if (needSolidKinds > openSolidPorts.length) {
                      b.pendingRuleId = rule.id;
                      b.portWarn = `需 ${needSolidKinds} 个固出口（当前 ${openSolidPorts.length} 个），可在「🔌 接口」多开固出口或拼接扩展腔体`;
                      continue;
                    }
                    if (needGasKinds > 0 && openGasPorts.length === 0) {
                      b.pendingRuleId = rule.id;
                      b.portWarn = '反应产气但无可用气出口，请配置流出端口或「➕ 扩展腔体」';
                      continue;
                    }
                    // Consume reactants (gases drawn from gasesIn first, then gasOutBuf for in-chamber chaining)
                    if (rule.liquidInputs && rule.liquidInputs.water) {
                      b.waterInL = Math.max(0, (b.waterInL || 0) - rule.liquidInputs.water);
                    }
                    if (rule.liquidInputs && rule.liquidInputs.ch3oh) {
                      b.ch3ohInL = Math.max(0, (b.ch3ohInL || 0) - rule.liquidInputs.ch3oh);
                    }
                    if (rule.solidInputs) {
                      for (const [sk, cnt] of Object.entries(rule.solidInputs)) {
                        let rem = cnt;
                        for (let i = 0; i < b.solids.length && rem > 0; ) {
                          if (b.solids[i].type === sk) { b.solids.splice(i, 1); rem--; }
                          else i++;
                        }
                      }
                    }
                    if (rule.gasInputs) {
                      for (const [gk, amt] of Object.entries(rule.gasInputs)) {
                        let need = amt;
                        const preferOutBuf = gasBlocked || !canExportGasViaPorts(gk);
                        if (preferOutBuf) {
                          const fromOut = Math.min(b.gasOutBuf[gk] || 0, need);
                          if (fromOut > 0) {
                            b.gasOutBuf[gk] = Math.max(0, (b.gasOutBuf[gk] || 0) - fromOut);
                            if (b.gasOutBuf[gk] < 0.005) delete b.gasOutBuf[gk];
                            need -= fromOut;
                          }
                          if (need > 0 && (b.gasesIn[gk] || 0) > 0) {
                            b.gasesIn[gk] = Math.max(0, b.gasesIn[gk] - need);
                            if (b.gasesIn[gk] < 0.005) delete b.gasesIn[gk];
                          }
                        } else {
                          const fromIn = Math.min(b.gasesIn[gk] || 0, need);
                          b.gasesIn[gk] = Math.max(0, (b.gasesIn[gk] || 0) - fromIn);
                          if (b.gasesIn[gk] < 0.005) delete b.gasesIn[gk];
                          need -= fromIn;
                          if (need > 0 && (b.gasOutBuf[gk] || 0) > 0) {
                            b.gasOutBuf[gk] = Math.max(0, b.gasOutBuf[gk] - need);
                            if (b.gasOutBuf[gk] < 0.005) delete b.gasOutBuf[gk];
                          }
                        }
                      }
                    }
                    b.activeRuleId = rule.id;
                    b.lastRuleId = rule.id;
                    b.progress = 0;
                    break;
                  }
                }
              }

              // 5. Reaction kinetics & enthalpy feedback (runs on chamber temperature even without electricity!)
              let working = false;
              if (b.activeRuleId) {
                const rule = CHEMICAL_REACTIONS[b.activeRuleId];
                if (rule) {
                  working = true;
                  const prevProg = Math.min(1, Math.max(0, b.progress || 0));
                  const nextProg = Math.min(1, prevProg + (dt * cStats.speedMult) / (rule.duration || SMELT_TIME));
                  const dProg = Math.max(0, nextProg - prevProg);
                  b.progress = nextProg;
                  if (dProg > 0) {
                    if (rule.deltaTempC) {
                      b.chamberTemp = Math.max(AMBIENT_TEMP, Math.min(3200, b.chamberTemp + rule.deltaTempC * dProg));
                    }
                    if (rule.gasOutputs) {
                      for (const [gk, gAmt] of Object.entries(rule.gasOutputs)) {
                        b.gasOutBuf[gk] = (b.gasOutBuf[gk] || 0) + gAmt * dProg;
                      }
                      b.gasOutTemp = b.chamberTemp;
                    }
                    if (rule.liquidOutputs) {
                      if (!b.liqOutBuf) b.liqOutBuf = {};
                      for (const [lk, lAmt] of Object.entries(rule.liquidOutputs)) {
                        b.liqOutBuf[lk] = (b.liqOutBuf[lk] || 0) + lAmt * dProg;
                      }
                      b.gasOutTemp = b.chamberTemp;
                    }
                  }
                  if (b.progress >= 1) {
                    const outSolidsList = rule.solidOutputs ? rule.solidOutputs : (rule.primaryOutput ? [rule.primaryOutput] : []);
                    for (const outKey of outSolidsList) {
                      const evOut = evalSolidEntity({ type: outKey });
                      let outTemp = b.chamberTemp;
                      if (evOut && typeof evOut.meltC === 'number' && outTemp > evOut.meltC - 15) {
                        outTemp = Math.max(AMBIENT_TEMP, Math.min(outTemp, evOut.meltC - 15));
                      }
                      b.outputQueue.push({ type: outKey, temp: outTemp });
                    }
                    b.activeRuleId = null;
                    b.progress = 0;
                  }
                } else {
                  b.activeRuleId = null;
                }
              }

              if (b.outputQueue.length > 0 && openSolidPorts.length > 0) {
                // v40 2-Pass Whitelist Routing across all open solid output ports
                const claimedSolids = new Set();
                for (const p of openSolidPorts) {
                  for (const k of p.filter) claimedSolids.add(k);
                }
                const fltSolidPorts = openSolidPorts.filter(p => p.filter.length > 0);
                const rrS = (b.solidPortRR || 0) % Math.max(1, fltSolidPorts.length);
                let anyFltSolidSent = false;
                for (let i = 0; i < fltSolidPorts.length && b.outputQueue.length > 0; i++) {
                  const p = fltSolidPorts[(rrS + i) % fltSolidPorts.length];
                  const pickIdx = b.outputQueue.findIndex(it => p.filter.includes(it.type));
                  if (pickIdx >= 0) {
                    const itemObj = b.outputQueue[pickIdx];
                    if (tryInsertItem(p.sx, p.sy, itemObj.type, p.d, itemObj.temp ?? b.chamberTemp, itemObj.mat || null)) {
                      b.outputQueue.splice(pickIdx, 1);
                      anyFltSolidSent = true;
                    }
                  }
                }
                if (anyFltSolidSent && fltSolidPorts.length > 1) b.solidPortRR = (rrS + 1) % fltSolidPorts.length;
                const autoSolidPorts = openSolidPorts.filter(p => p.filter.length === 0);
                if (autoSolidPorts.length > 0 && b.outputQueue.length > 0) {
                  const unclaimedKinds = [...new Set(b.outputQueue.map(it => it.type).filter(t => !claimedSolids.has(t)))];
                  for (let aIdx = 0; aIdx < autoSolidPorts.length && b.outputQueue.length > 0; aIdx++) {
                    const p = autoSolidPorts[aIdx];
                    let pickIdx = -1;
                    if (unclaimedKinds.length > 0) {
                      const prefKind = unclaimedKinds[aIdx % unclaimedKinds.length];
                      pickIdx = b.outputQueue.findIndex(it => it.type === prefKind);
                      if (pickIdx < 0) pickIdx = b.outputQueue.findIndex(it => !claimedSolids.has(it.type));
                    }
                    if (pickIdx >= 0) {
                      const itemObj = b.outputQueue[pickIdx];
                      if (tryInsertItem(p.sx, p.sy, itemObj.type, p.d, itemObj.temp ?? b.chamberTemp, itemObj.mat || null)) {
                        b.outputQueue.splice(pickIdx, 1);
                      }
                    }
                  }
                }
              }

              // 5b. Thermal Gas Heating Pass-Through: dynamically protect all potential reactant gases from EMERGENT_RULES;
              // only truly non-reacting gases pass through heated to chamberTemp (e.g. steam superheating).
              let superheating = false;
              if (!gasBlocked && openGasPushPorts.length > 0 && b.chamberTemp >= 150) {
                const protectedGases = new Set();
                const effectiveMaxT = Math.max(b.chamberTemp, (!isFurnace && b.powered && targetT > 0) ? targetT : (isFurnace && b.burnEnabled !== false ? 950 : b.chamberTemp));
                for (const rule of EMERGENT_RULES) {
                  if (!rule.gasInputs) continue;
                  const reqT = Math.max(150, (rule.minTempC || 150) - cStats.tempReduction);
                  if (effectiveMaxT + 10 < reqT) continue;
                  const gasKeys = Object.keys(rule.gasInputs);
                  if (rule.solidInputs) {
                    let solidsMatch = true;
                    for (const sk of Object.keys(rule.solidInputs)) {
                      const hasSolid = b.solids.some(s => s.type === sk) || (sk === 'coal' && (b.gasifyCoalRem || 0) > 1e-4);
                      if (!hasSolid) { solidsMatch = false; break; }
                    }
                    if (solidsMatch) {
                      for (const gk of gasKeys) protectedGases.add(gk);
                    }
                  } else if (gasKeys.length >= 2) {
                    // Pure gas-phase reaction (e.g. H2 + O2, CO2 + H2): protect when at least 2 partner gases are present
                    let presentCnt = 0;
                    for (const gk of gasKeys) {
                      if (((b.gasesIn[gk] || 0) + (b.gasOutBuf[gk] || 0)) > 0.5) presentCnt++;
                    }
                    if (presentCnt >= 2) {
                      for (const gk of gasKeys) protectedGases.add(gk);
                    }
                  }
                }
                for (const [gk, amt] of Object.entries(b.gasesIn)) {
                  if (amt <= 0.5 || protectedGases.has(gk) || !canExportGasViaPorts(gk)) continue;
                  const passSL = Math.min(amt, 900 * dt);
                  if (passSL > 0.05) {
                    b.gasesIn[gk] = Math.max(0, amt - passSL);
                    if (b.gasesIn[gk] < 0.005) delete b.gasesIn[gk];
                    b.gasOutBuf[gk] = (b.gasOutBuf[gk] || 0) + passSL;
                    b.gasOutTemp = b.chamberTemp;
                    // Realistic sensible heat absorption from chamber wall
                    const cpG = (FLUIDS[gk] && FLUIDS[gk].cp) || 1.2;
                    b.chamberTemp = Math.max(120, b.chamberTemp - passSL * cpG * 0.006);
                    superheating = true;
                  }
                }
              }

              const tag = b.portWarn ? '接口不足(需扩腔)'
                : working ? '反应中'
                : b.combustingNow ? '煤炭氧化中'
                : b.gasifyingNow ? '碳床气化中'
                : b.boilingNow ? '沸腾产汽中'
                : superheating ? '气体加热中'
                : outQueueFull ? '固口堵塞'
                : gasBlocked ? '气口堵塞'
                : (!isFurnace && targetT > 0 && !b.powered) ? '未供电'
                : (!isFurnace && targetT > 0 && pFactor <= 0) ? '电网停电'
                : heating ? (isFurnace ? '燃煤升温' : '升温中')
                : (isFurnace ? (b.burnEnabled === false ? '点火关闭' : (b.chamberTemp >= 950 ? '高温恒温' : '待加煤炭')) : (targetT === 0 ? '加热关闭' : '恒温待料'));
              recordBuildingWork(b, dt, working || b.boilingNow || b.gasifyingNow || b.combustingNow || superheating || (isFurnace && heating), tag);
            } else if (b.type === 'packer') {
              if (!Array.isArray(b.buf)) b.buf = [];
              if (!Array.isArray(b.outQueue)) b.outQueue = [];
              const ox = x + DX[b.dir];
              const oy = y + DY[b.dir];
              let working = false;
              let tag = b.mode === 'unpack' ? '待拆包' : '待料';

              const tryFlushPackerOut = () => {
                if (b.outQueue.length === 0) return false;
                const head = b.outQueue[0];
                if (tryInsertItem(ox, oy, head.type, b.dir, head.temp ?? AMBIENT_TEMP, head.mat || null, head.meltProg || 0)) {
                  b.outQueue.shift();
                  return true;
                }
                return false;
              };

              const sealPackage = (itemsList) => {
                let massSum = 0, tempWeighted = 0;
                const cloned = itemsList.map(it => {
                  const ev = evalSolidEntity(it);
                  const m = (ev && ev.massG) || 500;
                  const t = typeof it.temp === 'number' ? it.temp : AMBIENT_TEMP;
                  massSum += m;
                  tempWeighted += m * t;
                  return { type: it.type, temp: t, mat: cloneSolidMat(it.mat) };
                });
                const avgT = massSum > 0 ? (tempWeighted / massSum) : AMBIENT_TEMP;
                return {
                  type: 'package',
                  temp: avgT,
                  mat: { kind: 'package', items: cloned },
                  meltProg: 0
                };
              };

              if (b.mode === 'unpack') {
                if (b.outQueue.length > 0) {
                  if (tryFlushPackerOut()) {
                    working = true;
                    tag = `解包中 (余${b.outQueue.length})`;
                  } else {
                    tag = '出口堵塞';
                  }
                }
              } else {
                if (b.outQueue.length > 0) {
                  if (tryFlushPackerOut()) working = true;
                }
                if (b.packPolicy === 'timer') {
                  const interval = Math.max(0.5, Number(b.packIntervalSec) || PACKER_DEFAULT_INTERVAL);
                  if (b.buf.length > 0) {
                    b.packTimer = (b.packTimer || 0) + dt;
                    working = true;
                    if (b.packTimer >= interval && b.outQueue.length < 2) {
                      const batch = b.buf.splice(0, PACKER_MAX_ITEMS);
                      b.outQueue.push(sealPackage(batch));
                      b.packTimer = 0;
                      tryFlushPackerOut();
                      tag = '定时发包';
                    } else if (b.buf.length >= PACKER_MAX_ITEMS) {
                      tag = `满载等待 (${Math.max(0, interval - b.packTimer).toFixed(1)}s)`;
                    } else {
                      tag = `定时集包 ${b.buf.length}/${PACKER_MAX_ITEMS} (${Math.max(0, interval - b.packTimer).toFixed(1)}s)`;
                    }
                  } else {
                    b.packTimer = 0;
                    tag = b.outQueue.length > 0 ? '出口堵塞' : '待料';
                  }
                } else {
                  const targetCnt = Math.max(1, Math.min(PACKER_MAX_ITEMS, Math.round(b.packTargetCount || PACKER_DEFAULT_COUNT)));
                  b.packTimer = 0;
                  if (b.buf.length >= targetCnt && b.outQueue.length < 2) {
                    const batch = b.buf.splice(0, targetCnt);
                    b.outQueue.push(sealPackage(batch));
                    tryFlushPackerOut();
                    working = true;
                    tag = '定量发包';
                  } else if (b.buf.length > 0) {
                    tag = `定量集包 ${b.buf.length}/${targetCnt}`;
                  } else if (b.outQueue.length > 0) {
                    tag = '出口堵塞';
                  }
                }
              }
              recordBuildingWork(b, dt, working, tag);
            } else if (b.type === 'bottler') {
              if (!Array.isArray(b.outQueue)) b.outQueue = [];
              const fMap = ensureFluidsMap(b);
              const ox = x + DX[b.dir];
              const oy = y + DY[b.dir];
              let working = false;
              let tag = b.mode === 'empty' ? '待卸罐' : '待灌装';

              if (b.mode === 'empty') {
                const curTot = getFluidTotal(fMap);
                if (curTot > 0.005) {
                  const fKind = getFluidMapKind(fMap) || 'liquid';
                  const rate = fKind === 'gas' ? BOTTLER_PULL_GAS_SLS : BOTTLER_PULL_LIQ_LS;
                  const want = Math.min(curTot, rate * dt);
                  const sent = pushFluidToTarget(ox, oy, b.dir, fMap, want, b.temp ?? AMBIENT_TEMP, 'low', 1.8);
                  if (sent > 1e-4) {
                    const frac = Math.min(1, sent / curTot);
                    for (const fk of Object.keys(fMap)) {
                      fMap[fk] *= (1 - frac);
                      if (fMap[fk] < 1e-4) delete fMap[fk];
                    }
                    syncLegacyFluidFields(b);
                    working = true;
                    tag = `排液/气中 (${fKind === 'gas' ? Math.round(getFluidTotal(fMap)) + 'SL' : getFluidTotal(fMap).toFixed(1) + 'L'})`;
                  } else {
                    tag = '出口堵塞';
                  }
                }
              } else {
                // Fill mode: pull fluid from 3 non-output sides, seal canister at 10L liquid / 100SL gas, push to front belt
                if (b.outQueue.length > 0) {
                  const head = b.outQueue[0];
                  if (tryInsertItem(ox, oy, head.type, b.dir, head.temp ?? AMBIENT_TEMP, head.mat || null, 0)) {
                    b.outQueue.shift();
                    working = true;
                  }
                }
                for (let d = 0; d < 4; d++) {
                  if (d === b.dir) continue;
                  const srcRes = resolveFluidSourceAcrossBridge(x, y, d);
                  const nb = srcRes ? srcRes.b : null;
                  if (!nb || !isFluidContainer(nb.type)) continue;
                  const nbMap = ensureFluidsMap(nb);
                  const filt = filterTankPortFluidMap(srcRes.x, srcRes.y, nb, srcRes.portObj, (d + 2) % 4, nbMap);
                  const avail = getFluidTotal(filt);
                  if (avail <= 0.005) continue;
                  const inKind = getFluidMapKind(filt);
                  if (!inKind) continue;
                  const curTot = getFluidTotal(fMap);
                  const curKind = curTot > 0.005 ? getFluidMapKind(fMap) : null;
                  if (curKind && curKind !== inKind) continue;
                  const cap = inKind === 'gas' ? BOTTLER_GAS_SL : BOTTLER_LIQ_L;
                  const pullRate = inKind === 'gas' ? BOTTLER_PULL_GAS_SLS : BOTTLER_PULL_LIQ_LS;
                  const room = Math.max(0, cap - curTot);
                  if (room <= 0.005) continue;
                  const take = Math.min(avail, room, pullRate * dt);
                  if (take <= 1e-4) continue;
                  const frac = take / avail;
                  const nbT = typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP;
                  const prevT = typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP;
                  b.temp = (curTot + take > 1e-4) ? ((prevT * curTot + nbT * take) / (curTot + take)) : nbT;
                  for (const [fk, fv] of Object.entries(filt)) {
                    if (fv <= 1e-4) continue;
                    const amt = Math.min(nbMap[fk] || 0, fv * frac);
                    if (amt <= 1e-5) continue;
                    nbMap[fk] = Math.max(0, (nbMap[fk] || 0) - amt);
                    if (nbMap[fk] < 1e-4) delete nbMap[fk];
                    fMap[fk] = (fMap[fk] || 0) + amt;
                  }
                  syncLegacyFluidFields(nb);
                  syncLegacyFluidFields(b);
                  working = true;
                }
                const curTot = getFluidTotal(fMap);
                const curKind = curTot > 0.005 ? getFluidMapKind(fMap) : null;
                const cap = curKind === 'gas' ? BOTTLER_GAS_SL : BOTTLER_LIQ_L;
                if (curKind && curTot >= cap - 1e-3 && b.outQueue.length < 2) {
                  const sealed = {
                    type: 'canister',
                    temp: b.temp ?? AMBIENT_TEMP,
                    mat: { kind: 'canister', fluidKind: curKind, fluids: { ...fMap }, temp: b.temp ?? AMBIENT_TEMP },
                    meltProg: 0
                  };
                  b.fluids = {};
                  syncLegacyFluidFields(b);
                  b.outQueue.push(sealed);
                  const head = b.outQueue[0];
                  if (tryInsertItem(ox, oy, head.type, b.dir, head.temp ?? AMBIENT_TEMP, head.mat || null, 0)) {
                    b.outQueue.shift();
                  }
                  working = true;
                  tag = '封装出罐';
                } else if (curTot > 0.005) {
                  tag = `灌装中 ${curKind === 'gas' ? Math.round(curTot) + '/' + BOTTLER_GAS_SL + 'SL' : curTot.toFixed(1) + '/' + BOTTLER_LIQ_L + 'L'}`;
                } else if (b.outQueue.length > 0) {
                  tag = '出口堵塞';
                }
              }
              recordBuildingWork(b, dt, working, tag);
            } else if (b.type === 'caster') {
              const pFactor = b.powered ? b.powerRatio : 0;
              if (!b.inFluids) b.inFluids = {};
              if (typeof b.temp !== 'number') b.temp = getEnvTemp(x, y);
              const mold = CAST_MOLDS.find(m => m.id === (b.mold || 'gear')) || CAST_MOLDS[0];
              const cBody = 260;

              // 1. Passive natural diffusion between caster body and surrounding air (no active cooling!)
              b.temp = coolAndEmitEnvHeat(x, y, b.temp, dt, 0.032, 0.35);

              // 2. Pull liquids from adjacent pipes / insulated_pipes / tanks on the 3 non-output sides
              for (let d = 0; d < 4; d++) {
                if (d === b.dir) continue;
                const _caSrc = resolveFluidSourceAcrossBridge(x, y, d);
                const nb = _caSrc ? _caSrc.b : null;
                if (!nb || !isFluidContainer(nb.type)) continue;
                const fMap = ensureFluidsMap(nb);
                const nbT = typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP;
                const nbP = nb.pressure || 0;
                const condMap = {};
                for (const [k, v] of Object.entries(fMap)) {
                  if (v <= 0.005) continue;
                  const phNb = getSubstancePhaseAtC(k, nbT, nbP);
                  const phCa = getSubstancePhaseAtC(k, b.temp, 0);
                  if (phNb !== 'gas' || phCa !== 'gas') {
                    condMap[k] = v;
                  }
                }
                const filtMap = filterTankPortFluidMap(_caSrc.x, _caSrc.y, nb, _caSrc.portObj, (d + 2) % 4, condMap);
                const curIn = getFluidTotal(b.inFluids);
                let availL = 0;
                const liqEquiv = {};
                for (const [k, v] of Object.entries(filtMap)) {
                  const isGasStored = FLUIDS[k] && FLUIDS[k].kind === 'gas';
                  const eqL = isGasStored ? (v / 120) : v;
                  if (eqL > 0.002) { liqEquiv[k] = { eqL, isGasStored }; availL += eqL; }
                }
                if (availL > 0.01 && curIn < 6.0) {
                  const takeL = Math.min(availL, 6.0 - curIn, 3.0 * dt);
                  const frac = takeL / availL;
                  for (const [k, info] of Object.entries(liqEquiv)) {
                    const addL = info.eqL * frac;
                    const subRaw = info.isGasStored ? (addL * 120) : addL;
                    b.inFluids[k] = (b.inFluids[k] || 0) + addL;
                    fMap[k] = Math.max(0, (fMap[k] || 0) - subRaw);
                    if (fMap[k] < 0.005) delete fMap[k];
                  }
                  b.inTemp = (curIn * (b.inTemp ?? nbT) + takeL * nbT) / (curIn + takeL);
                  syncLegacyFluidFields(nb);
                }
              }
              const inTot = getFluidTotal(b.inFluids);

              // 3. Passive thermal equilibration between crucible fluid and caster body
              if (inTot > 0.01) {
                if (typeof b.inTemp !== 'number') b.inTemp = b.temp;
                const cCru = Math.max(25, inTot * 32);
                const dTCru = (b.inTemp - b.temp) * (1 - Math.exp(-0.08 * dt));
                const qCru = dTCru * (cCru * cBody) / (cCru + cBody);
                b.inTemp -= qCru / cCru;
                b.temp += qCru / cBody;
              } else {
                b.inTemp = b.temp;
              }

              // 4. Pour into mold cavity when enough liquid is accumulated
              if (!b.crafting && !b.outputItem && pFactor > 0 && inTot >= mold.needL - 0.005) {
                const usedMap = {};
                const frac = Math.min(1, mold.needL / inTot);
                for (const [k, v] of Object.entries(b.inFluids)) {
                  usedMap[k] = v * frac;
                  b.inFluids[k] = Math.max(0, v - usedMap[k]);
                  if (b.inFluids[k] < 0.005) delete b.inFluids[k];
                }
                b.activeMat = buildCastMaterial(usedMap, mold.id);
                b.castTemp = typeof b.inTemp === 'number' ? b.inTemp : b.temp;
                b.crafting = true;
                b.progress = 0;
              }

              // 5. Generic passive heat transfer between mold contents (b.castTemp) & caster body (b.temp);
              //    solidification & demolding depend strictly on b.castTemp <= meltC (zero material special-casing!)
              let working = false;
              let waitingCool = false;
              const meltK = (b.activeMat && typeof b.activeMat.meltK === 'number') ? b.activeMat.meltK : cToK((b.activeMat && typeof b.activeMat.meltC === 'number') ? b.activeMat.meltC : 500);
              const meltC = Math.round(kToC(meltK));
              if (b.crafting) {
                if (typeof b.castTemp !== 'number') b.castTemp = b.temp;
                const cMold = Math.max(45, mold.needL * 42);
                const dTMold = (b.castTemp - b.temp) * (1 - Math.exp(-0.42 * dt));
                const qMold = dTMold * (cMold * cBody) / (cMold + cBody);
                b.castTemp -= qMold / cMold;
                b.temp += qMold / cBody;

                if (pFactor > 0) {
                  working = true;
                  b.progress = Math.min(1, (b.progress || 0) + (dt * pFactor * (hasPerk('precision_mold') ? 1.35 : 1.0)) / mold.time);
                  if (b.progress >= 1) {
                    if (cToK(b.castTemp) <= meltK) {
                      b.crafting = false;
                      b.progress = 0;
                      b.outputItem = mold.item;
                      b.outputMat = b.activeMat;
                      b.outputTemp = b.castTemp;
                      b.activeMat = null;
                    } else {
                      waitingCool = true;
                    }
                  }
                }
              }

              if (b.outputItem) {
                const nx = x + DX[b.dir], ny = y + DY[b.dir];
                if (tryInsertItem(nx, ny, b.outputItem, b.dir, typeof b.outputTemp === 'number' ? b.outputTemp : b.temp, b.outputMat || null)) {
                  b.outputItem = null;
                  b.outputMat = null;
                }
              }
              const tag = !b.powered ? '未供电'
                : pFactor <= 0 ? '电网停电'
                : waitingCool ? `需降温 ${Math.round(b.castTemp)}°C→≤${meltC}°C`
                : b.crafting ? `铸造${b.activeMat ? b.activeMat.fullName : '中'}`
                : b.outputItem ? '出口堵塞'
                : `待浇注 (${inTot.toFixed(1)}/${mold.needL}L)`;
              recordBuildingWork(b, dt * pFactor, working && pFactor > 0 && !waitingCool, tag);
            } else if (b.type === 'assembler') {
              const pFactor = b.powered ? b.powerRatio : 0;
              const rec = ASSEMBLER_RECIPES[b.recipe];
              if (!b.crafting && !b.outputItem && pFactor > 0) {
                let ready = true;
                for (const [k, need] of Object.entries(rec.inputs)) {
                  if ((b.buffer[k] || 0) < need) {
                    ready = false;
                    break;
                  }
                }
                if (ready) {
                  let massTempSum = 0;
                  let massSum = 0;
                  for (const [k, need] of Object.entries(rec.inputs)) {
                    b.buffer[k] -= need;
                    const itemMass = (ITEMS[k] && ITEMS[k].massG) || 1000;
                    const tArr = (b.bufferTemps && Array.isArray(b.bufferTemps[k])) ? b.bufferTemps[k] : [];
                    for (let n = 0; n < need; n++) {
                      const tIn = tArr.length > 0 ? tArr.shift() : AMBIENT_TEMP;
                      massTempSum += itemMass * tIn;
                      massSum += itemMass;
                    }
                  }
                  const avgInTemp = massSum > 0 ? (massTempSum / massSum) : AMBIENT_TEMP;
                  const workHeat = rec.id === 'core' ? 35 : 20;
                  // Inherit mass-weighted input heat + machining/soldering heat, with natural cooling during craft
                  b.outputTemp = coolAndEmitEnvHeat(x, y, avgInTemp + workHeat, rec.time, 0.06, 0.12);
                  b.crafting = true;
                  b.progress = 0;
                }
              }
              let working = false;
              if (b.crafting && pFactor > 0) {
                working = true;
                b.progress += (dt * pFactor) / rec.time;
                if (b.progress >= 1) {
                  b.outputItem = rec.id;
                  b.crafting = false;
                  b.progress = 0;
                }
              }
              if (b.outputItem) {
                const nx = x + DX[b.dir];
                const ny = y + DY[b.dir];
                const outT = typeof b.outputTemp === 'number' ? b.outputTemp : AMBIENT_TEMP;
                if (tryInsertItem(nx, ny, b.outputItem, b.dir, outT)) {
                  b.outputItem = null;
                }
              }
              const tag = !b.powered ? '未供电' : pFactor <= 0 ? '电网停电' : working ? (pFactor < 1 ? '电力不足' : '制造中') : b.outputItem ? '出口堵塞' : '等待原料';
              recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag);
            }
          }
        }

        // Multi-Component Fluid & Gas Network Simulation (uses mixFluidMapInto & pushFluidToTarget defined above)

        const canFluidConnect = (ax, ay, a, bx, by, b, dirFromAToB) => {
          // Rule 2: High-pressure and Low-pressure pipes/tanks CANNOT connect directly
          const tierA = getPressureTier(a.type);
          const tierB = getPressureTier(b.type);
          if (tierA && tierB && tierA !== tierB) return false;
          const dirFromBToA = (dirFromAToB + 2) % 4;
          if (isPortClosed(a, dirFromAToB) || isPortClosed(b, dirFromBToA)) return false;
          if (a.type === 'valve' && dirFromAToB !== a.dir && dirFromAToB !== (a.dir + 2) % 4) return false;
          if (b.type === 'valve' && dirFromBToA !== b.dir && dirFromBToA !== (b.dir + 2) % 4) return false;
          return true;
        };

        // Pass 1: Compute baseline hydrostatic (liquid) or ideal-gas (gas) pressure & ambient thermal drift
        const prevPressures = new Map();
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (!b) continue;
            if (b.type === 'vent') { b.venting = false; b.ventRate = 0; }
            if (!isFluidContainer(b.type)) continue;
            prevPressures.set(b, b.pressure || 0);
            const tot = syncLegacyFluidFields(b);
            const isTankCell = isTank(b.type);
            const hasSolidsTank = isTankCell && ((b.solids && b.solids.length > 0) || (b.outputQueue && b.outputQueue.length > 0));
            if (isTankCell) {
              if (!Array.isArray(b.solids)) b.solids = [];
              if (!Array.isArray(b.outputQueue)) b.outputQueue = [];
              const tSt = getTankStats(x, y);
              const capL = tSt.capL;
              const maxBar = tSt.maxBar;
              b.temp = coolAndEmitEnvHeat(x, y, b.temp ?? AMBIENT_TEMP, dt, 0.015 * tSt.coolMult, 0.25);
              const fMap = b.fluids;
              let liqL = getLiquidTotal(fMap);
              let gasSL = getGasTotal(fMap);
              const headspaceL = Math.max(80, capL - liqL);
              const tK = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15);

              // A. Open-lid pressure relief (泄压): vents ONLY gas down to atmospheric pressure (0 bar gauge / 1.0 bar abs), never releases liquids or solids!
              const atmGasSL = headspaceL * (298.15 / tK) * P_ATM_BAR;
              b.ventingNow = false;
              if (b.ventOpen && gasSL > atmGasSL + 0.05) {
                const excessSL = gasSL - atmGasSL;
                const ventSL = Math.min(excessSL, Math.max(450, excessSL * 1.8) * dt);
                const frac = Math.min(1, ventSL / gasSL);
                for (const k of Object.keys(fMap)) {
                  if (FLUIDS[k] && FLUIDS[k].kind === 'gas') {
                    fMap[k] -= fMap[k] * frac;
                    if (fMap[k] < 0.005) delete fMap[k];
                  }
                }
                gasSL = getGasTotal(fMap);
                b.ventingNow = true;
              }

              // B. Multi-phase smooth boiling & condensation inside tank (zero mass loss)
              const gasGaugePre = gasSL > 0.05 ? Math.max(0, (gasSL / headspaceL) * (tK / 298.15) - P_ATM_BAR) : 0;
              const waterBoilC = getFluidPhasePoints('water', gasGaugePre).boilC;
              b.boilingNow = false;
              if ((fMap.water || 0) > 0.002 && b.temp >= waterBoilC + 0.5) {
                const headFrac = Math.max(0.1, 1 - liqL / capL);
                const gasCap = Math.max(120, capL * (maxBar + 1) * headFrac);
                const roomSL = Math.max(0, gasCap - gasSL);
                if (roomSL > 0.5) {
                  const superheat = Math.min(2.4, Math.max(0.45, (b.temp - waterBoilC) / 180));
                  const boilL = Math.min(fMap.water, 0.42 * superheat * dt, roomSL / 1358.7);
                  if (boilL > 1e-5) {
                    fMap.water = Math.max(0, fMap.water - boilL);
                    if (fMap.water < 0.005) delete fMap.water;
                    fMap.steam = (fMap.steam || 0) + boilL * 1358.7;
                    b.temp = Math.max(waterBoilC, b.temp - boilL * 32);
                    b.boilingNow = true;
                    if (!b.activeRuleId) b.lastRuleId = 'water_vaporization';
                    liqL = getLiquidTotal(fMap);
                    gasSL = getGasTotal(fMap);
                  }
                }
              } else if ((fMap.steam || 0) > 0.5 && b.temp <= waterBoilC - 3.5) {
                const roomL = Math.max(0, capL - liqL);
                const condSL = Math.min(fMap.steam, Math.max(120, fMap.steam * 0.45) * dt, roomL / 0.000736);
                if (condSL > 0.05) {
                  fMap.steam = Math.max(0, fMap.steam - condSL);
                  if (fMap.steam < 0.005) delete fMap.steam;
                  fMap.water = (fMap.water || 0) + condSL * 0.000736;
                  b.temp = Math.min(waterBoilC - 1.5, b.temp + condSL * 0.000736 * 22);
                  liqL = getLiquidTotal(fMap);
                  gasSL = getGasTotal(fMap);
                }
              }

              // B2. Emergent remelting of composed cast solids (e.g. ice gears or alloy gears inside heated tank!)
              tryRemeltComposedSolids(b, fMap, b.temp ?? AMBIENT_TEMP, false);

              // C. Emergent chemical reactions inside tank (triggered purely by T, P, reactants)
              const tankOutFull = b.outputQueue.length >= 6;
              if (!b.activeRuleId && !tankOutFull && (b.solids.length > 0 || gasSL > 1 || liqL > 0.01)) {
                for (const rule of EMERGENT_RULES) {
                  if (rule.id === 'water_vaporization') continue;
                  const reqTemp = rule.useBoilPoint
                    ? getFluidPhasePoints(rule.useBoilPoint, b.pressure || 0).boilC
                    : rule.minTempC;
                  if ((b.temp ?? AMBIENT_TEMP) + 0.5 < reqTemp) continue;
                  if (rule.minPressBar && (b.pressure || 0) + 0.05 < rule.minPressBar) continue;
                  let ok = true;
                  if (rule.liquidInputs) {
                    for (const [lk, amt] of Object.entries(rule.liquidInputs)) {
                      if ((fMap[lk] || 0) < amt) { ok = false; break; }
                    }
                  }
                  if (ok && rule.solidInputs) {
                    for (const [sk, cnt] of Object.entries(rule.solidInputs)) {
                      if (b.solids.filter(s => s.type === sk).length < cnt) { ok = false; break; }
                    }
                  }
                  if (ok && rule.gasInputs) {
                    for (const [gk, amt] of Object.entries(rule.gasInputs)) {
                      if ((fMap[gk] || 0) < amt) { ok = false; break; }
                    }
                  }
                  if (ok && rule.highCarbonOrLimitedO2) {
                    const o2Now = fMap.o2 || 0;
                    const coalNow = b.solids.filter(s => s.type === 'coal').length;
                    if (!(o2Now < 1020) && !(coalNow >= 2 && b.temp >= 650)) ok = false;
                  }
                  if (ok && rule.maxGasIn) {
                    for (const [gk, maxAmt] of Object.entries(rule.maxGasIn)) {
                      if ((fMap[gk] || 0) >= maxAmt) { ok = false; break; }
                    }
                  }
                  if (ok) {
                    if (rule.liquidInputs) {
                      for (const [lk, amt] of Object.entries(rule.liquidInputs)) {
                        fMap[lk] = Math.max(0, (fMap[lk] || 0) - amt);
                        if (fMap[lk] < 0.005) delete fMap[lk];
                      }
                    }
                    if (rule.solidInputs) {
                      for (const [sk, cnt] of Object.entries(rule.solidInputs)) {
                        let rem = cnt;
                        for (let i = 0; i < b.solids.length && rem > 0; ) {
                          if (b.solids[i].type === sk) { b.solids.splice(i, 1); rem--; }
                          else i++;
                        }
                      }
                    }
                    if (rule.gasInputs) {
                      for (const [gk, amt] of Object.entries(rule.gasInputs)) {
                        fMap[gk] = Math.max(0, (fMap[gk] || 0) - amt);
                        if (fMap[gk] < 0.005) delete fMap[gk];
                      }
                    }
                    b.activeRuleId = rule.id;
                    b.lastRuleId = rule.id;
                    b.progress = 0;
                    break;
                  }
                }
              }
              if (b.activeRuleId) {
                const rule = CHEMICAL_REACTIONS[b.activeRuleId];
                if (rule) {
                  const prevProg = Math.min(1, Math.max(0, b.progress || 0));
                  const nextProg = Math.min(1, prevProg + (dt * tSt.speedMult) / (rule.duration || SMELT_TIME));
                  const dProg = Math.max(0, nextProg - prevProg);
                  b.progress = nextProg;
                  if (dProg > 0) {
                    if (rule.deltaTempC) {
                      b.temp = Math.max(AMBIENT_TEMP, Math.min(1600, (b.temp ?? AMBIENT_TEMP) + rule.deltaTempC * dProg));
                    }
                    if (rule.gasOutputs) {
                      for (const [gk, gAmt] of Object.entries(rule.gasOutputs)) {
                        fMap[gk] = (fMap[gk] || 0) + gAmt * dProg;
                      }
                    }
                    if (rule.liquidOutputs) {
                      for (const [lk, lAmt] of Object.entries(rule.liquidOutputs)) {
                        fMap[lk] = (fMap[lk] || 0) + lAmt * dProg;
                      }
                    }
                  }
                  if (b.progress >= 1) {
                    const outSolidsList = rule.solidOutputs ? rule.solidOutputs : (rule.primaryOutput ? [rule.primaryOutput] : []);
                    for (const outKey of outSolidsList) {
                      b.outputQueue.push({ type: outKey, temp: b.temp });
                    }
                    b.activeRuleId = null;
                    b.progress = 0;
                  }
                } else {
                  b.activeRuleId = null;
                }
              }
              // Auto-drain any non-reactant finished solid products accidentally sitting in b.solids (e.g. ingots) into outputQueue
              if (b.solids.length > 0 && b.outputQueue.length < 6) {
                for (let si = 0; si < b.solids.length && b.outputQueue.length < 6; ) {
                  const st = b.solids[si].type;
                  if (st === 'iron_ingot' || st === 'copper_ingot' || st === 'gear' || st === 'circuit' || st === 'core') {
                    b.outputQueue.push(b.solids.splice(si, 1)[0]);
                  } else {
                    si++;
                  }
                }
              }
              // Push solid reaction products out ONLY via bottom (底) open ports, never via top (顶)/closed (关) ports or backwards onto incoming belts!
              if (b.outputQueue.length > 0) {
                const tankCluster = [{ x, y, obj: b }, ...tSt.exts.map(e => ({ x: e.x, y: e.y, obj: e.b }))];
                const botPorts = [];
                const claimedTankSolids = new Set();
                for (const tc of tankCluster) {
                  for (let d = 0; d < 4; d++) {
                    if (isPortClosed(tc.obj, d)) continue;
                    if (((tc.obj.topPortMask || 0) & (1 << d)) !== 0) continue;
                    const nx = tc.x + DX[d], ny = tc.y + DY[d];
                    if (!inBounds(nx, ny)) continue;
                    const nb = grid[ny][nx];
                    if (nb && (isTank(nb.type) || nb.type === 'tank_ext')) continue;
                    if (isIncomingBeltAt(nx, ny, d)) continue;
                    const flt = getPortFilterList(tc.obj, d).filter(k => !!ITEMS[k]);
                    for (const k of flt) claimedTankSolids.add(k);
                    botPorts.push({ nx, ny, d, filter: flt });
                  }
                }
                for (const p of botPorts) {
                  if (b.outputQueue.length === 0 || p.filter.length === 0) continue;
                  const pickIdx = b.outputQueue.findIndex(it => p.filter.includes(it.type));
                  if (pickIdx >= 0) {
                    const itemObj = b.outputQueue[pickIdx];
                    if (tryInsertItem(p.nx, p.ny, itemObj.type, p.d, itemObj.temp ?? b.temp, itemObj.mat || null)) {
                      b.outputQueue.splice(pickIdx, 1);
                    }
                  }
                }
                for (const p of botPorts) {
                  if (b.outputQueue.length === 0 || p.filter.length > 0) continue;
                  const pickIdx = b.outputQueue.findIndex(it => !claimedTankSolids.has(it.type));
                  if (pickIdx >= 0) {
                    const itemObj = b.outputQueue[pickIdx];
                    if (tryInsertItem(p.nx, p.ny, itemObj.type, p.d, itemObj.temp ?? b.temp, itemObj.mat || null)) {
                      b.outputQueue.splice(pickIdx, 1);
                    }
                  }
                }
              }

              // D. Slow gas diffusion mixing (accelerated by 搅拌反应区 modules)
              const gasSpeciesCnt = Object.entries(fMap).filter(([k, v]) => v > 0.05 && FLUIDS[k] && FLUIDS[k].kind === 'gas' && getFluidMatterState(k, b.temp ?? AMBIENT_TEMP, b.pressure || 0).id !== 'liquid').length;
              if (gasSpeciesCnt >= 2) {
                b.gasMix = Math.min(1, (b.gasMix || 0) + 0.04 * tSt.mixMult * dt);
              } else {
                b.gasMix = 0;
              }

              // E. Recompute separate headspace gas pressure & liquid hydrostatic head
              syncLegacyFluidFields(b);
              liqL = getLiquidTotal(fMap);
              gasSL = getGasTotal(fMap);
              const hsL = Math.max(80, capL - liqL);
              const tK2 = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15);
              const gasGauge = gasSL > 0.05 ? Math.max(0, (gasSL / hsL) * (tK2 / 298.15) - P_ATM_BAR) : 0;
              const liqGauge = liqL > 0.01 ? (liqL / capL) * 2.2 : 0;
              b.gasPress = +Math.min(maxBar, gasGauge).toFixed(2);
              b.liqHead = +liqGauge.toFixed(2);
              b.pressure = +Math.min(maxBar, gasGauge + liqGauge).toFixed(2);
              if (liqL < 0.005 && gasSL < 0.005 && !hasSolidsTank) {
                b.fluids = {};
                b.volL = 0;
                b.fluidType = null;
                b.gasPress = 0;
                b.liqHead = 0;
                b.pressure = 0;
                b.gasMix = 0;
              }
              continue;
            }

            if (tot < 0.005) {
              b.fluids = {};
              b.volL = 0;
              b.fluidType = null;
              b.pressure = 0;
            } else {
              let kind = getFluidMapKind(b.fluids);
              const isTank = false;
              b.temp = coolAndEmitEnvHeat(x, y, b.temp, dt, b.type === 'insulated_pipe' ? 0.0025 : (hasPerk('hx_fins') ? 0.0225 : 0.045), b.type === 'insulated_pipe' ? 0.02 : 0.18);

              // Spontaneous in-pipe / in-tank phase change (zero mass loss!)
              const waterBoilC = getFluidPhasePoints('water', b.pressure || 0).boilC;
              if (kind === 'liquid' && (b.fluids.water || 0) >= tot * 0.99 && b.temp >= waterBoilC + 1.5) {
                const needSL = (b.fluids.water || 0) * 1358.7;
                const gasCap = getGasCapSL(b.type);
                if (needSL <= gasCap) {
                  // Fits completely as steam in this container -> exact mass-conserved full boil
                  b.fluids = { steam: needSL };
                  b.temp = Math.max(waterBoilC + 4, b.temp - 25);
                  syncLegacyFluidFields(b);
                  kind = 'gas';
                  b.lastPhaseEvent = '汽化';
                } else {
                  // Progressive boiling: vaporize only what fits into adjacent empty/gas low-P pipes (0% water lost)
                  let boiledL = 0;
                  const maxBoilL = Math.min(b.fluids.water, 0.45 * dt);
                  for (let d = 0; d < 4 && boiledL < maxBoilL; d++) {
                    const nx = x + DX[d], ny = y + DY[d];
                    if (!inBounds(nx, ny)) continue;
                    const nb = grid[ny][nx];
                    if (!nb || !isFluidContainer(nb.type) || getPressureTier(nb.type) !== getPressureTier(b.type)) continue;
                    if (!canFluidConnect(x, y, b, nx, ny, nb, d)) continue;
                    const nbKind = getFluidMapKind(ensureFluidsMap(nb));
                    if (nbKind && nbKind !== 'gas') continue;
                    const wantSL = (maxBoilL - boiledL) * 1358.7;
                    const movedSL = mixFluidMapInto(nb, { steam: wantSL }, wantSL, waterBoilC + 8);
                    if (movedSL > 1e-4) {
                      const usedL = movedSL / 1358.7;
                      b.fluids.water = Math.max(0, b.fluids.water - usedL);
                      boiledL += usedL;
                    }
                  }
                  if (boiledL > 1e-5) {
                    b.temp = Math.max(waterBoilC, b.temp - boiledL * 35);
                    b.lastPhaseEvent = '渐进汽化';
                    syncLegacyFluidFields(b);
                  }
                }
              } else if (kind === 'gas' && (b.fluids.steam || 0) >= tot * 0.98 && b.temp <= waterBoilC - 3.5) {
                // Spontaneous condensation inside pipe/tank back to liquid water (exact mass conservation)
                const waterL = Math.min(getFluidCap(b.type), Math.max(0.005, (b.fluids.steam || 0) * 0.000736));
                b.fluids = { water: waterL };
                b.temp = Math.min(waterBoilC - 2, b.temp + 16);
                syncLegacyFluidFields(b);
                kind = 'liquid';
                b.lastPhaseEvent = '冷凝';
              }

              const curTot = syncLegacyFluidFields(b);
              if (kind === 'gas') {
                // Ideal Gas Law: P_abs = (V_SL / V_geo) * (T_K / 298.15), P_gauge = max(0, P_abs - 1)
                const geoL = getFluidCap(b.type);
                const tK = Math.max(50, (b.temp ?? AMBIENT_TEMP) + 273.15);
                const pAbs = (curTot / geoL) * (tK / 298.15);
                const maxBar = getMaxBarForType(b.type);
                b.pressure = +Math.min(maxBar, Math.max(0.05, pAbs - 1.0)).toFixed(2);
              } else {
                const fill = Math.min(1, curTot / getFluidCap(b.type));
                b.pressure = +(fill * (isTank ? 2.2 : 1.5)).toFixed(2);
              }
            }
          }
        }

        // Pass 2: Pumps extract water & seed discharge head pressure (low-pressure tier)
        const pressureSeeds = [];
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (!b || b.type !== 'pump') continue;
            const pFactor = b.powered ? b.powerRatio : 0;
            let working = false;
            if (pFactor > 0 && getObstacle(x, y) === 'water') {
              const nx = x + DX[b.dir];
              const ny = y + DY[b.dir];
              if (inBounds(nx, ny)) {
                const target = grid[ny][nx];
                if (target) {
                  const pumpOutTemp = FLUIDS.water.defaultTemp + 0.25 * pFactor;
                  const pumpHead = +(0.8 + 2.0 * pFactor).toFixed(2);
                  const pushed = pushFluidToTarget(nx, ny, b.dir, { water: PUMP_RATE_LS * dt * pFactor }, PUMP_RATE_LS * dt * pFactor, pumpOutTemp, 'low', pumpHead);
                  if (pushed > 1e-5) working = true;
                  if (isFluidContainer(target.type) && getPressureTier(target.type) === 'low' &&
                      getFluidMapKind(target.fluids) === 'liquid' && target.volL >= getFluidCap(target.type) * 0.7) {
                    if (pumpHead > target.pressure) target.pressure = pumpHead;
                    pressureSeeds.push({ x: nx, y: ny });
                  }
                }
              }
            }
            const tag = !b.powered ? '未供电' : pFactor <= 0 ? '电网停电' : working ? (pFactor < 1 ? '电力不足' : '抽水中') : '出口已满/未接管';
            recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag);
          }
        }

        // Pass 2a: Air Intake Blowers pump atmospheric O2 into adjacent container OR blow directly into environment to accelerate diffusion
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (!b || b.type !== 'intake') continue;
            const pFactor = b.powered ? b.powerRatio : 0;
            const targetRpm = typeof b.targetRpm === 'number'
              ? Math.max(INTAKE_MIN_RPM, Math.min(INTAKE_MAX_RPM, b.targetRpm))
              : Math.max(INTAKE_MIN_RPM, Math.min(INTAKE_MAX_RPM, Math.round((b.speedMult || 1) * INTAKE_BASE_RPM)));
            b.targetRpm = targetRpm;
            b.speedMult = targetRpm / INTAKE_BASE_RPM;
            const desiredRpm = targetRpm * pFactor;
            const curRpm = typeof b.actualRpm === 'number' ? b.actualRpm : 0;
            let nextRpm = curRpm + (desiredRpm - curRpm) * Math.min(1, 5.0 * dt);
            if (desiredRpm <= 0 && nextRpm < 1) nextRpm = 0;
            b.actualRpm = nextRpm;
            const effSp = nextRpm / INTAKE_BASE_RPM;

            let working = false;
            let blowingEnv = false;
            let flowSLs = 0;
            if (effSp > 0.01) {
              const forceEnv = b.blowMode === 'env';
              const nx = x + DX[b.dir];
              const ny = y + DY[b.dir];
              let pushed = 0;
              if (!forceEnv && inBounds(nx, ny)) {
                const amt = INTAKE_RATE_LS * effSp * dt;
                pushed = pushFluidToTarget(nx, ny, b.dir, { o2: amt }, amt, getEnvTemp(x, y), 'low', 1.2);
                if (pushed > 1e-5) {
                  working = true;
                  flowSLs = dt > 1e-5 ? (pushed / dt) : 0;
                }
              }
              if (forceEnv || pushed <= 1e-5) {
                blowingEnv = true;
                working = true;
                flowSLs = INTAKE_RATE_LS * effSp;
                const reach = effSp >= 3.2 ? 5 : effSp >= 1.6 ? 4 : 3;
                for (let k = 0; k <= reach; k++) {
                  const tx = x + DX[b.dir] * k;
                  const ty = y + DY[b.dir] * k;
                  if (!inBounds(tx, ty)) break;
                  const boost = (k === 0 ? 0.7 : Math.max(0.28, 1.25 - 0.18 * (k - 1))) * effSp;
                  if (envWindBoost[ty] && boost > envWindBoost[ty][tx]) {
                    envWindBoost[ty][tx] = boost;
                    envWindDir[ty][tx] = b.dir;
                  }
                }
              }
            }
            b.blowingEnv = blowingEnv;
            b.lastFlowSLs = +flowSLs.toFixed(1);
            const tag = !b.powered ? '未供电' : pFactor <= 0 ? '电网停电' : blowingEnv ? (pFactor < 1 ? '环境鼓风(低电)' : '环境鼓风(加速散热)') : working ? (pFactor < 1 ? '电力不足' : '管道供氧中') : '待机';
            recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag);
          }
        }

        // Pass 2b: Pascal hydrostatic pressure propagation for filled liquid lines
        let pHead = 0;
        while (pHead < pressureSeeds.length) {
          const cur = pressureSeeds[pHead++];
          const a = grid[cur.y][cur.x];
          if (!a || !isFluidContainer(a.type) || getFluidMapKind(a.fluids) !== 'liquid') continue;
          const aFill = a.volL / getFluidCap(a.type);
          if (aFill < 0.7) continue;
          const flowLS = a.lastFlowLS || 0;
          const dynLoss = flowLS > 0.05 ? Math.min(0.04, 0.0028 * flowLS) : 0;
          const nextP = +(a.pressure - dynLoss).toFixed(3);
          if (nextP <= 0.05) continue;

          for (let d = 0; d < 4; d++) {
            if (a.type === 'valve' && (!a.open || d !== a.dir)) continue;
            const nx = cur.x + DX[d];
            const ny = cur.y + DY[d];
            if (!inBounds(nx, ny)) continue;
            const nb = grid[ny][nx];
            if (!nb || !isFluidContainer(nb.type) || getFluidMapKind(nb.fluids) !== 'liquid') continue;
            if (!canFluidConnect(cur.x, cur.y, a, nx, ny, nb, d)) continue;
            if (nb.type === 'valve' && (!nb.open || d !== nb.dir)) continue;
            const nbFill = nb.volL / getFluidCap(nb.type);
            if ((nb.type === 'tank' || nb.type === 'hp_tank') && nbFill < 0.98) continue;
            if (nbFill >= 0.7 && nextP > nb.pressure + 0.005) {
              nb.pressure = nextP;
              pressureSeeds.push({ x: nx, y: ny });
            }
          }
        }

        // Pass 2c: Compressor, Regulator, Turbine, Heat Exchanger (2-pass symmetric), Gas Separator, Electrolyzer, Steam Trap, Vent
        let regulatorPowerChanged = false;
        const thermalConduits = [];
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (!b) continue;

            if (b.type === 'compressor') {
              const pFactor = b.powered ? b.powerRatio : 0;
              const inDir = (b.dir + 2) % 4;
              const ix = x + DX[inDir], iy = y + DY[inDir];
              const ox = x + DX[b.dir], oy = y + DY[b.dir];
              let working = false;
              let tag = !b.powered ? '未供电' : pFactor <= 0 ? '电网停电' : '等待低压源';
              if (pFactor > 0 && inBounds(ox, oy)) {
                const _srcRes = resolveFluidSourceAcrossBridge(x, y, inDir); const rawSrc = _srcRes ? _srcRes.b : null;
                const src = (rawSrc && isFluidContainer(rawSrc.type) && getPressureTier(rawSrc.type) === 'low') ? rawSrc : getDirectIntakeProxy(b);
                const dst = grid[oy][ox];
                if (src && dst) {
                  if (!src.isDirect) syncLegacyFluidFields(src);
                  const pullMap = (!src.isDirect && _srcRes && isTank(src.type)) ? filterTankPortFluidMap(_srcRes.x, _srcRes.y, src, _srcRes.portObj, (inDir + 2) % 4, src.fluids) : src.fluids;
                  const sTot = getFluidTotal(pullMap);
                  const sKind = getFluidMapKind(pullMap);
                  if (sTot > 0.05 && sKind) {
                    // Thermodynamics: incompressible liquid feedwater pumps cheaply (40 L/s), whereas gas compression is work-intensive (520 SL/s @ 30kW -> no perpetual motion!)
                    const rate = sKind === 'gas' ? (520 * dt * pFactor) : (40 * dt * pFactor);
                    const toSend = Math.min(sTot * 0.6, rate);
                    let outTemp = src.temp ?? AMBIENT_TEMP;
                    if (sKind === 'gas') {
                      const pInAbs = P_ATM_BAR + (src.pressure || 0);
                      const pOutAbs = Math.max(pInAbs, P_ATM_BAR + (dst.pressure || 12));
                      const pKey = getPrimaryFluidKey(pullMap) || 'co2';
                      const g = (FLUIDS[pKey] && FLUIDS[pKey].gamma) || 1.33;
                      outTemp = Math.min(260, (outTemp + 273.15) * Math.pow(Math.min(5, pOutAbs / pInAbs), (g - 1) / g) - 273.15);
                    }
                    const moved = pushFluidToTarget(ox, oy, b.dir, pullMap, toSend, outTemp, 'high', Math.max(15, (src.pressure || 2) * 5));
                    if (moved > 1e-5) {
                      const frac = Math.min(1, moved / sTot);
                      for (const k of Object.keys(pullMap)) {
                        src.fluids[k] = Math.max(0, (src.fluids[k] || 0) - pullMap[k] * frac);
                        if (src.fluids[k] < 0.005) delete src.fluids[k];
                      }
                      if (!src.isDirect) syncLegacyFluidFields(src);
                      working = true;
                      tag = pFactor < 1 ? '电力不足' : '增压中';
                    } else {
                      tag = '高压出口未接或已满';
                    }
                  }
                } else {
                  tag = '需后接低压源/前接高压设备';
                }
              }
              recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag);
            } else if (b.type === 'regulator') {
              const inDir = (b.dir + 2) % 4;
              const ix = x + DX[inDir], iy = y + DY[inDir];
              const ox = x + DX[b.dir], oy = y + DY[b.dir];
              const prevKW = Math.round(b.genKW || 0);
              let working = false;
              let newKW = 0;
              let tag = '等待高压源';
              if (inBounds(ox, oy)) {
                const _srcRes = resolveFluidSourceAcrossBridge(x, y, inDir); const rawSrc = _srcRes ? _srcRes.b : null;
                const src = (rawSrc && isFluidContainer(rawSrc.type) && getPressureTier(rawSrc.type) === 'high') ? rawSrc : getDirectIntakeProxy(b);
                const dst = grid[oy][ox];
                if (src && dst) {
                  if (!src.isDirect) syncLegacyFluidFields(src);
                  const pullMap = (!src.isDirect && _srcRes && isTank(src.type)) ? filterTankPortFluidMap(_srcRes.x, _srcRes.y, src, _srcRes.portObj, (inDir + 2) % 4, src.fluids) : src.fluids;
                  const sTot = getFluidTotal(pullMap);
                  const sKind = getFluidMapKind(pullMap);
                  const dstP = isFluidContainer(dst.type) ? (dst.pressure || 0) : 0;
                  const dP = (src.pressure || 0) - dstP;
                  if (sTot > 0.05 && dP > 0.3) {
                    const rate = sKind === 'gas' ? Math.min(sTot * 0.5, dP * 180 * dt, 2000 * dt) : Math.min(sTot * 0.5, 45 * dt);
                    let outTemp = src.temp ?? AMBIENT_TEMP;
                    if (sKind === 'gas') {
                      const pInAbs = P_ATM_BAR + (src.pressure || 1);
                      const pOutAbs = Math.max(P_ATM_BAR, P_ATM_BAR + dstP);
                      const pKey = getPrimaryFluidKey(pullMap) || 'co2';
                      const g = (FLUIDS[pKey] && FLUIDS[pKey].gamma) || 1.33;
                      outTemp = Math.max(-40, (outTemp + 273.15) * Math.pow(pOutAbs / pInAbs, (g - 1) / g) - 273.15);
                    }
                    const moved = pushFluidToTarget(ox, oy, b.dir, pullMap, rate, outTemp, 'low', Math.max(1.0, (src.pressure || 2) * 0.2));
                    if (moved > 1e-5) {
                      const frac = Math.min(1, moved / sTot);
                      for (const k of Object.keys(pullMap)) {
                        src.fluids[k] = Math.max(0, (src.fluids[k] || 0) - pullMap[k] * frac);
                        if (src.fluids[k] < 0.005) delete src.fluids[k];
                      }
                      if (!src.isDirect) syncLegacyFluidFields(src);
                      working = true;
                      const flowPerSec = dt > 1e-5 ? (moved / dt) : 0;
                      newKW = Math.min(REGULATOR_MAX_KW, Math.max(1, Math.round(flowPerSec * dP * 0.0009)));
                      tag = `膨胀发电 +${newKW}kW`;
                    } else {
                      tag = '低压出口未接或已满';
                    }
                  } else {
                    tag = '压差不足';
                  }
                } else {
                  tag = '需后接高压源/前接低压设备';
                }
              }
              b.genKW = newKW;
              if (Math.round(newKW) !== prevKW) regulatorPowerChanged = true;
              recordBuildingWork(b, dt, working, tag);
            } else if (b.type === 'turbine') {
              const inDir = (b.dir + 2) % 4;
              const ix = x + DX[inDir], iy = y + DY[inDir];
              const ox = x + DX[b.dir], oy = y + DY[b.dir];
              const prevKW = Math.round(b.genKW || 0);
              let working = false;
              let newKW = 0;
              let tag = '等待高温/高压气体';
              if (inBounds(ox, oy) || !inBounds(ox, oy)) {
                const _srcRes = resolveFluidSourceAcrossBridge(x, y, inDir); const rawSrc = _srcRes ? _srcRes.b : null;
                const src = (rawSrc && isFluidContainer(rawSrc.type)) ? rawSrc : getDirectIntakeProxy(b);
                const dst = inBounds(ox, oy) ? grid[oy][ox] : null;
                if (src) {
                  if (!src.isDirect) syncLegacyFluidFields(src);
                  const pullMap = (!src.isDirect && _srcRes && isTank(src.type)) ? filterTankPortFluidMap(_srcRes.x, _srcRes.y, src, _srcRes.portObj, (inDir + 2) % 4, src.fluids) : src.fluids;
                  const sTot = getFluidTotal(pullMap);
                  const sKind = getFluidMapKind(pullMap);
                  const inTemp = src.temp ?? AMBIENT_TEMP;
                  const inPress = src.pressure || 0;
                  b.lastInTemp = inTemp;
                  b.lastInPress = inPress;
                  if (sTot > 0.1 && sKind === 'gas' && (inTemp >= 110 || inPress >= 0.4)) {
                    const takeRate = Math.min(sTot * 0.55, 1100 * dt);
                    // Multi-stage friendly expansion: retains part of enthalpy/pressure when chaining into another turbine
                    const outTemp = Math.max(45, inTemp * 0.45 + 25);
                    const outPress = Math.max(0.2, inPress * 0.45);
                    const dT = Math.max(0, inTemp - outTemp);
                    let moved = 0;
                    if (!dst) {
                      // Open-air exhaust when nothing is connected in front
                      moved = takeRate;
                    } else if (dst.type === 'vent') {
                      moved = takeRate;
                      dst.venting = true;
                      dst.ventRate = (dst.ventRate || 0) + (dt > 1e-5 ? moved / dt : 0);
                    } else {
                      const isPureSteam = (pullMap.steam || 0) >= sTot * 0.92;
                      const dstBoilC = getFluidPhasePoints('water', isFluidContainer(dst.type) ? (dst.pressure || 0) : 0).boilC;
                      const dstCanLiq = (isFluidContainer(dst.type) && getPressureTier(dst.type) === 'low' && (!getFluidMapKind(ensureFluidsMap(dst)) || getFluidMapKind(dst.fluids) === 'liquid'))
                        || dst.type === 'electrolyzer' || dst.type === 'hydro_turbine' || dst.type === 'steam_trap';
                      if (isPureSteam && outTemp < dstBoilC && dstCanLiq) {
                        const waterL = takeRate * 0.000736;
                        const movedL = pushFluidToTarget(ox, oy, b.dir, { water: waterL }, waterL, outTemp, 'low', outPress);
                        moved = movedL / 0.000736;
                      } else {
                        moved = pushFluidToTarget(ox, oy, b.dir, pullMap, takeRate, outTemp, 'low', outPress);
                      }
                    }
                    if (moved > 1e-4) {
                      let volCp = 0;
                      for (const [fk, fv] of Object.entries(pullMap)) {
                        if (fv > 0 && FLUIDS[fk]) {
                          const rhoGperSL = (FLUIDS[fk].density || 0.001) * 1000;
                          volCp += (fv / sTot) * rhoGperSL * (FLUIDS[fk].cp || 1.2);
                        }
                      }
                      if (volCp <= 0.05) volCp = 1.2;
                      const frac = Math.min(1, moved / sTot);
                      for (const k of Object.keys(pullMap)) {
                        src.fluids[k] = Math.max(0, (src.fluids[k] || 0) - pullMap[k] * frac);
                        if (src.fluids[k] < 0.005) delete src.fluids[k];
                      }
                      if (!src.isDirect) syncLegacyFluidFields(src);
                      working = true;
                      const flowSLs = dt > 1e-5 ? (moved / dt) : 0;
                      b.lastInTemp = inTemp;
                      b.lastInPress = inPress;
                      b.lastFlowSLs = flowSLs;
                      const thermalKW = flowSLs * volCp * dT * 0.00060;
                      const pressKW = flowSLs * inPress * 0.0020;
                      b.lastThermalKW = +thermalKW.toFixed(1);
                      b.lastPressKW = +pressKW.toFixed(1);
                      const tPerkMult = hasPerk('turbine_impeller') ? 1.25 : 1.0;
                      newKW = Math.min(Math.round(TURBINE_MAX_KW * tPerkMult), Math.max(2, Math.round((thermalKW + pressKW) * tPerkMult)));
                      tag = `发电中 +${newKW}kW`;
                    } else if (dst) {
                      tag = '排气侧已满/类型不符';
                    }
                  } else if (sKind && sKind !== 'gas') {
                    tag = '仅支持气体驱动';
                  } else if (sTot > 0.1 && sKind === 'gas') {
                    // Passive pass-through for spent/cold gas so downstream turbines never clog and deadlock upstream!
                    const passRate = Math.min(sTot * 0.6, 1100 * dt);
                    let passed = 0;
                    if (!dst || dst.type === 'vent') {
                      passed = passRate;
                      if (dst && dst.type === 'vent') {
                        dst.venting = true;
                        dst.ventRate = (dst.ventRate || 0) + (dt > 1e-5 ? passed / dt : 0);
                      }
                    } else {
                      passed = pushFluidToTarget(ox, oy, b.dir, src.fluids, passRate, inTemp, 'low', Math.max(0.1, inPress * 0.8));
                    }
                    if (passed > 1e-4) {
                      const frac = Math.min(1, passed / sTot);
                      for (const k of Object.keys(src.fluids)) {
                        src.fluids[k] -= src.fluids[k] * frac;
                        if (src.fluids[k] < 0.005) delete src.fluids[k];
                      }
                      if (!src.isDirect) syncLegacyFluidFields(src);
                    }
                    tag = `低温/低压过流 (${Math.round(inTemp)}°C)`;
                  }
                } else {
                  tag = '后方需接供气管道或设备';
                }
              }
              // Rotor flywheel inertia: smooth spin-up & coast-down to prevent power flickering
              const curSmoothT = typeof b.smoothKW === 'number' ? b.smoothKW : prevKW;
              const alphaT = newKW >= curSmoothT ? Math.min(1, 5.5 * dt) : Math.min(1, 1.4 * dt);
              b.smoothKW = curSmoothT + (newKW - curSmoothT) * alphaT;
              const finalKW = b.smoothKW < 0.8 ? 0 : Math.round(b.smoothKW);
              if (!working) { b.lastFlowSLs = 0; b.lastThermalKW = 0; b.lastPressKW = 0; }
              b.genKW = finalKW;
              b.rotorSpeed = Math.min(1, finalKW / Math.max(1, TURBINE_MAX_KW));
              if (finalKW !== prevKW) regulatorPowerChanged = true;
              const finalTag = working ? `发电中 +${finalKW}kW` : (finalKW > 0 ? `惯性续转 +${finalKW}kW` : tag);
              recordBuildingWork(b, dt, working || finalKW > 0, finalTag);
            } else if (b.type === 'cell') {
              const prevKW = Math.round(b.genKW || 0);
              const prevChKW = Math.round(b.chargeKW || 0);
              if (!Array.isArray(b.anode)) b.anode = [];
              if (!Array.isArray(b.cathode)) b.cathode = [];
              if (!b.electrolyte) b.electrolyte = {};
              if (!b.gasIn) b.gasIn = {};
              if (!b.gasOutBuf) b.gasOutBuf = {};
              if (!b.liqOutBuf) b.liqOutBuf = {};

              for (let d = 0; d < 4; d++) {
                if (d === b.dir || isPortClosed(b, d)) continue;
                const res = resolveFluidSourceAcrossBridge(x, y, d);
                const src = res ? res.b : null;
                if (!src || !isFluidContainer(src.type)) continue;
                const sTot = syncLegacyFluidFields(src);
                if (sTot <= 0.01) continue;
                const fMap = ensureFluidsMap(src);
                const srcOutDir = (d + 2) % 4;
                const elRoom = Math.max(0, 20.0 - getFluidTotal(b.electrolyte));
                if (elRoom > 0.02) {
                  for (const lk of ['h2so4', 'water', 'ch3oh']) {
                    if ((fMap[lk] || 0) > 0.01 && isTankPortFluidAllowed(res.x, res.y, src, res.portObj, srcOutDir, lk)) {
                      const take = Math.min(fMap[lk], elRoom, 4.0 * dt);
                      if (take > 1e-4) {
                        fMap[lk] -= take;
                        if (fMap[lk] < 0.005) delete fMap[lk];
                        b.electrolyte[lk] = (b.electrolyte[lk] || 0) + take;
                        syncLegacyFluidFields(src);
                      }
                    }
                  }
                }
                for (const gk of ['h2', 'o2']) {
                  if ((fMap[gk] || 0) > 0.1 && isTankPortFluidAllowed(res.x, res.y, src, res.portObj, srcOutDir, gk)) {
                    const gRoom = Math.max(0, 1600 - (b.gasIn[gk] || 0));
                    const take = Math.min(fMap[gk], gRoom, 650 * dt);
                    if (take > 1e-3) {
                      fMap[gk] -= take;
                      if (fMap[gk] < 0.005) delete fMap[gk];
                      b.gasIn[gk] = (b.gasIn[gk] || 0) + take;
                      syncLegacyFluidFields(src);
                    }
                  }
                }
              }

              const ox = x + DX[b.dir], oy = y + DY[b.dir];
              const gOutTot = getFluidTotal(b.gasOutBuf);
              if (gOutTot > 0.05) {
                const dst = inBounds(ox, oy) ? grid[oy][ox] : null;
                const want = Math.min(gOutTot, 600 * dt);
                let sent = 0;
                if (!dst) {
                  sent = want;
                } else {
                  sent = pushFluidToTarget(ox, oy, b.dir, b.gasOutBuf, want, b.temp ?? AMBIENT_TEMP, 'low', 1.2);
                }
                if (sent > 1e-4) {
                  const frac = Math.min(1, sent / gOutTot);
                  for (const k of Object.keys(b.gasOutBuf)) {
                    b.gasOutBuf[k] -= b.gasOutBuf[k] * frac;
                    if (b.gasOutBuf[k] < 0.005) delete b.gasOutBuf[k];
                  }
                }
              }
              const lOutTot = getFluidTotal(b.liqOutBuf);
              if (lOutTot > 0.01 && inBounds(ox, oy)) {
                const want = Math.min(lOutTot, 4.0 * dt);
                const sent = pushFluidToTarget(ox, oy, b.dir, b.liqOutBuf, want, b.temp ?? AMBIENT_TEMP, 'low', 0.8);
                if (sent > 1e-5) {
                  const frac = Math.min(1, sent / lOutTot);
                  for (const k of Object.keys(b.liqOutBuf)) {
                    b.liqOutBuf[k] -= b.liqOutBuf[k] * frac;
                    if (b.liqOutBuf[k] < 0.002) delete b.liqOutBuf[k];
                  }
                }
              }

              b.temp = coolAndEmitEnvHeat(x, y, b.temp ?? AMBIENT_TEMP, dt, 0.035, 0.22);
              const tNow = b.temp ?? AMBIENT_TEMP;
              const tempEff = tNow < 15 ? Math.max(0.55, 0.55 + ((tNow + 20) / 35) * 0.45)
                : (tNow > 105 ? Math.max(0.70, 1.0 - (tNow - 105) * 0.004) : 1.0);

              let working = false;
              let newKW = 0;
              let newChargeKW = 0;
              let sysId = null;
              let tag = '等待电极与电解液';

              const hasCarrier = b.anode.length > 0 || b.cathode.length > 0;
              const h2Avail = b.gasIn.h2 || 0;
              const o2Avail = b.gasIn.o2 || 0;
              const acidAvail = b.electrolyte.h2so4 || 0;
              const waterAvail = b.electrolyte.water || 0;
              const ch3ohAvail = b.electrolyte.ch3oh || 0;
              const cellPerkMult = hasPerk('electrochem_catalyst') ? 1.25 : 1.0;
              const hasFeAnode = b.anode.some(s => s.type === 'iron_ingot');
              const hasCuCathode = b.cathode.some(s => s.type === 'copper_ingot');
              const pbAnodeCnt = b.anode.filter(s => s.type === 'lead_ingot').length;
              const pbo2CathodeCnt = b.cathode.filter(s => s.type === 'pbo2').length;
              const pbso4AnodeCnt = b.anode.filter(s => s.type === 'pbso4').length;
              const pbso4CathodeCnt = b.cathode.filter(s => s.type === 'pbso4').length;
              const chargedPbPairs = Math.min(pbAnodeCnt, pbo2CathodeCnt);
              const dischargedPbPairs = Math.min(pbso4AnodeCnt, pbso4CathodeCnt);
              const totalPbPairs = chargedPbPairs + dischargedPbPairs;
              const isLeadAcid = totalPbPairs > 0 && (acidAvail >= 0.05 || waterAvail >= 0.05);

              if (hasCarrier && h2Avail >= 2.0 && o2Avail >= 1.0 && (acidAvail >= 0.3 || waterAvail >= 0.3)) {
                const liqBlocked = getFluidTotal(b.liqOutBuf) >= 12.0;
                if (liqBlocked) {
                  tag = '副产水出口已满';
                } else {
                  const useAcid = acidAvail >= 0.3;
                  const h2Rate = 260 * dt;
                  const o2Rate = 130 * dt;
                  const scale = Math.min(1, h2Avail / Math.max(1e-4, h2Rate), o2Avail / Math.max(1e-4, o2Rate));
                  const usedH2 = h2Rate * scale;
                  const usedO2 = o2Rate * scale;
                  b.gasIn.h2 = Math.max(0, h2Avail - usedH2);
                  b.gasIn.o2 = Math.max(0, o2Avail - usedO2);
                  if (b.gasIn.h2 < 0.01) delete b.gasIn.h2;
                  if (b.gasIn.o2 < 0.01) delete b.gasIn.o2;
                  const prodWaterL = usedH2 * 0.000736;
                  b.liqOutBuf.water = (b.liqOutBuf.water || 0) + prodWaterL;
                  const baseKW = (useAcid ? 160 : 105) * cellPerkMult;
                  newKW = Math.max(2, Math.round(baseKW * scale * tempEff));
                  b.temp = Math.min(140, (b.temp ?? AMBIENT_TEMP) + 2.4 * scale * dt);
                  sysId = 'h2_o2_fuel_cell';
                  working = true;
                  tag = tNow > 105 ? `燃料电池(过热) +${newKW}kW` : `氢氧燃料发电 +${newKW}kW`;
                }
              } else if (hasCarrier && ch3ohAvail >= 0.04 && o2Avail >= 1.5 && (acidAvail >= 0.2 || waterAvail >= 0.2)) {
                const liqBlocked = getFluidTotal(b.liqOutBuf) >= 12.0;
                const gasBlocked = getFluidTotal(b.gasOutBuf) >= 1200;
                if (liqBlocked || gasBlocked) {
                  tag = liqBlocked ? '副产水出口已满' : '副产CO₂出口堵塞';
                } else {
                  const useAcid = acidAvail >= 0.2;
                  const methRate = 0.22 * dt;
                  const o2Rate = 180 * dt;
                  const scale = Math.min(1, ch3ohAvail / Math.max(1e-5, methRate), o2Avail / Math.max(1e-4, o2Rate));
                  const usedMeth = methRate * scale;
                  const usedO2 = o2Rate * scale;
                  b.electrolyte.ch3oh = Math.max(0, ch3ohAvail - usedMeth);
                  if (b.electrolyte.ch3oh < 0.005) delete b.electrolyte.ch3oh;
                  b.gasIn.o2 = Math.max(0, o2Avail - usedO2);
                  if (b.gasIn.o2 < 0.01) delete b.gasIn.o2;
                  b.gasOutBuf.co2 = (b.gasOutBuf.co2 || 0) + usedO2 * 0.667;
                  b.liqOutBuf.water = (b.liqOutBuf.water || 0) + usedMeth * 0.89;
                  const baseKW = (useAcid ? 185 : 130) * cellPerkMult;
                  newKW = Math.max(2, Math.round(baseKW * scale * tempEff));
                  b.temp = Math.min(140, (b.temp ?? AMBIENT_TEMP) + 3.0 * scale * dt);
                  sysId = 'dmfc_methanol';
                  working = true;
                  tag = tNow > 105 ? `甲醇电池(过热) +${newKW}kW` : `甲醇燃料发电 +${newKW}kW`;
                }
              } else if (isLeadAcid) {
                sysId = 'lead_acid_battery';
                const mode = b.cellMode || 'auto';
                const net = b.netId >= 0 ? powerState.networks[b.netId] : null;
                const gridDeficit = net ? Math.max(0, (net.baseDemand || 0) - (net.baseSupply || 0)) : 0;
                const gridSurplus = net ? Math.max(0, (net.baseSupply || 0) - (net.baseDemand || 0)) : 0;
                const batShare = Math.max(1, net ? (net.batteryCount || 1) : 1);
                const canDischarge = chargedPbPairs > 0 && acidAvail >= 0.05;
                const canCharge = dischargedPbPairs > 0 && waterAvail >= 0.05;
                const wantDischarge = mode === 'discharge' || (mode === 'auto' && gridDeficit > 1);
                const wantCharge = mode === 'charge' || (mode === 'auto' && gridSurplus > 5 && gridDeficit <= 1);

                if (wantDischarge && canDischarge) {
                  const maxOut = 140 * cellPerkMult * tempEff;
                  const reqKW = mode === 'discharge' ? maxOut : Math.min(maxOut, Math.max(5, gridDeficit / batShare));
                  const loadFrac = Math.min(1, reqKW / 140);
                  const rxnStep = (dt / 18.0) * loadFrac;
                  const acidNeed = 1.2 * rxnStep;
                  const scale = Math.min(1, acidAvail / Math.max(1e-6, acidNeed));
                  const usedAcid = acidNeed * scale;
                  b.electrolyte.h2so4 = Math.max(0, acidAvail - usedAcid);
                  if (b.electrolyte.h2so4 < 0.005) delete b.electrolyte.h2so4;
                  b.electrolyte.water = (b.electrolyte.water || 0) + 0.8 * rxnStep * scale;
                  b.pbRxnProg = (b.pbRxnProg || 0) + rxnStep * scale;
                  b.pbChargeProg = Math.max(0, (b.pbChargeProg || 0) - rxnStep * scale);
                  while (b.pbRxnProg >= 1.0) {
                    const anIdx = b.anode.findIndex(s => s.type === 'lead_ingot');
                    const caIdx = b.cathode.findIndex(s => s.type === 'pbo2');
                    if (anIdx >= 0 && caIdx >= 0) {
                      b.anode[anIdx] = { type: 'pbso4', temp: b.temp ?? AMBIENT_TEMP };
                      b.cathode[caIdx] = { type: 'pbso4', temp: b.temp ?? AMBIENT_TEMP };
                      b.pbRxnProg -= 1.0;
                    } else {
                      b.pbRxnProg = 0;
                      break;
                    }
                  }
                  newKW = Math.max(2, Math.round(reqKW * scale));
                  b.temp = Math.min(140, (b.temp ?? AMBIENT_TEMP) + 2.0 * loadFrac * scale * dt);
                  working = true;
                  tag = `铅酸放电 +${newKW}kW`;
                } else if (wantCharge && canCharge && net && (net.baseSupply || 0) > 0) {
                  const maxCh = Math.round(120 * cellPerkMult);
                  const availCh = mode === 'charge' ? maxCh * Math.max(0.2, net.ratio || 1) : Math.min(maxCh, (gridSurplus * 0.9) / batShare);
                  if (availCh >= 2) {
                    const chFrac = Math.min(1, availCh / maxCh);
                    const chStep = (dt / 21.0) * chFrac;
                    const waterNeed = 0.8 * chStep;
                    const scale = Math.min(1, waterAvail / Math.max(1e-6, waterNeed));
                    b.electrolyte.water = Math.max(0, waterAvail - waterNeed * scale);
                    if (b.electrolyte.water < 0.005) delete b.electrolyte.water;
                    b.electrolyte.h2so4 = (b.electrolyte.h2so4 || 0) + 1.2 * chStep * scale;
                    b.pbChargeProg = (b.pbChargeProg || 0) + chStep * scale;
                    b.pbRxnProg = Math.max(0, (b.pbRxnProg || 0) - chStep * scale);
                    while (b.pbChargeProg >= 1.0) {
                      const anIdx = b.anode.findIndex(s => s.type === 'pbso4');
                      const caIdx = b.cathode.findIndex(s => s.type === 'pbso4');
                      if (anIdx >= 0 && caIdx >= 0) {
                        b.anode[anIdx] = { type: 'lead_ingot', temp: b.temp ?? AMBIENT_TEMP };
                        b.cathode[caIdx] = { type: 'pbo2', temp: b.temp ?? AMBIENT_TEMP };
                        b.pbChargeProg -= 1.0;
                      } else {
                        b.pbChargeProg = 0;
                        break;
                      }
                    }
                    newChargeKW = Math.max(2, Math.round(availCh * scale));
                    b.temp = Math.min(140, (b.temp ?? AMBIENT_TEMP) + 2.6 * chFrac * scale * dt);
                    working = true;
                    tag = `铅酸充电 -${newChargeKW}kW`;
                  } else {
                    tag = '铅酸待机(盈余不足)';
                  }
                } else if (!canDischarge && dischargedPbPairs > 0) {
                  tag = waterAvail < 0.05 ? '已放空(缺水无法充电)' : '已放空(等待余电充电)';
                } else if (!canCharge && chargedPbPairs > 0) {
                  tag = mode === 'auto' ? '铅酸满电待机(调峰)' : '已充满';
                } else {
                  tag = '铅酸蓄电池待机';
                }
                const remCharged = Math.min(
                  b.anode.filter(s => s.type === 'lead_ingot').length,
                  b.cathode.filter(s => s.type === 'pbo2').length
                );
                const remDischarged = Math.min(
                  b.anode.filter(s => s.type === 'pbso4').length,
                  b.cathode.filter(s => s.type === 'pbso4').length
                );
                const remTot = remCharged + remDischarged;
                b.socPct = remTot > 0 ? Math.max(0, Math.min(100, Math.round(((remCharged - (b.pbRxnProg || 0) + (b.pbChargeProg || 0)) / remTot) * 100))) : 0;
              } else if (hasFeAnode && hasCuCathode && acidAvail >= 0.1) {
                const gasBlocked = getFluidTotal(b.gasOutBuf) >= 1200;
                if (gasBlocked) {
                  tag = '副产氢气口堵塞';
                } else {
                  const acidRate = 0.18 * dt;
                  const scale = Math.min(1, acidAvail / Math.max(1e-5, acidRate));
                  const usedAcid = acidRate * scale;
                  b.electrolyte.h2so4 = Math.max(0, acidAvail - usedAcid);
                  if (b.electrolyte.h2so4 < 0.005) delete b.electrolyte.h2so4;
                  b.ironConsFrac = (b.ironConsFrac || 0) + (dt * scale) / 14.0;
                  if (b.ironConsFrac >= 1.0) {
                    const feIdx = b.anode.findIndex(s => s.type === 'iron_ingot');
                    if (feIdx >= 0) b.anode.splice(feIdx, 1);
                    b.ironConsFrac -= 1.0;
                  }
                  b.gasOutBuf.h2 = (b.gasOutBuf.h2 || 0) + 180 * scale * dt;
                  newKW = Math.max(2, Math.round(95 * cellPerkMult * scale * tempEff));
                  b.temp = Math.min(140, (b.temp ?? AMBIENT_TEMP) + 3.8 * scale * dt);
                  sysId = 'fe_cu_voltaic';
                  working = true;
                  tag = tNow > 105 ? `原电池(过热) +${newKW}kW` : `铁铜原电池 +${newKW}kW`;
                }
              } else if (!hasCarrier && ((h2Avail >= 2.0 && o2Avail >= 1.0) || (ch3ohAvail >= 0.04 && o2Avail >= 1.5))) {
                tag = '缺少电极载体(任一金属锭/煤)';
              } else if (pbAnodeCnt > 0 && pbo2CathodeCnt === 0) {
                tag = '缺少正极(二氧化铅 PbO₂)';
              } else if (pbAnodeCnt === 0 && pbo2CathodeCnt > 0) {
                tag = '缺少负极(铅锭 Pb)';
              } else if (hasFeAnode && !hasCuCathode) {
                tag = '缺少正极(铜锭)';
              } else if (!hasFeAnode && hasCuCathode && acidAvail >= 0.1) {
                tag = '缺少负极(铁锭)或H₂/O₂';
              } else if ((hasFeAnode && hasCuCathode && acidAvail < 0.1) || (pbAnodeCnt > 0 && pbo2CathodeCnt > 0 && acidAvail < 0.05 && waterAvail < 0.05) || (hasCarrier && ((h2Avail >= 2.0 && o2Avail >= 1.0 && acidAvail < 0.3 && waterAvail < 0.3) || (ch3ohAvail >= 0.04 && o2Avail >= 1.5 && acidAvail < 0.2 && waterAvail < 0.2)))) {
                tag = '缺少电解液(硫酸/水)';
              }

              b.activeSystemId = sysId;
              b.voltageV = sysId ? ELECTROCHEM_SYSTEMS[sysId].voltageV : 0;
              if (sysId !== 'lead_acid_battery') b.socPct = 0;
              const curSmoothC = typeof b.smoothKW === 'number' ? b.smoothKW : prevKW;
              const alphaC = newKW >= curSmoothC ? Math.min(1, 6.0 * dt) : Math.min(1, 2.5 * dt);
              b.smoothKW = curSmoothC + (newKW - curSmoothC) * alphaC;
              const finalKW = b.smoothKW < 0.8 ? 0 : Math.round(b.smoothKW);
              b.genKW = finalKW;
              const curSmoothCh = typeof b.smoothChargeKW === 'number' ? b.smoothChargeKW : prevChKW;
              b.smoothChargeKW = curSmoothCh + (newChargeKW - curSmoothCh) * Math.min(1, 6.0 * dt);
              const finalChKW = b.smoothChargeKW < 0.8 ? 0 : Math.round(b.smoothChargeKW);
              b.chargeKW = finalChKW;
              if (finalKW !== prevKW || finalChKW !== prevChKW) regulatorPowerChanged = true;
              recordBuildingWork(b, dt, working, tag);
            } else if (b.type === 'hydro_turbine') {
              // Hydraulic pressure kinetic energy -> electrical power (liquid water only)
              const inDir = (b.dir + 2) % 4;
              const ix = x + DX[inDir], iy = y + DY[inDir];
              const ox = x + DX[b.dir], oy = y + DY[b.dir];
              const prevKW = Math.round(b.genKW || 0);
              let working = false;
              let newKW = 0;
              let tag = '等待高压水流';
              {
                const _srcRes = resolveFluidSourceAcrossBridge(x, y, inDir); const rawSrc = _srcRes ? _srcRes.b : null;
                const src = (rawSrc && isFluidContainer(rawSrc.type)) ? rawSrc : getDirectIntakeProxy(b);
                const dst = inBounds(ox, oy) ? grid[oy][ox] : null;
                if (src) {
                  if (!src.isDirect) syncLegacyFluidFields(src);
                  const pullMap = (!src.isDirect && _srcRes && isTank(src.type)) ? filterTankPortFluidMap(_srcRes.x, _srcRes.y, src, _srcRes.portObj, (inDir + 2) % 4, src.fluids) : src.fluids;
                  const sTot = getFluidTotal(pullMap);
                  const sKind = getFluidMapKind(pullMap);
                  const inPress = src.pressure || 0;
                  const outPress = (dst && isFluidContainer(dst.type)) ? (dst.pressure || 0) : 0;
                  const dP = Math.max(0, inPress - outPress);
                  b.lastInPress = inPress;
                  if (sTot > 0.1 && sKind === 'liquid' && (pullMap.water || 0) > 0.1 && dP >= 0.25) {
                    const takeL = Math.min(pullMap.water * 0.65, 38 * dt);
                    let movedL = 0;
                    if (!dst || dst.type === 'vent' || (inBounds(ox, oy) && getObstacle(ox, oy) === 'water')) {
                      movedL = takeL;
                    } else {
                      movedL = pushFluidToTarget(ox, oy, b.dir, { water: takeL }, takeL, src.temp ?? AMBIENT_TEMP, 'low', Math.max(0.2, inPress * 0.45));
                    }
                    if (movedL > 1e-4) {
                      src.fluids.water = Math.max(0, src.fluids.water - movedL);
                      if (src.fluids.water < 0.005) delete src.fluids.water;
                      if (!src.isDirect) syncLegacyFluidFields(src);
                      working = true;
                      const flowLS = dt > 1e-5 ? (movedL / dt) : 0; b.lastFlowLS = flowLS;
                      const hPerkMult = hasPerk('turbine_impeller') ? 1.25 : 1.0;
                      newKW = Math.min(Math.round(HYDRO_MAX_KW * hPerkMult), Math.max(2, Math.round(flowLS * dP * 0.26 * hPerkMult)));
                      tag = `水力发电 +${newKW}kW`;
                    } else if (dst) {
                      tag = '排水侧已满/类型不符';
                    }
                  } else if (sKind && sKind !== 'liquid') {
                    tag = '仅支持液态水驱动';
                  } else if (sTot > 0.1 && sKind === 'liquid' && (pullMap.water || 0) > 0.1) {
                    const passL = Math.min(pullMap.water * 0.65, 38 * dt);
                    let passedL = 0;
                    if (!dst || dst.type === 'vent' || (inBounds(ox, oy) && getObstacle(ox, oy) === 'water')) {
                      passedL = passL;
                    } else {
                      passedL = pushFluidToTarget(ox, oy, b.dir, { water: passL }, passL, src.temp ?? AMBIENT_TEMP, 'low', Math.max(0.1, inPress * 0.8));
                    }
                    if (passedL > 1e-4) {
                      src.fluids.water = Math.max(0, src.fluids.water - passedL);
                      if (src.fluids.water < 0.005) delete src.fluids.water;
                      if (!src.isDirect) syncLegacyFluidFields(src);
                    }
                    tag = `低压过流 (${dP.toFixed(1)}bar)`;
                  }
                } else {
                  tag = '后方需接进水管或水源设备';
                }
              }
              // Hydraulic rotor flywheel inertia: smooth spin-up & coast-down
              const curSmoothH = typeof b.smoothKW === 'number' ? b.smoothKW : prevKW;
              const alphaH = newKW >= curSmoothH ? Math.min(1, 5.5 * dt) : Math.min(1, 1.5 * dt);
              b.smoothKW = curSmoothH + (newKW - curSmoothH) * alphaH;
              const finalHKW = b.smoothKW < 0.8 ? 0 : Math.round(b.smoothKW);
              b.genKW = finalHKW;
              b.rotorSpeed = Math.min(1, finalHKW / Math.max(1, HYDRO_MAX_KW));
              if (finalHKW !== prevKW) regulatorPowerChanged = true;
              const finalHTag = working ? `水力发电 +${finalHKW}kW` : (finalHKW > 0 ? `惯性续转 +${finalHKW}kW` : tag);
              recordBuildingWork(b, dt, working || finalHKW > 0, finalHTag);
            } else if (b.type === 'heat_exchanger' || b.type === 'heat_pipe') {
              thermalConduits.push({ x, y, b });
            } else if (b.type === 'gas_sep') {
              const pFactor = b.powered ? b.powerRatio : 0;
              const outMask = getGasSepOutMask(b);
              let working = false;
              let tag = !b.powered ? '未供电' : pFactor <= 0 ? '电网停电' : '等待混合气';

              if (pFactor > 0) {
                const outPorts = [];
                const claimedGases = new Set();
                for (let d = 0; d < 4; d++) {
                  if (isPortClosed(b, d) || (outMask & (1 << d)) === 0) continue;
                  const ox = x + DX[d], oy = y + DY[d];
                  if (!inBounds(ox, oy)) continue;
                  const dst = resolveThroughBridge(ox, oy, d).b;
                  if (!dst) continue;
                  const flt = getPortFilterList(b, d).filter(k => FLUIDS[k]?.kind === 'gas');
                  for (const gk of flt) claimedGases.add(gk);
                  outPorts.push({ d, ox, oy, flt });
                }

                const sepSources = [];
                const directSrc = getDirectIntakeProxy(b);
                if (directSrc) sepSources.push({ src: directSrc, res: null, outDir: -1 });
                for (let d = 0; d < 4; d++) {
                  if (isPortClosed(b, d) || (outMask & (1 << d)) !== 0) continue;
                  const srcRes = resolveFluidSourceAcrossBridge(x, y, d);
                  const nb = srcRes ? srcRes.b : null;
                  if (nb && isFluidContainer(nb.type) && getPressureTier(nb.type) === 'low' && !isPortClosed(nb, (d + 2) % 4)) {
                    sepSources.push({ src: nb, res: srcRes, outDir: (d + 2) % 4 });
                  }
                }
                for (const { src, res: sRes, outDir: sOutDir } of sepSources) {
                  if (!src.isDirect) syncLegacyFluidFields(src);
                  const pullMap = (!src.isDirect && sRes && isTank(src.type)) ? filterTankPortFluidMap(sRes.x, sRes.y, src, sRes.portObj, sOutDir, src.fluids) : src.fluids;
                  const sTot = getFluidTotal(pullMap);
                  if (sTot <= 0.05 || getFluidMapKind(pullMap) !== 'gas') continue;

                  const budget = GAS_SEP_RATE_SLS * dt * pFactor;
                  const pushGasPort = (p, keys) => {
                    const sub = {};
                    let subTot = 0;
                    for (const k of keys) {
                      if (FLUIDS[k]?.kind !== 'gas') continue;
                      const v = Math.min(pullMap[k] || 0, src.fluids[k] || 0);
                      if (v > 0.005) { sub[k] = v; subTot += v; }
                    }
                    if (subTot <= 0.005) return;
                    const want = Math.min(subTot, budget);
                    const moved = pushFluidToTarget(p.ox, p.oy, p.d, sub, want, src.temp ?? AMBIENT_TEMP, 'low', Math.max(1.0, src.pressure || 1.0));
                    if (moved > 1e-5) {
                      const frac = Math.min(1, moved / subTot);
                      for (const k of Object.keys(sub)) {
                        src.fluids[k] = Math.max(0, (src.fluids[k] || 0) - sub[k] * frac);
                        if (src.fluids[k] < 0.005) delete src.fluids[k];
                      }
                      working = true;
                    }
                  };
                  // Pass A: filtered gas output ports
                  for (const p of outPorts) {
                    if (p.flt.length > 0) pushGasPort(p, p.flt);
                  }
                  // Pass B: unfiltered output ports receive unclaimed residual gases
                  for (const p of outPorts) {
                    if (p.flt.length > 0) continue;
                    const unclaimed = Object.keys(pullMap).filter(k => FLUIDS[k]?.kind === 'gas' && !claimedGases.has(k) && (src.fluids[k] || 0) > 0.005);
                    if (unclaimed.length > 0) pushGasPort(p, unclaimed);
                  }
                  if (!src.isDirect) syncLegacyFluidFields(src);
                }
                if (working) {
                  const lbl = [...claimedGases].map(k => FLUIDS[k]?.formula || k).slice(0, 2).join('/');
                  tag = pFactor < 1 ? '电力不足' : (lbl ? `分气 ${lbl} 中` : '气体分流中');
                }
              }
              recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag);
            } else if (b.type === 'electrolyzer') {
              const pFactor = b.powered ? b.powerRatio : 0;
              const h2Dir = typeof b.h2OutDir === 'number' ? b.h2OutDir : b.dir;
              const o2Dir = typeof b.o2OutDir === 'number' ? b.o2OutDir : ((b.dir + 1) % 4);
              let working = false;
              let tag = !b.powered ? '未供电' : pFactor <= 0 ? '电网停电' : '等待通水';

              // Pull liquid water from adjacent (or bridge-connected) low-pressure pipe/tank on non-output, non-closed sides
              for (let d = 0; d < 4; d++) {
                if (isPortClosed(b, d) || d === h2Dir || d === o2Dir) continue;
                const srcRes = resolveFluidSourceAcrossBridge(x, y, d);
                const nb = srcRes ? srcRes.b : null;
                if (!nb || !isFluidContainer(nb.type) || getPressureTier(nb.type) !== 'low' || isPortClosed(nb, (d + 2) % 4)) continue;
                const fMap = ensureFluidsMap(nb);
                if ((b.waterInL || 0) < 3.0 && (fMap.water || 0) > 0.001 && isTankPortFluidAllowed(srcRes.x, srcRes.y, nb, srcRes.portObj, (d + 2) % 4, 'water')) {
                  const takeW = Math.min(fMap.water, 3.0 - (b.waterInL || 0), 2.0 * dt);
                  fMap.water -= takeW;
                  b.waterInL = (b.waterInL || 0) + takeW;
                  syncLegacyFluidFields(nb);
                  if (srcRes.bridges) {
                    const axis = (d === 0 || d === 2) ? 0 : 1;
                    for (const br of srcRes.bridges) triggerBridgePulse(br, axis, FLUIDS.water.color);
                  }
                }
              }

              if (pFactor > 0 && (b.waterInL || 0) >= 0.005) {
                const hx = h2Dir >= 0 ? x + DX[h2Dir] : -1, hy = h2Dir >= 0 ? y + DY[h2Dir] : -1;
                const ox = o2Dir >= 0 ? x + DX[o2Dir] : -1, oy = o2Dir >= 0 ? y + DY[o2Dir] : -1;
                const hTarget = (h2Dir >= 0 && !isPortClosed(b, h2Dir) && inBounds(hx, hy)) ? resolveThroughBridge(hx, hy, h2Dir).b : null;
                const oTarget = (o2Dir >= 0 && !isPortClosed(b, o2Dir) && inBounds(ox, oy)) ? resolveThroughBridge(ox, oy, o2Dir).b : null;
                const canOutGas = (tgt, outD) => {
                  if (!tgt || isPortClosed(tgt, (outD + 2) % 4)) return false;
                  if (tgt.type === 'vent' || isThermalChamber(tgt.type) || tgt.type === 'chamber_ext' || tgt.type === 'turbine' || tgt.type === 'compressor' || tgt.type === 'gas_sep') return true;
                  if (isFluidContainer(tgt.type) && getPressureTier(tgt.type) === 'low') {
                    if (tgt.type === 'valve' && (!tgt.open || tgt.dir !== outD)) return false;
                    const k = getFluidMapKind(ensureFluidsMap(tgt));
                    return (!k || k === 'gas') && (getGasCapSL(tgt.type) - getFluidTotal(tgt.fluids)) > 0.5;
                  }
                  return false;
                };
                const hOk = canOutGas(hTarget, h2Dir);
                const oOk = canOutGas(oTarget, o2Dir);
                if (hOk && oOk) {
                  const waterUse = Math.min(b.waterInL, ELECTROLYZER_WATER_LS * dt * pFactor);
                  const h2Amt = waterUse * 1358.7;
                  const o2Amt = waterUse * 679.3;
                  const hSent = pushFluidToTarget(hx, hy, h2Dir, { h2: h2Amt }, h2Amt, 45, 'low', 1.5);
                  const oSent = pushFluidToTarget(ox, oy, o2Dir, { o2: o2Amt }, o2Amt, 45, 'low', 1.5);
                  if (hSent > 1e-4 || oSent > 1e-4) {
                    const ratioUsed = Math.max(h2Amt > 0 ? hSent / h2Amt : 0, o2Amt > 0 ? oSent / o2Amt : 0);
                    b.waterInL = Math.max(0, b.waterInL - waterUse * Math.min(1, ratioUsed));
                    working = true;
                    tag = pFactor < 1 ? '电力不足' : '电解中 (H₂+O₂)';
                  } else {
                    tag = 'H₂/O₂出口已满';
                  }
                } else {
                  tag = 'H₂/O₂出口未接或已满';
                }
              }
              b.working = working;
              recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag);
            } else if (b.type === 'vent') {
              let vented = 0;
              for (let d = 0; d < 4; d++) {
                const nx = x + DX[d], ny = y + DY[d];
                if (!inBounds(nx, ny)) continue;
                const nb = grid[ny][nx];
                if (!nb || !isFluidContainer(nb.type)) continue;
                const tot = syncLegacyFluidFields(nb);
                if (tot > 0.01 && getFluidMapKind(nb.fluids) === 'gas') {
                  const take = Math.min(tot, VENT_RATE_SLS * dt);
                  const frac = take / tot;
                  for (const k of Object.keys(nb.fluids)) {
                    nb.fluids[k] -= nb.fluids[k] * frac;
                    if (nb.fluids[k] < 0.005) delete nb.fluids[k];
                  }
                  syncLegacyFluidFields(nb);
                  vented += take;
                }
              }
              if (vented > 1e-5) {
                b.venting = true;
                b.ventRate = dt > 1e-5 ? (vented / dt) : 0;
              }
              recordBuildingWork(b, dt, b.venting, b.venting ? '排气中' : '待机');
            } else if (b.type === 'steam_trap') {
              // Automatically drains condensed liquid water from adjacent low-P pipes out b.dir to prevent steam liquid-lock
              const ox = x + DX[b.dir], oy = y + DY[b.dir];
              const dst = inBounds(ox, oy) ? grid[oy][ox] : null;
              let drained = 0;
              for (let d = 0; d < 4; d++) {
                if (d === b.dir) continue;
                const trapSrc = resolveFluidSourceAcrossBridge(x, y, d);
                const src = trapSrc ? trapSrc.b : null;
                if (!src || !isFluidContainer(src.type) || getPressureTier(src.type) !== 'low') continue;
                const sTot = syncLegacyFluidFields(src);
                if (sTot > 0.005 && getFluidMapKind(src.fluids) === 'liquid' && (src.fluids.water || 0) > 0.005 && isTankPortFluidAllowed(trapSrc.x, trapSrc.y, src, trapSrc.portObj, (d + 2) % 4, 'water')) {
                  const takeW = Math.min(src.fluids.water, STEAM_TRAP_RATE_LS * dt);
                  let moved = 0;
                  if (!dst || dst.type === 'vent') {
                    moved = takeW;
                    if (dst && dst.type === 'vent') dst.venting = true;
                  } else if (isFluidContainer(dst.type) && getPressureTier(dst.type) === 'low') {
                    const okV = dst.type !== 'valve' || (dst.open && dst.dir === b.dir);
                    if (okV) {
                      moved = mixFluidMapInto(dst, { water: takeW }, takeW, src.temp ?? AMBIENT_TEMP);
                    }
                  }
                  if (moved > 1e-5) {
                    src.fluids.water = Math.max(0, src.fluids.water - moved);
                    if (src.fluids.water < 0.005) delete src.fluids.water;
                    syncLegacyFluidFields(src);
                    drained += moved;
                  }
                }
              }
              b.draining = drained > 1e-5;
              b.lastDrainLS = dt > 1e-5 ? (drained / dt) : 0;
              recordBuildingWork(b, dt, b.draining, b.draining ? `疏水中 (${b.lastDrainLS.toFixed(1)}L/s)` : '待机监控');
            }
          }
        }
        // Solve high-efficiency thermal conduction network (heat_pipe + heat_exchanger)
        if (thermalConduits.length > 0) {
          const finMult = hasPerk('hx_fins') ? 1.4 : 1.0;
          const nodeMap = new Map();
          const edges = [];
          const edgeKeys = new Set();
          let nextNodeId = 1;

          const getOrCreateThermalNode = (obj, kind, cap, getT, setT, tileX, tileY) => {
            let n = nodeMap.get(obj);
            if (!n) {
              n = { id: nextNodeId++, obj, kind, cap, getT, setT, x: tileX, y: tileY, fluxSum: 0, bestOutFlux: 0, bestOutDir: -1 };
              nodeMap.set(obj, n);
            }
            return n;
          };

          const resolveThermalNodeForBuilding = (nx, ny, nb) => {
            if (!nb) return null;
            if (nb.type === 'heat_pipe') {
              return getOrCreateThermalNode(nb, 'hp', 85, () => (typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP), (v) => { nb.temp = v; }, nx, ny);
            }
            if (nb.type === 'heat_exchanger') {
              const hxLiqVol = getFluidTotal(nb.fluids || {});
              return getOrCreateThermalNode(nb, 'hx', 180 + hxLiqVol * 35, () => (typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP), (v) => { nb.temp = v; }, nx, ny);
            }
            if (isThermalChamber(nb.type) || nb.type === 'chamber_ext') {
              const host = isThermalChamber(nb.type) ? { b: nb, x: nx, y: ny } : getChamberHost(nx, ny);
              if (!host || !host.b) return null;
              return getOrCreateThermalNode(host.b, 'smelter', 340, () => (typeof host.b.chamberTemp === 'number' ? host.b.chamberTemp : AMBIENT_TEMP), (v) => { host.b.chamberTemp = v; }, host.x, host.y);
            }
            if (isTank(nb.type) || nb.type === 'tank_ext') {
              const host = isTank(nb.type) ? { b: nb, x: nx, y: ny } : getTankHost(nx, ny);
              if (!host || !host.b) return null;
              const tb = host.b;
              let cVal = 60;
              if ((tb.volL || 0) > 0.05) {
                const pKey = getPrimaryFluidKey(tb.fluids) || 'water';
                const fDef = FLUIDS[pKey] || FLUIDS.water;
                const massG = tb.volL * 1000 * fDef.density;
                cVal = Math.max(40, Math.min(800, massG * (fDef.cp || 1.0) * 0.18));
              }
              return getOrCreateThermalNode(tb, 'fluid', cVal, () => (typeof tb.temp === 'number' ? tb.temp : AMBIENT_TEMP), (v) => { tb.temp = v; }, host.x, host.y);
            }
            if (isFluidContainer(nb.type) && (nb.volL || 0) > 0.05) {
              const pKey = getPrimaryFluidKey(nb.fluids) || 'water';
              const fDef = FLUIDS[pKey] || FLUIDS.water;
              const massG = nb.volL * 1000 * fDef.density;
              const cVal = Math.max(40, Math.min(800, massG * (fDef.cp || 1.0) * 0.18));
              return getOrCreateThermalNode(nb, 'fluid', cVal, () => (typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP), (v) => { nb.temp = v; }, nx, ny);
            }
            if (nb.type === 'cell') {
              return getOrCreateThermalNode(nb, 'cell', 240, () => (typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP), (v) => { nb.temp = v; }, nx, ny);
            }
            if (nb.type === 'caster') {
              return getOrCreateThermalNode(nb, 'caster', 260, () => (typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP), (v) => { nb.temp = v; }, nx, ny);
            }
            return null;
          };

          // 1. Register conduit nodes + build undirected conductive edges (across bridges too)
          for (const { x, y, b } of thermalConduits) {
            const selfNode = resolveThermalNodeForBuilding(x, y, b);
            if (!selfNode) continue;
            // Surface ambient heat loss on heat_pipe (contributes to distance loss)
            if (b.type === 'heat_pipe') {
              b.temp = coolAndEmitEnvHeat(x, y, b.temp, dt, HEAT_PIPE_AMBIENT_LOSS, 0.22);
            } else if (b.type === 'heat_exchanger') {
              // 1a. Low-pressure fluid (liquid OR gas) flow-through equalization on open fluid sides
              const hxMap = ensureFluidsMap(b);
              for (let d = 0; d < 4; d++) {
                if (!isHxFluidOpen(b, d)) continue;
                const res = resolveFluidSourceAcrossBridge(x, y, d);
                const nb = res ? res.b : null;
                if (!nb) continue;
                const opp = (d + 2) % 4;
                if (isPortClosed(nb, opp)) continue;
                if (nb.type === 'heat_exchanger' && !isHxFluidOpen(nb, opp)) continue;
                const hxKind = getFluidMapKind(hxMap);
                const hxVol = getFluidTotal(hxMap);

                if (nb.type === 'caster' && opp !== nb.dir) {
                  if (hxKind === 'liquid' && hxVol > 0.01) {
                    const sent = pushFluidToTarget(res.x, res.y, d, hxMap, Math.min(hxVol, 6.0 * dt), b.temp ?? AMBIENT_TEMP, 'low', 1.2);
                    if (sent > 1e-5) {
                      const fr = Math.min(1, sent / hxVol);
                      for (const k of Object.keys(hxMap)) {
                        hxMap[k] = Math.max(0, hxMap[k] - hxMap[k] * fr);
                        if (hxMap[k] < 0.005) delete hxMap[k];
                      }
                      syncLegacyFluidFields(b);
                    }
                  }
                  continue;
                }
                if (nb.type === 'vent' && hxKind === 'gas' && hxVol > 0.05) {
                  const exh = Math.min(hxVol, VENT_RATE_SLS * dt);
                  const fr = Math.min(1, exh / hxVol);
                  for (const k of Object.keys(hxMap)) {
                    hxMap[k] = Math.max(0, hxMap[k] - hxMap[k] * fr);
                    if (hxMap[k] < 0.005) delete hxMap[k];
                  }
                  nb.venting = true;
                  nb.ventRate = Math.max(nb.ventRate || 0, dt > 1e-5 ? (exh / dt) : 0);
                  syncLegacyFluidFields(b);
                  continue;
                }
                const isLowContainer = (isFluidContainer(nb.type) && getPressureTier(nb.type) === 'low' && (nb.type !== 'valve' || (nb.open && (d === nb.dir || d === (nb.dir + 2) % 4)))) || nb.type === 'heat_exchanger';
                if (!isLowContainer) continue;
                const nbMap = ensureFluidsMap(nb);
                const nbKind = getFluidMapKind(nbMap);
                if (hxKind && nbKind && hxKind !== nbKind) continue;
                const flowKind = hxKind || nbKind;
                if (!flowKind) continue;
                const isGasFlow = flowKind === 'gas';
                const unitCp = isGasFlow ? 0.28 : 35;
                const hxCapMax = isGasFlow ? getGasCapSL('pipe') : PIPE_CAP_L;
                const nbCap = nb.type === 'heat_exchanger'
                  ? hxCapMax
                  : (isGasFlow ? getGasCapSL(nb.type) : getFluidCap(nb.type));
                const nbVol = getFluidTotal(nbMap);
                const hxFill = hxVol / Math.max(1, hxCapMax);
                const nbFill = nbVol / Math.max(1, nbCap);
                const vRate = nb.type === 'valve' ? (nb.flowRate ?? 1.0) : 1.0;
                const maxStep = (isGasFlow ? 900 : 6.0) * vRate * dt;
                const pushMaxStep = isGasFlow ? maxStep : maxStep * getPipeThermalFlowFactor(b);
                const pullMaxStep = isGasFlow ? maxStep : maxStep * getPipeThermalFlowFactor(nb);
                const canPushToNb = nb.type !== 'valve' || nb.dir === d;
                const canPullFromNb = nb.type !== 'valve' || nb.dir === opp;
                const minVol = isGasFlow ? 0.05 : 0.01;
                if (Math.abs(hxFill - nbFill) > 0.005) {
                  if (canPushToNb && hxFill > nbFill && hxVol > minVol) {
                    const eqVol = (hxVol + nbVol) * (hxCapMax / (hxCapMax + nbCap));
                    const want = Math.min(hxVol - eqVol, nbCap - nbVol, pushMaxStep);
                    if (want > 1e-4) {
                      const fr = Math.min(1, want / hxVol);
                      const nbOldT = typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP;
                      for (const [k, v] of Object.entries(hxMap)) {
                        const mv = v * fr;
                        nbMap[k] = (nbMap[k] || 0) + mv;
                        hxMap[k] = Math.max(0, v - mv);
                        if (hxMap[k] < 0.005) delete hxMap[k];
                      }
                      const nbNewTot = getFluidTotal(nbMap);
                      if (nb.type === 'heat_exchanger') {
                        const cOld = 180 + nbVol * unitCp;
                        nb.temp = (cOld * nbOldT + want * unitCp * (b.temp ?? AMBIENT_TEMP)) / (cOld + want * unitCp);
                      } else if (nbNewTot > 1e-5) {
                        nb.temp = (nbVol * nbOldT + want * (b.temp ?? AMBIENT_TEMP)) / nbNewTot;
                      }
                      syncLegacyFluidFields(b);
                      syncLegacyFluidFields(nb);
                    }
                  } else if (canPullFromNb && nbFill > hxFill && nbVol > minVol) {
                    const filtNb = filterTankPortFluidMap(res.x, res.y, nb, res.portObj, opp, getPhaseSubMap(nbMap, flowKind));
                    const filtTot = getFluidTotal(filtNb);
                    if (filtTot > minVol) {
                      const eqVol = (hxVol + nbVol) * (hxCapMax / (hxCapMax + nbCap));
                      const want = Math.min(eqVol - hxVol, hxCapMax - hxVol, filtTot, pullMaxStep);
                      if (want > 1e-4) {
                        const fr = Math.min(1, want / filtTot);
                        const cOld = 180 + hxVol * unitCp;
                        for (const [k, v] of Object.entries(filtNb)) {
                          const mv = v * fr;
                          hxMap[k] = (hxMap[k] || 0) + mv;
                          nbMap[k] = Math.max(0, (nbMap[k] || 0) - mv);
                          if (nbMap[k] < 0.005) delete nbMap[k];
                        }
                        b.temp = (cOld * (b.temp ?? AMBIENT_TEMP) + want * unitCp * (nb.temp ?? AMBIENT_TEMP)) / (cOld + want * unitCp);
                        syncLegacyFluidFields(b);
                        syncLegacyFluidFields(nb);
                      }
                    }
                  }
                }
              }

              // 1b. High-efficiency air convection driven by local wind speed (exchanges internal fluid & core heat with outside air)
              const hxKindNow = getFluidMapKind(hxMap);
              const hxCap = 180 + getFluidTotal(hxMap) * (hxKindNow === 'gas' ? 0.28 : 35);
              const wb = getEnvWindSpeed(x, y);
              const hxWindMult = 1 + 2.2 * wb;
              const tBefore = typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP;
              const envT = getEnvTemp(x, y);
              const envCap = 120 * getTileThermalCap(x, y);
              const cEffEnv = (hxCap * envCap) / (hxCap + envCap);
              const qEnv = Math.min(cEffEnv * Math.abs(tBefore - envT) * 0.82, 135 * finMult * hxWindMult * Math.abs(tBefore - envT) * dt);
              if (qEnv > 1e-4) {
                const sgn = tBefore > envT ? 1 : -1;
                b.temp = Math.max(-40, Math.min(3200, tBefore - sgn * (qEnv / hxCap)));
                if (inBounds(x, y) && envTempGrid[y]) {
                  envTempGrid[y][x] = Math.max(-40, Math.min(2000, envT + sgn * (qEnv / envCap)));
                }
                selfNode.fluxSum += qEnv;
              }
              // Direct convective exchange with ambient air (25°C), strongly accelerated by wind speed
              const tNow = typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP;
              const airAlpha = 1 - Math.exp(-HX_AIR_EXCHANGE_K * finMult * hxWindMult * dt);
              const airDelta = (AMBIENT_TEMP - tNow) * airAlpha;
              if (Math.abs(airDelta) > 1e-4) {
                b.temp = Math.max(-40, Math.min(3200, tNow + airDelta));
                selfNode.fluxSum += Math.abs(airDelta) * hxCap;
              }
            }

            for (let d = 0; d < 4; d++) {
              // Both heat_pipe and heat_exchanger respect their closedMask
              if ((b.type === 'heat_pipe' || b.type === 'heat_exchanger') && isPortClosed(b, d)) continue;
              const sx = x + DX[d], sy = y + DY[d];
              if (!inBounds(sx, sy)) continue;
              const res = resolveThroughBridge(sx, sy, d);
              const nb = res ? res.b : null;
              if (!nb) continue;
              const opp = (d + 2) % 4;
              if ((nb.type === 'heat_pipe' || nb.type === 'heat_exchanger') && isPortClosed(nb, opp)) continue;
              const nbNode = resolveThermalNodeForBuilding(res.x, res.y, nb);
              if (!nbNode || nbNode === selfNode) continue;
              const lo = Math.min(selfNode.id, nbNode.id);
              const hi = Math.max(selfNode.id, nbNode.id);
              const ek = `${lo}:${hi}`;
              if (edgeKeys.has(ek)) continue;
              edgeKeys.add(ek);
              const hasHP = selfNode.kind === 'hp' || nbNode.kind === 'hp';
              const bothHP = selfNode.kind === 'hp' && nbNode.kind === 'hp';
              const kCond = (bothHP ? HEAT_PIPE_CONDUCT_K : hasHP ? 225 : 165) * finMult;
              edges.push({ a: selfNode, b: nbNode, dirAtoB: d, dirBtoA: opp, k: kCond, hasHP });
            }
          }

          // 2. Multi-substep pairwise conduction (strictly hot -> cold, zero overshoot, per-hop distance loss on heat pipes)
          const subSteps = 4;
          const subDt = dt / subSteps;
          for (let s = 0; s < subSteps; s++) {
            for (const e of edges) {
              const tA = e.a.getT();
              const tB = e.b.getT();
              const diff = tA - tB;
              if (Math.abs(diff) < 0.05) continue;
              const aHot = diff > 0;
              const hot = aHot ? e.a : e.b;
              const cold = aHot ? e.b : e.a;
              const absDiff = Math.abs(diff);
              const cEff = (hot.cap * cold.cap) / (hot.cap + cold.cap);
              const qMax = cEff * absDiff * 0.85;
              const qOut = Math.min(qMax, e.k * absDiff * subDt);
              if (qOut <= 1e-5) continue;
              const lossFrac = e.hasHP ? HEAT_PIPE_HOP_LOSS : 0;
              const qIn = qOut * (1 - lossFrac);
              hot.setT(Math.max(-40, Math.min(3200, hot.getT() - qOut / hot.cap)));
              cold.setT(Math.max(-40, Math.min(3200, cold.getT() + qIn / cold.cap)));
              if (lossFrac > 0) {
                const qLost = qOut - qIn;
                const lx = hot.kind === 'hp' ? hot.x : cold.x;
                const ly = hot.kind === 'hp' ? hot.y : cold.y;
                if (inBounds(lx, ly) && envTempGrid[ly]) {
                  const envCap = 120 * getTileThermalCap(lx, ly);
                  envTempGrid[ly][lx] = Math.max(-40, Math.min(2000, getEnvTemp(lx, ly) + (qLost * 0.35) / envCap));
                }
              }
              hot.fluxSum += qOut;
              cold.fluxSum += qIn;
              if (hot.kind === 'hp' && qOut > hot.bestOutFlux) {
                hot.bestOutFlux = qOut;
                hot.bestOutDir = aHot ? e.dirAtoB : e.dirBtoA;
              }
            }
          }

          // 3. Record thermal power telemetry & work status for all conduits
          for (const { x, y, b } of thermalConduits) {
            const n = nodeMap.get(b);
            const flux = n ? n.fluxSum : 0;
            const transferKW = dt > 1e-5 ? Math.round((flux / Math.max(0.016, dt)) * 0.018) : 0;
            b.lastTransferKW = transferKW;
            if (b.type === 'heat_pipe') {
              b.heatFlowDir = (n && n.bestOutFlux > 0.05) ? n.bestOutDir : -1;
              const tag = transferKW > 0 ? `导热中 ${transferKW}kW (${Math.round(b.temp)}°C)` : `热平衡 (${Math.round(b.temp)}°C)`;
              recordBuildingWork(b, dt, transferKW > 0, tag);
            } else {
              const envNow = Math.round(getEnvTemp(x, y));
              const tag = transferKW > 0 ? `换热中 ${transferKW}kW (${Math.round(b.temp)}°C · 空气${envNow}°C)` : `热平衡 (空气${envNow}°C)`;
              recordBuildingWork(b, dt, transferKW > 0, tag);
            }
          }
        }
        if (regulatorPowerChanged) {
          recomputePowerGrid();
          updateHUD();
        }

        // Apply liquid isentropic thermal effect only (gas adiabatic compression/expansion is handled at compressor/regulator/turbine to prevent P<->T positive feedback)
        for (const [b, oldP] of prevPressures.entries()) {
          if (b.fluidType && b.volL > 0.01 && getFluidMapKind(b.fluids) === 'liquid') {
            b.temp = applyPressureThermalEffect(b.fluidType, b.temp, oldP, b.pressure);
          }
        }

        // Pass 3: Pressure-driven flow between connected same-tier pipes, valves, and tanks
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const a = grid[y][x];
            if (!a || !isFluidContainer(a.type)) continue;
            let flowed = false;
            let outVolTick = 0;
            const initTot = syncLegacyFluidFields(a);
            const aKind = getFluidMapKind(a.fluids);
            if (aKind && initTot > 0.01) {
              const srcTiles = isTank(a.type)
                ? [{ x, y, obj: a }, ...getTankExtensions(x, y).map(e => ({ x: e.x, y: e.y, obj: e.b }))]
                : [{ x, y, obj: a }];
              for (const st of srcTiles) {
                for (let d = 0; d < 4; d++) {
                  const aTot = syncLegacyFluidFields(a);
                  if (aTot <= 0.01) break;
                  if (isPortClosed(st.obj, d)) continue;
                  if (a.type === 'valve' && (!a.open || d !== a.dir)) continue;
                  const rawNx = st.x + DX[d];
                  const rawNy = st.y + DY[d];
                  if (!inBounds(rawNx, rawNy)) continue;
                  const resolved = resolveThroughBridge(rawNx, rawNy, d);
                  const nx = resolved.x, ny = resolved.y, rawB = resolved.b;
                  if (isHub(nx, ny)) {
                    const sendMap = isTank(a.type) ? filterTankPortFluidMap(x, y, a, st.obj, d, a.fluids) : a.fluids;
                    const sendMapTot = getFluidTotal(sendMap);
                    const sendKind = getFluidMapKind(sendMap) || aKind;
                    if (sendMapTot <= 0.005) continue;
                    const sendCap = (sendKind === 'gas' ? Math.min(sendMapTot * 0.55, 1600 * dt) : Math.min(sendMapTot * 0.65, 36 * dt)) * getPipeThermalFlowFactor(a);
                    const moved = deliverFluidToHub(sendMap, sendCap, nx, ny, a.temp);
                    if (moved > 1e-5) {
                      const frac = Math.min(1, moved / sendMapTot);
                      for (const k of Object.keys(sendMap)) {
                        a.fluids[k] = Math.max(0, (a.fluids[k] || 0) - sendMap[k] * frac);
                        if (a.fluids[k] < 0.005) delete a.fluids[k];
                      }
                      syncLegacyFluidFields(a);
                      flowed = true;
                      outVolTick += moved;
                      if (resolved.bridges && resolved.bridges.length) {
                        const pKey = getPrimaryFluidKey(a.fluids) || a.fluidType;
                        const col = (pKey && FLUIDS[pKey]) ? FLUIDS[pKey].color : '#38bdf8';
                        for (const br of resolved.bridges) {
                          if (d % 2 === 0) { br.nsPulse = 0.22; br.nsColor = col; }
                          else { br.ewPulse = 0.22; br.ewColor = col; }
                        }
                      }
                    }
                    continue;
                  }
                  if (!rawB) continue;
                  if (isPortClosed(rawB, (d + 2) % 4)) continue;
                  let b = rawB;
                  let bPortObj = rawB;
                  if (rawB.type === 'tank_ext') {
                    const th = getTankHost(nx, ny);
                    if (!th || th.b === a) continue; // skip internal wall or unattached ext
                    b = th.b;
                  } else if (b === a) {
                    continue;
                  }
                  if (!isFluidContainer(b.type)) continue;
                  if (getPressureTier(a.type) !== getPressureTier(b.type)) continue;
                  if (rawB.type === 'valve' && (!rawB.open || d !== rawB.dir)) continue;

                  const pA = isTank(a.type) ? getTankPortPressure(a, d, st.obj) : a.pressure;
                  const pB = isTank(b.type) ? getTankPortPressure(b, (d + 2) % 4, bPortObj) : b.pressure;
                  const dP = pA - pB;
                  if (dP > 0.01) {
                    const vFactor = Math.min(
                      a.type === 'valve' ? (a.flowRate ?? 1.0) : 1.0,
                      rawB.type === 'valve' ? (rawB.flowRate ?? 1.0) : 1.0
                    ) * getPipeThermalFlowFactor(a);
                    const sendLayerMap = (subMap, phaseKind) => {
                      const subTot = getFluidTotal(subMap);
                      if (subTot <= 0.01) return false;
                      const maxFlow = (phaseKind === 'gas'
                        ? Math.min(subTot * 0.45, dP * 1600 * dt, 3600 * dt)
                        : Math.min(subTot * 0.65, dP * 1200 * dt, 80 * dt)) * vFactor;
                      const moved = mixFluidMapInto(b, subMap, maxFlow, a.temp);
                      if (moved > 1e-5) {
                        const frac = Math.min(1, moved / subTot);
                        for (const k of Object.keys(subMap)) {
                          a.fluids[k] -= subMap[k] * frac;
                          if (a.fluids[k] < 0.005) delete a.fluids[k];
                        }
                        syncLegacyFluidFields(a);
                        if (resolved.bridges.length > 0) {
                          const pKey = getPrimaryFluidKey(subMap);
                          const col = (pKey && FLUIDS[pKey]) ? FLUIDS[pKey].color : (getPressureTier(a.type) === 'high' ? '#f59e0b' : '#38bdf8');
                          for (const br of resolved.bridges) {
                            if (d % 2 === 0) { br.nsPulse = 0.22; br.nsColor = col; }
                            else { br.ewPulse = 0.22; br.ewColor = col; }
                          }
                        }
                        outVolTick += moved;
                        flowed = true;
                        return true;
                      }
                      return false;
                    };
                    if (isTank(a.type)) {
                      const isTopPort = (((st.obj.topPortMask || 0) & (1 << d)) !== 0);
                      const portFlt = getPortFilterList(st.obj, d).filter(k => !!FLUIDS[k]);
                      let claimedTankFluids = null;
                      if (portFlt.length === 0) {
                        claimedTankFluids = new Set();
                        for (const _st of srcTiles) {
                          for (let _d = 0; _d < 4; _d++) {
                            if (isPortClosed(_st.obj, _d)) continue;
                            for (const fk of getPortFilterList(_st.obj, _d)) {
                              if (FLUIDS[fk]) claimedTankFluids.add(fk);
                            }
                          }
                        }
                      }
                      const layers = getTankVerticalLayers(a);
                      const ordered = isTopPort ? layers : [...layers].reverse();
                      const bKind = isTank(b.type) ? null : getFluidMapKind(ensureFluidsMap(b));
                      for (const lyr of ordered) {
                        if (bKind && lyr.pipeKind !== bKind) continue;
                        const filteredMap = {};
                        let hasAny = false;
                        for (const [fk, fv] of Object.entries(lyr.map)) {
                          if (fv <= 1e-5) continue;
                          if (portFlt.length > 0 ? portFlt.includes(fk) : !claimedTankFluids.has(fk)) {
                            filteredMap[fk] = fv;
                            hasAny = true;
                          }
                        }
                        if (!hasAny) continue;
                        if (sendLayerMap(filteredMap, lyr.pipeKind)) break;
                      }
                    } else {
                      sendLayerMap(a.fluids, aKind);
                    }
                  }
                }
              }
            }
            if (a.volL > 0) getPipeThermalFlowFactor(a);
            else a.solidifiedWarn = false;
            a.lastFlowLS = dt > 1e-5 ? (outVolTick / dt) : 0;
            const tag = a.type === 'valve' && !a.open ? '已关闭' : a.solidifiedWarn ? '低温半凝固' : flowed ? '流动中' : a.volL > 0 ? '保压储存' : '空管';
            recordBuildingWork(a, dt, flowed, tag);
          }
        }

        // Step ground environment temperature diffusion & atmospheric dissipation
        stepEnvironmentTemperature(dt);

        // Advance steady-state power & pressure stage goals
        tickStageSteadyGoals(dt);

        // Sample building telemetry once per simulated second for the Stats tab
        telemetryAccum += dt;
        if (telemetryAccum >= 1.0) {
          telemetryAccum -= 1.0;
          if (telemetryAccum >= 1.0) telemetryAccum = 0;
          sampleAllBuildingsTelemetry();
        }

        // Update inspector status live if open
        if (selectedCell) {
          updateInspectorStatusOnly();
        } else if (selectedTerrain) {
          updateTerrainInspectorStatusOnly();
        }
      }

