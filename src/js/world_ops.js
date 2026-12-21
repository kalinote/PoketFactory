      // ===== Building Placement & Demolish =====
      function canAfford(type) {
        return creativeMode || coins >= COSTS[type];
      }

      // Evacuate fluids from a pipe being replaced by a zero-volume bridge into adjacent connected same-tier pipes/tanks
      function evacuatePipeFluidsToNeighbors(x, y, srcPipe) {
        const srcMap = ensureFluidsMap(srcPipe);
        let remTot = getFluidTotal(srcMap);
        const srcKind = getFluidMapKind(srcMap);
        const primaryKey = getPrimaryFluidKey(srcMap);
        if (remTot <= 0.05) return { moved: 0, lost: 0, kind: srcKind, primaryKey };

        const tier = getPressureTier(srcPipe.type);
        const srcTemp = typeof srcPipe.temp === 'number' ? srcPipe.temp : AMBIENT_TEMP;
        const targets = [];
        const seen = new Set([srcPipe]);

        for (let d = 0; d < 4; d++) {
          if (isPortClosed(srcPipe, d)) continue;
          const nx = x + DX[d], ny = y + DY[d];
          if (!inBounds(nx, ny)) continue;
          const res = resolveThroughBridge(nx, ny, d);
          const rawNb = res ? res.b : null;
          if (!rawNb) continue;
          const opp = (d + 2) % 4;
          if (isPortClosed(rawNb, opp)) continue;

          let dst = null, dx = res.x, dy = res.y;
          if (rawNb.type === 'tank_ext') {
            const th = getTankHost(res.x, res.y);
            if (th && th.b && getPressureTier(th.b.type) === tier) { dst = th.b; dx = th.x; dy = th.y; }
          } else if (isFluidContainer(rawNb.type) && getPressureTier(rawNb.type) === tier) {
            if (rawNb.type === 'valve' && (!rawNb.open || (rawNb.dir !== d && rawNb.dir !== opp))) continue;
            dst = rawNb;
          }
          if (!dst || seen.has(dst)) continue;
          seen.add(dst);
          targets.push({ b: dst, x: dx, y: dy });
        }

        let movedTotal = 0;
        for (const t of targets) {
          if (remTot <= 0.01) break;
          const dst = t.b;
          const dstMap = ensureFluidsMap(dst);
          const dstTot = getFluidTotal(dstMap);
          const dstKind = getFluidMapKind(dstMap);
          if (dstTot > 0.05 && dstKind && dstKind !== srcKind) continue;

          let cap = PIPE_CAP_L;
          if (isTank(dst.type)) {
            const ts = getTankStats(t.x, t.y);
            cap = srcKind === 'gas' ? getGasCapSL(dst.type, ts.capL) : ts.capL;
          } else {
            cap = srcKind === 'gas' ? getGasCapSL(dst.type) : PIPE_CAP_L;
          }
          const freeCap = Math.max(0, cap - dstTot);
          if (freeCap <= 0.01) continue;

          const sendAmt = Math.min(remTot, freeCap);
          const frac = sendAmt / remTot;
          const dstTemp = typeof dst.temp === 'number' ? dst.temp : AMBIENT_TEMP;
          for (const k of Object.keys(srcMap)) {
            const take = (srcMap[k] || 0) * frac;
            if (take > 1e-6) {
              dstMap[k] = (dstMap[k] || 0) + take;
              srcMap[k] = Math.max(0, (srcMap[k] || 0) - take);
              if (srcMap[k] < 0.005) delete srcMap[k];
            }
          }
          const newDstTot = dstTot + sendAmt;
          dst.temp = newDstTot > 0.01 ? ((dstTemp * dstTot + srcTemp * sendAmt) / newDstTot) : srcTemp;
          syncLegacyFluidFields(dst);
          movedTotal += sendAmt;
          remTot = getFluidTotal(srcMap);
        }
        return { moved: movedTotal, lost: remTot, kind: srcKind, primaryKey };
      }

      function placeAt(x, y, type, dir, silentCostToast = false) {
        const ev = evaluatePlacement(x, y, type);
        if (!ev.ok) {
          if (!silentCostToast && ev.toast) showToast(ev.toast);
          return false;
        }
        const existing = grid[y][x];
        const { canReplaceBelt, canReplacePipe, canReplaceForBridge, replacedCost, netCost } = ev;

        const finalDir = canReplaceBelt ? existing.dir : canReplacePipe ? inferPipeDir(x, y) : dir;
        const cloneSolidItem = (it) => ({
          type: it.type,
          temp: typeof it.temp === 'number' ? it.temp : AMBIENT_TEMP,
          mat: cloneSolidMat(it.mat),
          meltProg: it.meltProg || 0
        });
        const carriedItem = (canReplaceBelt && existing.item && (type === 'storage' || isBeltType(type) || type === 'splitter'))
          ? { ...cloneSolidItem(existing.item), progress: existing.item.progress ?? 0.5, fromDir: existing.item.fromDir ?? ((finalDir + 2) % 4) }
          : null;
        let carriedFluid = null;
        if (canReplacePipe) {
          const fm = ensureFluidsMap(existing);
          const fTot = getFluidTotal(fm);
          if (fTot > 1e-4) {
            carriedFluid = { fluids: { ...fm }, temp: typeof existing.temp === 'number' ? existing.temp : AMBIENT_TEMP };
          }
        }
        const bridgeEvac = (canReplaceForBridge && existing && isFluidContainer(existing.type)) ? evacuatePipeFluidsToNeighbors(x, y, existing) : null;
        const bridgeLostItem = (canReplaceForBridge && existing && isBeltType(existing.type) && existing.item) ? existing.item.type : null;
        coins -= netCost;
        grid[y][x] = createBuilding(type, finalDir);
        if (carriedItem) {
          if (type === 'storage') {
            grid[y][x].items.push({ type: carriedItem.type, temp: carriedItem.temp, mat: carriedItem.mat, meltProg: carriedItem.meltProg });
          } else if (isBeltType(type) || type === 'splitter') {
            grid[y][x].item = { type: carriedItem.type, temp: carriedItem.temp, mat: carriedItem.mat, meltProg: carriedItem.meltProg, progress: carriedItem.progress, fromDir: carriedItem.fromDir, moved: false };
          }
        }
        if (carriedFluid) {
          const dst = grid[y][x];
          dst.fluids = { ...carriedFluid.fluids };
          dst.temp = carriedFluid.temp;
          syncLegacyFluidFields(dst);
        }
        if (canReplaceBelt) {
          placeDir = finalDir;
          if (replacedCost > 0) spawnFloatText(x + 0.5, y + 0.4, `+$${replacedCost} 回收`, '#34d399');
        } else if (canReplacePipe) {
          placeDir = finalDir;
          spawnFloatText(x + 0.5, y + 0.4, `+$${COSTS.pipe} 回收`, '#34d399');
        } else if (canReplaceForBridge) {
          if (replacedCost > 0) spawnFloatText(x + 0.5, y + 0.4, `+$${replacedCost} 回收`, '#34d399');
          if (bridgeEvac) {
            const unit = bridgeEvac.kind === 'gas' ? 'SL' : 'L';
            const fName = (bridgeEvac.primaryKey && FLUIDS[bridgeEvac.primaryKey]) ? FLUIDS[bridgeEvac.primaryKey].name : '流体';
            const fmtAmt = (v) => bridgeEvac.kind === 'gas' ? Math.round(v) + unit : v.toFixed(1) + unit;
            if (bridgeEvac.lost > 0.05) {
              spawnFloatText(x + 0.5, y + 0.1, `弃掉 ${fmtAmt(bridgeEvac.lost)} ${fName}`, '#fb923c');
              if (!silentCostToast) showToast(`覆盖运输桥：已回挤 ${fmtAmt(bridgeEvac.moved)}，余量 ${fmtAmt(bridgeEvac.lost)} ${fName} 无法容纳已弃掉`);
            } else if (bridgeEvac.moved > 0.05) {
              spawnFloatText(x + 0.5, y + 0.1, `已回挤 ${fmtAmt(bridgeEvac.moved)}`, '#38bdf8');
            }
          } else if (bridgeLostItem) {
            const iName = (ITEMS[bridgeLostItem] && ITEMS[bridgeLostItem].name) || '物品';
            spawnFloatText(x + 0.5, y + 0.1, `弃掉 ${iName}`, '#fb923c');
          }
        }
        recomputePowerGrid();
        sfxPlace();
        saveGame();
        updateHUD();
        return true;
      }

      function demolishAt(x, y) {
        if (!inBounds(x, y) || isHub(x, y)) return false;
        const b = grid[y][x];
        if (!b) return false;
        const refund = creativeMode ? 0 : (COSTS[b.type] || 0);
        coins += refund;
        grid[y][x] = null;
        if (selectedCell && selectedCell.x === x && selectedCell.y === y) {
          selectedCell = null;
        }
        recomputePowerGrid();
        spawnFloatText(x + 0.5, y + 0.5, creativeMode ? '已拆除' : `+$${refund}`, '#34d399');
        sfxDemolish();
        saveGame();
        updateHUD();
        return true;
      }

      function getBoxBounds(box) {
        return {
          minX: Math.min(box.x1, box.x2),
          maxX: Math.max(box.x1, box.x2),
          minY: Math.min(box.y1, box.y2),
          maxY: Math.max(box.y1, box.y2)
        };
      }

      function getBuildingsInBox(box) {
        if (!box) return [];
        const { minX, maxX, minY, maxY } = getBoxBounds(box);
        const list = [];
        for (let y = minY; y <= maxY; y++) {
          for (let x = minX; x <= maxX; x++) {
            const b = grid[y][x];
            if (b) list.push({ x, y, b });
          }
        }
        return list;
      }

      function clearBoxSelection() {
        boxSelecting = false;
        boxSelection = null;
        longPressTile = null;
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        const bar = document.getElementById('batchDemolishBar');
        if (bar) bar.classList.remove('show');
      }

      function updateBatchDemolishBar() {
        const bar = document.getElementById('batchDemolishBar');
        if (!bar) return;
        if (!boxSelection || boxSelecting) {
          bar.classList.remove('show');
          return;
        }
        const items = getBuildingsInBox(boxSelection);
        if (items.length === 0) {
          clearBoxSelection();
          return;
        }
        const totalRefund = creativeMode ? 0 : items.reduce((s, it) => s + (COSTS[it.b.type] || 0), 0);
        document.getElementById('batchInfo').textContent = creativeMode ? `已选 ${items.length} 座 · 创造模式免费拆除` : `已选 ${items.length} 座 · 退还 +$${totalRefund}`;
        document.getElementById('btnConfirmBatchDemolish').textContent = `批量拆除 (${items.length})`;
        bar.classList.add('show');
      }

      function executeBatchDemolish() {
        if (!boxSelection) return false;
        const items = getBuildingsInBox(boxSelection);
        if (items.length === 0) {
          clearBoxSelection();
          return false;
        }
        let totalRefund = 0;
        let sumX = 0, sumY = 0;
        for (const { x, y, b } of items) {
          totalRefund += creativeMode ? 0 : (COSTS[b.type] || 0);
          grid[y][x] = null;
          spawnSpark(x + 0.5, y + 0.5, '#f87171');
          sumX += x + 0.5;
          sumY += y + 0.5;
        }
        coins += totalRefund;
        selectedCell = null;
        spawnFloatText(sumX / items.length, sumY / items.length, creativeMode ? `拆除 ${items.length}` : `+$${totalRefund}`, '#34d399');
        recomputePowerGrid();
        sfxDemolish();
        clearBoxSelection();
        saveGame();
        updateHUD();
        updateInspector();
        showToast(creativeMode ? `🗑️ 已批量拆除 ${items.length} 座建筑` : `🗑️ 已批量拆除 ${items.length} 座建筑，退还 +$${totalRefund}`);
        return true;
      }

      // ===== Simulation Logic =====
      function spawnFloatText(gx, gy, text, color) {
        particles.push({
          kind: 'text',
          x: gx,
          y: gy,
          vy: -0.9,
          text,
          color,
          life: 0.95,
          maxLife: 0.95
        });
      }

      function spawnSpark(gx, gy, color) {
        for (let i = 0; i < 6; i++) {
          const ang = (Math.PI * 2 * i) / 6 + Math.random() * 0.4;
          const spd = 0.8 + Math.random() * 1.1;
          particles.push({
            kind: 'dot',
            x: gx,
            y: gy,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            color,
            life: 0.45,
            maxLife: 0.45
          });
        }
      }

      function isMoltenFluidKey(k) {
        return !!(FLUIDS[k] && FLUIDS[k].kind === 'liquid' && (FLUIDS[k].meltC || 0) >= 300);
      }

      const SUB_TO_LIQUID_KEY = {
        h2o: 'water', fe: 'molten_iron', cu: 'molten_copper', pb: 'molten_lead',
        feo: 'molten_feo', ch3oh: 'methanol'
      };

      function substanceToPoolKey(sid) {
        return SUB_TO_LIQUID_KEY[sid] || sid;
      }

      function getPipeThermalFlowFactor(pipeObj) {
        if (!pipeObj || !pipeObj.fluidType) {
          if (pipeObj) pipeObj.solidifiedWarn = false;
          return 1.0;
        }
        const fMap = ensureFluidsMap(pipeObj);
        const tK = cToK(pipeObj.temp ?? AMBIENT_TEMP);
        const pAbs = P_ATM_ABS + (pipeObj.pressure || 0);
        let semiSolid = false;
        for (const [k, v] of Object.entries(fMap)) {
          if (v <= 0.01) continue;
          const sid = resolveSubstanceId(k);
          if (!sid) continue;
          const ptsK = getSubstancePhasePointsK(sid, pAbs);
          const meltC = kToC(ptsK.meltK);
          // High-melt molten liquids (>=300°C) keep an 80K mushy-zone margin; other substances turn sluggish below meltK
          const thresholdK = meltC >= 300 ? (ptsK.meltK - 80) : ptsK.meltK;
          if (tK < thresholdK) {
            semiSolid = true;
            break;
          }
        }
        if (semiSolid) {
          pipeObj.solidifiedWarn = true;
          return 0.08;
        }
        pipeObj.solidifiedWarn = false;
        return 1.0;
      }

      function tryRemeltComposedSolids(vessel, targetLiqMap, tempC, isChamber) {
        if (!vessel || !Array.isArray(vessel.solids) || vessel.solids.length === 0) return false;
        const tempK = cToK(tempC);
        for (let i = 0; i < vessel.solids.length; i++) {
          const s = vessel.solids[i];
          if (!s || (!s.mat && !s.comp)) continue;
          const ev = evalSolidEntity(s);
          if (tempK >= ev.meltK + 10) {
            vessel.solids.splice(i, 1);
            const totalL = 2.0;
            for (const [sid, w] of Object.entries(ev.comp)) {
              const addL = totalL * w;
              if (addL <= 0.005) continue;
              const fk = substanceToPoolKey(sid);
              if (isChamber && fk === 'water') {
                vessel.waterInL = (vessel.waterInL || 0) + addL;
              } else {
                targetLiqMap[fk] = (targetLiqMap[fk] || 0) + addL;
              }
            }
            if (isChamber) {
              vessel.chamberTemp = Math.max(AMBIENT_TEMP, vessel.chamberTemp - 25);
              vessel.gasOutTemp = vessel.chamberTemp;
            } else {
              vessel.temp = Math.max(AMBIENT_TEMP, (vessel.temp ?? AMBIENT_TEMP) - 20);
            }
            return true;
          }
        }
        return false;
      }
      function deliverItem(itemType, tx, ty, mat = null) {
        if (itemType === 'package' && mat && mat.kind === 'package' && Array.isArray(mat.items)) {
          for (const inner of mat.items) {
            deliverItem(inner.type, tx, ty, inner.mat || null);
          }
          return;
        }
        if (itemType === 'canister' && mat && mat.kind === 'canister' && mat.fluids) {
          const tot = getFluidTotal(mat.fluids);
          if (tot > 1e-4) deliverFluidToHub(mat.fluids, tot, tx, ty, typeof mat.temp === 'number' ? mat.temp : AMBIENT_TEMP);
          return;
        }
        const def = ITEMS[itemType];
        if (!def) return;
        const baseVal = (mat && typeof mat.value === 'number') ? mat.value : def.value;
        const val = (mat && hasPerk('precision_mold')) ? Math.round(baseVal * 1.3) : baseVal;
        const col = (mat && mat.color) ? mat.color : def.color;
        deliveredCounts[itemType] = (deliveredCounts[itemType] || 0) + 1;
        coins += val;
        incomeLog.push({ time: performance.now(), amount: val });
        spawnFloatText(tx + 0.5, ty + 0.35, mat && mat.fullName ? `+$${val} ${mat.fullName}` : `+$${val}`, '#fbbf24');
        spawnSpark(tx + 0.5, ty + 0.5, col);
        sfxCoin();

        if (true) {
          recordStageSolidDelivery(itemType, mat);
        } else if (false) {
          orderProgress += 1;
          if (orderProgress >= currentOrder.target) {
            const reward = currentOrder.reward;
            coins += reward;
            sfxOrder();
            showToast(`🎉 订单 #${currentOrder.num} 完成！奖励 +$${reward}`);
            orderIndex += 1;
            orderProgress = 0;
            currentOrder = getOrderSpec(orderIndex);
            saveGame();
          }
        }
        updateHUD();
      }

      function tryInsertItem(nx, ny, itemType, moveDir, temp = AMBIENT_TEMP, mat = null, meltProg = 0) {
        if (!inBounds(nx, ny)) return false;
        if (isHub(nx, ny)) {
          deliverItem(itemType, nx, ny, mat);
          return true;
        }
        const target = grid[ny][nx];
        if (!target) return false;
        if (target.type === 'bridge') {
          const dest = resolveThroughBridge(nx, ny, moveDir);
          if (!dest.bridges.length) return false;
          const ok = tryInsertItem(dest.x, dest.y, itemType, moveDir, temp, mat, meltProg);
          if (ok) {
            const col = (ITEMS[itemType] && ITEMS[itemType].color) || '#60a5fa';
            for (const br of dest.bridges) {
              if (moveDir % 2 === 0) { br.nsPulse = 0.25; br.nsColor = col; }
              else { br.ewPulse = 0.25; br.ewColor = col; }
            }
          }
          return ok;
        }
        const fromDir = (moveDir + 2) % 4;

        if (isBeltType(target.type)) {
          if (target.item !== null) return false;
          target.item = { type: itemType, temp, mat, meltProg: meltProg || 0, progress: 0, fromDir, moved: true };
          return true;
        }
        if (target.type === 'splitter') {
          if (fromDir === target.dir) return false; // don't push into front output
          if (target.item !== null) return false;
          target.item = { type: itemType, temp, mat, meltProg: meltProg || 0, progress: 0, fromDir, moved: true };
          return true;
        }
        if (target.type === 'merger') {
          if (fromDir === target.dir) return false; // front is output
          const side = getMergerSide(target.dir, fromDir);
          if (!side || target.inSlots[side] !== null) return false;
          target.inSlots[side] = { type: itemType, temp, mat, meltProg: meltProg || 0, moved: true };
          return true;
        }
        if (target.type === 'packer') {
          if (fromDir === target.dir) return false; // front is output
          if (!Array.isArray(target.buf)) target.buf = [];
          if (!Array.isArray(target.outQueue)) target.outQueue = [];
          if (target.mode === 'unpack') {
            if (itemType !== 'package' || !mat || mat.kind !== 'package' || !Array.isArray(mat.items)) return false;
            if (target.outQueue.length > 0) return false;
            for (const it of mat.items) {
              target.outQueue.push({
                type: it.type,
                temp: typeof it.temp === 'number' ? it.temp : temp,
                mat: cloneSolidMat(it.mat),
                meltProg: 0
              });
            }
            return true;
          } else {
            // Pack mode: disallow nesting package inside package
            if (itemType === 'package') return false;
            const maxCap = target.packPolicy === 'count'
              ? Math.max(1, Math.min(PACKER_MAX_ITEMS, Math.round(target.packTargetCount || PACKER_DEFAULT_COUNT)))
              : PACKER_MAX_ITEMS;
            if (target.buf.length >= maxCap || target.outQueue.length >= 2) return false;
            target.buf.push({ type: itemType, temp, mat: cloneSolidMat(mat), meltProg: meltProg || 0 });
            return true;
          }
        }
        if (target.type === 'bottler') {
          if (target.mode !== 'empty') return false; // fill mode takes fluids from pipes, not solid items
          if (fromDir === target.dir) return false; // front is fluid output
          if (itemType !== 'canister' || !mat || mat.kind !== 'canister' || !mat.fluids) return false;
          const inFluids = mat.fluids;
          const inTot = getFluidTotal(inFluids);
          if (inTot <= 1e-4) return false;
          const inKind = mat.fluidKind || getFluidMapKind(inFluids) || 'liquid';
          const curMap = ensureFluidsMap(target);
          const curTot = getFluidTotal(curMap);
          const curKind = curTot > 1e-4 ? getFluidMapKind(curMap) : null;
          if (curKind && curKind !== inKind) return false;
          const maxBuf = inKind === 'gas' ? BOTTLER_GAS_SL * 2.5 : BOTTLER_LIQ_L * 2.0;
          if (curTot + inTot > maxBuf + 1e-3) return false;
          const inT = typeof mat.temp === 'number' ? mat.temp : temp;
          const curT = typeof target.temp === 'number' ? target.temp : AMBIENT_TEMP;
          target.temp = (curTot + inTot > 1e-4) ? ((curT * curTot + inT * inTot) / (curTot + inTot)) : inT;
          for (const [fk, fv] of Object.entries(inFluids)) {
            if (fv > 1e-4 && FLUIDS[fk]) curMap[fk] = (curMap[fk] || 0) + fv;
          }
          target.fluids = curMap;
          syncLegacyFluidFields(target);
          return true;
        }
        if (target.type === 'cell') {
          if (isPortClosed(target, fromDir) || fromDir === target.dir) return false;
          if (!Array.isArray(target.anode)) target.anode = [];
          if (!Array.isArray(target.cathode)) target.cathode = [];
          if (itemType === 'iron_ingot' || itemType === 'lead_ingot') {
            if (target.anode.length >= 12) return false;
            target.anode.push({ type: itemType, temp });
            return true;
          }
          if (itemType === 'copper_ingot' || itemType === 'pbo2') {
            if (target.cathode.length >= 12) return false;
            target.cathode.push({ type: itemType, temp });
            return true;
          }
          if (itemType === 'coal' || itemType === 'pbso4') {
            const useAnode = target.anode.length <= target.cathode.length;
            const slot = useAnode ? target.anode : target.cathode;
            if (slot.length >= 12) return false;
            slot.push({ type: itemType, temp });
            return true;
          }
          return false;
        }
        if (target.type === 'storage') {
          if (isPortClosed(target, fromDir)) return false;
          const effOut = getEffectiveStorageOutMask(nx, ny, target);
          if (effOut & (1 << fromDir)) return false; // configured as output
          if (target.items.length >= STORAGE_CAP) return false;
          target.items.push({ type: itemType, temp, mat });
          return true;
        }
        if (isTank(target.type) || target.type === 'tank_ext') {
          if (isPortClosed(target, fromDir)) return false;
          if (!ITEMS[itemType]) return false;
          const tHost = isTank(target.type) ? { x: nx, y: ny, b: target } : getTankHost(nx, ny);
          if (!tHost) return false;
          const hb = tHost.b;
          if (!Array.isArray(hb.solids)) hb.solids = [];
          const tSt = getTankStats(tHost.x, tHost.y);
          if (hb.solids.length >= tSt.solidCap) return false;
          const sTemp = typeof temp === 'number' ? temp : AMBIENT_TEMP;
          hb.solids.push({ type: itemType, temp: sTemp, mat: mat || null });
          const def = ITEMS[itemType];
          const sCap = (def.massG || 500) * (def.cp || 0.5) * 0.25;
          const tCap = 300 + getLiquidTotal(hb.fluids) * 400 + hb.solids.length * 120;
          hb.temp = ((hb.temp ?? AMBIENT_TEMP) * tCap + sTemp * sCap) / (tCap + sCap);
          return true;
        }
        if (isThermalChamber(target.type)) {
          if (isPortClosed(target, fromDir)) return false;
          if (isChamberDirSolidOut(target, fromDir) || isChamberDirGasOut(target, fromDir)) return false;
          // Dedicated firebox fuel injection port: only accepts fuels in FUEL_SPECS, never enters reaction solids!
          if (target.type === 'furnace' && isChamberDirFuelIn(target, fromDir)) {
            if (!FUEL_SPECS[itemType]) return false;
            if (!Array.isArray(target.fuelBuf)) target.fuelBuf = [];
            if (target.fuelBuf.length >= FUEL_BUF_CAP) return false;
            target.fuelBuf.push({ type: itemType, temp: typeof temp === 'number' ? temp : AMBIENT_TEMP });
            return true;
          }
          if (!ITEMS[itemType]) return false;
          if (!Array.isArray(target.solids)) target.solids = [];
          const st = getChamberStats(nx, ny);
          if (target.solids.length >= st.solidCap) return false;
          target.solids.push({ type: itemType, temp: typeof temp === 'number' ? temp : AMBIENT_TEMP, mat: mat || null });
          return true;
        }
        if (target.type === 'chamber_ext') {
          if (isPortClosed(target, fromDir)) return false;
          if (isChamberDirSolidOut(target, fromDir) || isChamberDirGasOut(target, fromDir)) return false;
          const host = getChamberHost(nx, ny);
          if (!host) return false;
          if (host.b.type === 'furnace' && isChamberDirFuelIn(target, fromDir)) {
            if (!FUEL_SPECS[itemType]) return false;
            if (!Array.isArray(host.b.fuelBuf)) host.b.fuelBuf = [];
            if (host.b.fuelBuf.length >= FUEL_BUF_CAP) return false;
            host.b.fuelBuf.push({ type: itemType, temp: typeof temp === 'number' ? temp : AMBIENT_TEMP });
            return true;
          }
          if (!ITEMS[itemType]) return false;
          if (!Array.isArray(host.b.solids)) host.b.solids = [];
          const st = getChamberStats(host.x, host.y);
          if (host.b.solids.length >= st.solidCap) return false;
          host.b.solids.push({ type: itemType, temp: typeof temp === 'number' ? temp : AMBIENT_TEMP, mat: mat || null });
          return true;
        }
        if (target.type === 'coal_gen') {
          if (itemType !== 'coal') return false;
          if (target.fuelQueue.length >= 3) return false;
          target.fuelQueue.push('coal');
          return true;
        }
        if (target.type === 'assembler') {
          if (fromDir === target.dir) return false;
          const rec = ASSEMBLER_RECIPES[target.recipe];
          const needed = rec.inputs[itemType] || 0;
          if (needed === 0) return false;
          const cur = target.buffer[itemType] || 0;
          if (cur >= needed + 1) return false;
          target.buffer[itemType] = cur + 1;
          if (!target.bufferTemps) target.bufferTemps = {};
          if (!Array.isArray(target.bufferTemps[itemType])) target.bufferTemps[itemType] = [];
          target.bufferTemps[itemType].push(typeof temp === 'number' ? temp : AMBIENT_TEMP);
          return true;
        }
        return false;
      }

      function rotateMaskCW(mask) {
        let out = 0;
        for (let d = 0; d < 4; d++) {
          if (mask & (1 << d)) out |= (1 << ((d + 1) % 4));
        }
        return out;
      }

      function getStorageForcedInputMask(x, y) {
        let forced = 0;
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d];
          const ny = y + DY[d];
          if (!inBounds(nx, ny)) continue;
          const nb = grid[ny][nx];
          if (nb && isBeltType(nb.type) && nb.dir === (d + 2) % 4) {
            forced |= (1 << d);
          }
        }
        return forced;
      }

      function getEffectiveStorageOutMask(x, y, b) {
        const base = typeof b.outMask === 'number' ? b.outMask : (1 << (b.dir & 3));
        return base & ~getStorageForcedInputMask(x, y) & ~(b.closedMask || 0);
      }

      function getMergerSide(mergerDir, fromDir) {
        if (fromDir === (mergerDir + 3) % 4) return 'L';
        if (fromDir === (mergerDir + 2) % 4) return 'C';
        if (fromDir === (mergerDir + 1) % 4) return 'R';
        return null;
      }

      function getConnectedMergerSides(x, y, mergerDir) {
        const sides = [
          { side: 'L', d: (mergerDir + 3) % 4 },
          { side: 'C', d: (mergerDir + 2) % 4 },
          { side: 'R', d: (mergerDir + 1) % 4 }
        ];
        const feedsInto = (sx, sy, src, intoMe) => canBuildingOutputSolidToDir(sx, sy, src, intoMe);
        const connected = [];
        for (const { side, d } of sides) {
          const nx = x + DX[d];
          const ny = y + DY[d];
          if (!inBounds(nx, ny)) continue;
          const nb = grid[ny][nx];
          if (!nb) continue;
          const intoMe = (d + 2) % 4;
          if (nb.type === 'bridge') {
            const back = resolveThroughBridge(nx, ny, d);
            if (back && feedsInto(back.x, back.y, back.b, intoMe, d)) {
              connected.push(side);
            }
          } else if (feedsInto(nx, ny, nb, intoMe, d)) {
            connected.push(side);
          }
        }
        return connected;
      }

