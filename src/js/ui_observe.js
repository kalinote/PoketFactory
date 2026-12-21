      // ===== Toast & UI Sync =====
      let toastTimer = null;
      function showToast(msg) {
        const el = document.getElementById('toast');
        el.textContent = msg;
        el.classList.add('show');
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove('show'), 2100);
      }

      function updateHUD() {
        const coinEl = document.getElementById('coinDisplay');
        const bailoutActive = !creativeMode && coins < BAILOUT_COIN_FLOOR;
        coinEl.textContent = creativeMode ? '💰 创造 ∞' : (bailoutActive ? `💰 $${coins} ↑` : `💰 $${coins}`);
        coinEl.title = bailoutActive
          ? `低资金保底回费中：每 ${BAILOUT_INTERVAL_SEC}s 自动补贴 +$1，直至恢复至 $${BAILOUT_COIN_FLOOR}`
          : '当前可用金币（低于 $50 时交易中心自动缓慢补贴保底）';
        const btnCr = document.getElementById('btnCreative');
        if (btnCr) {
          btnCr.classList.toggle('active', creativeMode);
          btnCr.title = creativeMode ? '创造模式：已开启（免费建造，点此关闭）' : '创造模式：已关闭（点此开启免费建造）';
        }

        const now = performance.now();
        incomeLog = incomeLog.filter(e => now - e.time <= 15000);
        const recentSum = incomeLog.reduce((s, e) => s + e.amount, 0);
        const perMin = Math.round(recentSum * 4);
        document.getElementById('rateDisplay').textContent = '+$' + perMin + '/分';

        const pEl = document.getElementById('powerDisplay');
        if (pEl) {
          pEl.textContent = `⚡ ${formatPower(powerState.totalSupply)}/${formatPower(powerState.totalDemand)}`;
          pEl.className = 'power-pill' + (
            powerState.totalDemand === 0 ? '' :
            powerState.totalSupply >= powerState.totalDemand ? '' :
            powerState.totalSupply > 0 ? ' warn' : ' bad'
          );
        }

        const { stage: st, doneCount, pct, focusGoal } = getStageSummary();
        document.getElementById('orderBadge').textContent = st.isEndless
          ? `📜 自由合同`
          : `阶段 ${st.num}/${MAIN_STAGES.length} · ${st.title}`;
        document.getElementById('orderTitle').textContent = st.isEndless
          ? `${focusGoal.label} (${formatGoalProgressText(focusGoal)})`
          : `[${doneCount}/${st.reqCount}] ${focusGoal.label} (${formatGoalProgressText(focusGoal)})`;
        document.getElementById('orderReward').textContent = '+$' + st.reward;
        document.getElementById('orderFill').style.width = pct + '%';

        document.getElementById('dirChip').textContent = DIR_ARROWS[placeDir];
        document.getElementById('pauseBanner').classList.toggle('show', paused);
        document.getElementById('btnPause').textContent = paused ? '▶' : '⏸';
        document.getElementById('btnPause').classList.toggle('warn', paused);
        document.getElementById('btnSpeed').textContent = speedMult + 'x';
        document.getElementById('btnSpeed').classList.toggle('active', speedMult > 1);
        document.getElementById('btnMute').textContent = muted ? '🔇' : '🔊';
        document.getElementById('btnPowerView').classList.toggle('active', showPowerOverlay);
        const thBtn = document.getElementById('btnThermalView');
        if (thBtn) thBtn.classList.toggle('active', showThermalOverlay);
      }

      function openHubStatsModal() {
        const listEl = document.getElementById('hubStatsList');
        let totalCount = 0;
        let totalCoins = 0;
        let totalMassG = 0;
        let totalVolCm3 = 0;
        const entries = Object.keys(ITEMS)
          .map(key => {
            const def = ITEMS[key];
            const count = deliveredCounts[key] || 0;
            const revenue = count * def.value;
            const massG = count * (def.massG || 0);
            const volCm3 = count * getItemVolumeCm3(key);
            totalCount += count;
            totalCoins += revenue;
            totalMassG += massG;
            totalVolCm3 += volCm3;
            return { key, def, count, revenue, massG, volCm3 };
          })
          .filter(e => e.count > 0);
        entries.sort((a, b) => b.count - a.count || a.def.value - b.def.value);

        document.getElementById('hubTotalCount').textContent = totalCount + ' 个';
        document.getElementById('hubTotalMass').textContent = formatMass(totalMassG);
        document.getElementById('hubTotalVol').textContent = formatVolume(totalVolCm3);
        document.getElementById('hubTotalCoins').textContent = '$' + totalCoins;

        if (entries.length === 0) {
          listEl.innerHTML = `<div style="text-align:center;color:#93a4c3;font-size:12px;padding:18px 0;">尚未向交易中心交付过物品</div>`;
        } else {
          listEl.innerHTML = entries.map(e => `
            <div class="goal-row">
              <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                <span>${itemChipHtml(e.key)}</span>
                <span style="color:#93a4c3;font-size:10px;">ρ${e.def.density}</span>
              </div>
              <div style="display:flex;align-items:center;gap:7px;flex-shrink:0;">
                <span style="font-weight:700;color:#e2e8f0;">×${e.count}</span>
                <span style="font-weight:700;color:#34d399;font-size:11px;">${formatMass(e.massG)}</span>
                <span style="font-weight:700;color:#a78bfa;font-size:11px;">${formatVolume(e.volCm3)}</span>
                <span style="font-weight:800;color:#fbbf24;min-width:38px;text-align:right;">$${e.revenue}</span>
              </div>
            </div>
          `).join('');
        }
        document.getElementById('hubModal').classList.add('show');
      }

      function updateTerrainInspector(x, y) {
        const bar = document.getElementById('inspectorBar');
        const ore = getOre(x, y);
        const obs = getObstacle(x, y);
        const nameEl = document.getElementById('inspName');
        const coordEl = document.getElementById('inspCoord');
        const statusEl = document.getElementById('inspStatus');
        const effEl = document.getElementById('inspEff');
        const tagEl = document.getElementById('inspStateTag');
        const rateEl = document.getElementById('inspRate');
        const controls = document.getElementById('inspControls');

        coordEl.textContent = `(${x + 1}, ${y + 1})`;
        const mLblT = document.getElementById('inspMetricLabel');
        if (mLblT) mLblT.textContent = '地形';
        controls.innerHTML = '';
        const invBox = document.getElementById('storageInvBox');
        if (invBox) invBox.classList.remove('show');
        const portBarT = document.getElementById('storagePortBar');
        if (portBarT) portBarT.classList.remove('show');
        const rxnBoxT = document.getElementById('reactionBox');
        if (rxnBoxT) rxnBoxT.classList.remove('show');

        if (ore) {
          const def = ITEMS[ore];
          const envT = getEnvTemp(x, y);
          const cap = getTileThermalCap(x, y);
          nameEl.textContent = `${def.name.replace('矿石', '')}矿脉` + (def.formula ? ` (${def.formula})` : '');
          statusEl.textContent = `${formatMass(def.massG)} · ρ${def.density}g/cm³ · 环境 ${envT.toFixed(1)}°C · 热容 ${cap.toFixed(2)}×`;
          effEl.textContent = '可建造';
          effEl.className = 'eff-pill eff-high';
          tagEl.textContent = isNearWater(x, y) ? '临水高热容 · 需采矿机' : '需放置采矿机 (10kW)';
          rateEl.textContent = `${envT.toFixed(1)}°C`;
          const minerBtn = document.createElement('button');
          minerBtn.className = 'mini-btn selected';
          minerBtn.textContent = '⛏️ 切换采矿机建造';
          minerBtn.addEventListener('click', () => {
            selectedTerrain = null;
            updateInspector();
            selectTool('miner');
            sfxRotate();
          });
          controls.appendChild(minerBtn);
        } else if (obs === 'water') {
          const envT = getEnvTemp(x, y);
          const cap = getTileThermalCap(x, y);
          nameEl.textContent = '水域 (H₂O)';
          statusEl.textContent = `天然水源 · 环境 ${envT.toFixed(1)}°C · 比热容 4.18 J/(g·K) · 热容 ${cap.toFixed(1)}×`;
          effEl.textContent = '可抽水';
          effEl.className = 'eff-pill eff-high';
          tagEl.textContent = '高比热容冷源缓冲';
          rateEl.textContent = '无限水源';
          const pumpBtn = document.createElement('button');
          pumpBtn.className = 'mini-btn selected';
          pumpBtn.textContent = '💧 切换液体泵建造';
          pumpBtn.addEventListener('click', () => {
            selectedTerrain = null;
            updateInspector();
            selectTool('pump');
            sfxRotate();
          });
          controls.appendChild(pumpBtn);
        } else if (obs === 'rock') {
          const envT = getEnvTemp(x, y);
          const cap = getTileThermalCap(x, y);
          nameEl.textContent = '岩石障碍';
          statusEl.textContent = `坚硬岩层 · 环境 ${envT.toFixed(1)}°C · 热容 ${cap.toFixed(1)}× · 不可建造`;
          effEl.textContent = '障碍';
          effEl.className = 'eff-pill eff-low';
          tagEl.textContent = '需绕行铺设';
          rateEl.textContent = '不可通行';
        } else {
          const envT = getEnvTemp(x, y);
          const cap = getTileThermalCap(x, y);
          const nearW = isNearWater(x, y);
          nameEl.textContent = nearW ? '湿润岸边地面' : '平整地面';
          statusEl.textContent = `地貌：${currentBiome.name} · 环境 ${envT.toFixed(1)}°C · 热容 ${cap.toFixed(2)}×`;
          effEl.textContent = nearW ? '高热容' : '空地';
          effEl.className = 'eff-pill eff-high';
          tagEl.textContent = nearW ? '临水高比热容缓冲' : '可自由建造';
          rateEl.textContent = `${envT.toFixed(1)}°C`;
          const beltBtn = document.createElement('button');
          beltBtn.className = 'mini-btn';
          beltBtn.textContent = '➡️ 铺设传送带';
          beltBtn.addEventListener('click', () => {
            selectedTerrain = null;
            updateInspector();
            selectTool('belt');
            sfxRotate();
          });
          controls.appendChild(beltBtn);
        }

        bar.classList.add('show');
      }

      let lastInspFilterSig = '';
      let inUpdateInspector = false;
      function getChamberFilterCandidates(host, portObj) {
        const solidSet = new Set();
        const gasSet = new Set();
        if (host) {
          const addRuleOutputs = (rule) => {
            if (!rule) return;
            const outS = rule.solidOutputs ? rule.solidOutputs : (rule.primaryOutput ? [rule.primaryOutput] : []);
            for (const sk of outS) if (ITEMS[sk]) solidSet.add(sk);
            if (rule.gasOutputs) {
              for (const gk of Object.keys(rule.gasOutputs)) if (FLUIDS[gk]) gasSet.add(gk);
            }
          };
          // 1. Active, pending (blocked by portWarn), or last executed reaction rule
          for (const rid of [host.activeRuleId, host.pendingRuleId, host.lastRuleId]) {
            if (rid && CHEMICAL_REACTIONS[rid]) addRuleOutputs(CHEMICAL_REACTIONS[rid]);
          }
          // 2. Candidate rules matched by reactants currently inside the chamber
          const presentSolids = new Set((host.solids || []).map(s => s.type));
          const presentGases = new Set();
          for (const [gk, amt] of Object.entries(host.gasesIn || {})) if (amt > 0.5) presentGases.add(gk);
          for (const [gk, amt] of Object.entries(host.gasOutBuf || {})) if (amt > 0.5) presentGases.add(gk);
          const hasWater = (host.waterInL || 0) > 0.005;
          for (const rule of EMERGENT_RULES) {
            if (rule.liquidInputs && rule.liquidInputs.water) {
              if (hasWater) addRuleOutputs(rule);
              continue;
            }
            const sKeys = rule.solidInputs ? Object.keys(rule.solidInputs) : [];
            const gKeys = rule.gasInputs ? Object.keys(rule.gasInputs) : [];
            const solidsOk = sKeys.length === 0 || sKeys.every(sk => presentSolids.has(sk));
            if (!solidsOk) continue;
            if (gKeys.length > 0) {
              const gasesOk = gKeys.every(gk => presentGases.has(gk));
              // Non-coal solid feedstocks (ores/intermediates) also preview their reaction outputs as soon as solid enters
              const isNonCoalSolidOnly = sKeys.length > 0 && sKeys.some(sk => sk !== 'coal') && presentGases.size === 0;
              if (gasesOk || isNonCoalSolidOnly) addRuleOutputs(rule);
            } else if (sKeys.length > 0) {
              addRuleOutputs(rule);
            }
          }
          // 3. Currently buffered outputs waiting to leave
          for (const q of (host.outputQueue || [])) {
            if (q && q.type && ITEMS[q.type]) solidSet.add(q.type);
          }
          for (const [gk, amt] of Object.entries(host.gasOutBuf || {})) {
            if (amt > 0.01 && FLUIDS[gk]) gasSet.add(gk);
          }
          if (host.type === 'furnace' && ((host.burnTimer || 0) > 0 || (host.burnEnabled !== false && presentSolids.has('coal')))) {
            gasSet.add('co2');
          }
        }
        // 4. Always retain currently configured filters so player can inspect or clear them
        if (portObj && portObj.solidFilter && portObj.solidFilter !== 'auto' && ITEMS[portObj.solidFilter]) {
          solidSet.add(portObj.solidFilter);
        }
        if (portObj && portObj.gasFilter && portObj.gasFilter !== 'auto' && FLUIDS[portObj.gasFilter]) {
          gasSet.add(portObj.gasFilter);
        }
        return { solids: [...solidSet], gases: [...gasSet] };
      }

      function renderChamberPortFilters(controls, b, host) {
        const cands = getChamberFilterCandidates(host, b);
        lastInspFilterSig = cands.solids.join(',') + '|' + cands.gases.join(',');
        if (b.solidOutDir >= 0 && !isPortClosed(b, b.solidOutDir)) {
          const solidOpts = [
            { id: 'auto', label: cands.solids.length > 0 ? '固出:自动' : '固出:自动(待反应)' },
            ...cands.solids.map(sk => ({ id: sk, label: `仅${ITEMS[sk].name}` }))
          ];
          solidOpts.forEach(sf => {
            const sBtn = document.createElement('button');
            sBtn.className = 'mini-btn' + ((b.solidFilter || 'auto') === sf.id ? ' selected' : '');
            sBtn.textContent = sf.label;
            sBtn.title = sf.id === 'auto'
              ? '自动分配当前反应式产物（多固出口时自动分流不同固体）'
              : `仅从本端口输出 ${ITEMS[sf.id].name}`;
            sBtn.addEventListener('click', () => {
              b.solidFilter = sf.id;
              sfxRotate();
              saveGame();
              updateInspector();
            });
            controls.appendChild(sBtn);
          });
        }
        if (b.gasOutDir >= 0 && !isPortClosed(b, b.gasOutDir) && cands.gases.length > 0) {
          const gasOpts = [
            { id: 'auto', label: '流出:自动' },
            ...cands.gases.map(gk => ({ id: gk, label: `仅${FLUIDS[gk].formula || FLUIDS[gk].name}` }))
          ];
          gasOpts.forEach(gf => {
            const gBtn = document.createElement('button');
            gBtn.className = 'mini-btn' + ((b.gasFilter || 'auto') === gf.id ? ' selected' : '');
            gBtn.textContent = gf.label;
            gBtn.title = gf.id === 'auto'
              ? '自动输出当前反应式气体（多气出口时自动分流不同气体）'
              : `仅从本端口输出 ${FLUIDS[gf.id].name}(${FLUIDS[gf.id].formula || gf.id})`;
            gBtn.addEventListener('click', () => {
              b.gasFilter = gf.id;
              sfxRotate();
              saveGame();
              updateInspector();
            });
            controls.appendChild(gBtn);
          });
        }
      }

      let tankInspTab = 'info'; // 'info' | 'observe' | 'stats'
      let statsActiveMetric = '';
      let statsLastBKey = '';
      let telemetryAccum = 0;
      let telemetrySec = 0;
      const TELEMETRY_MAX = 60;

      function hasObserveView(type) {
        return !!type && type !== 'solar' && type !== 'relay' && type !== 'terminal';
      }
      function hasPortConfig(type) {
        return !!type && (isThermalChamber(type) || type === 'chamber_ext' || isTank(type) || type === 'tank_ext' || type === 'gas_sep' || type === 'electrolyzer' || type === 'storage' || isPipeType(type) || type === 'heat_pipe' || type === 'heat_exchanger');
      }
      let lastNudgedInspKey = '';
      let tankObserveAnimTime = 0;

      function syncInspectorTabUI(hasBuilding, canObs = true, canPorts = false) {
        const tabsEl = document.getElementById('inspTabs');
        const infoPane = document.getElementById('inspInfoPane');
        const portsPane = document.getElementById('inspPortsPane');
        const obsPane = document.getElementById('tankObservePane');
        const statsPane = document.getElementById('inspStatsPane');
        const btnInfo = document.getElementById('inspTabInfo');
        const btnPorts = document.getElementById('inspTabPorts');
        const btnObs = document.getElementById('inspTabObserve');
        const btnStats = document.getElementById('inspTabStats');
        if (!tabsEl || !infoPane || !obsPane) return;
        if (!hasBuilding) {
          tabsEl.classList.remove('show');
          infoPane.classList.remove('hidden');
          if (portsPane) portsPane.classList.remove('show');
          obsPane.classList.remove('show');
          if (statsPane) statsPane.classList.remove('show');
          return;
        }
        tabsEl.classList.add('show');
        if (btnPorts) {
          btnPorts.style.display = canPorts ? '' : 'none';
          if (canPorts) {
            const selB = selectedCell ? grid[selectedCell.y]?.[selectedCell.x] : null;
            const fCnt = selB ? countBuildingPortFilters(selB) : 0;
            btnPorts.textContent = fCnt > 0 ? `🔌 接口 · ${fCnt}滤` : '🔌 接口';
          }
        }
        if (btnObs) btnObs.style.display = canObs ? '' : 'none';
        if (!canPorts && tankInspTab === 'ports') tankInspTab = 'info';
        if (!canObs && tankInspTab === 'observe') tankInspTab = 'info';
        const isPorts = tankInspTab === 'ports';
        const isObs = tankInspTab === 'observe';
        const isStats = tankInspTab === 'stats';
        infoPane.classList.toggle('hidden', isPorts || isObs || isStats);
        if (portsPane) portsPane.classList.toggle('show', isPorts);
        obsPane.classList.toggle('show', isObs);
        if (statsPane) statsPane.classList.toggle('show', isStats);
        if (btnInfo) btnInfo.classList.toggle('active', !isPorts && !isObs && !isStats);
        if (btnPorts) btnPorts.classList.toggle('active', isPorts);
        if (btnObs) btnObs.classList.toggle('active', isObs);
        if (btnStats) btnStats.classList.toggle('active', isStats);
      }

      document.getElementById('inspTabInfo')?.addEventListener('click', () => {
        tankInspTab = 'info';
        sfxRotate();
        const b = selectedCell ? grid[selectedCell.y]?.[selectedCell.x] : null;
        syncInspectorTabUI(!!b, b ? hasObserveView(b.type) : false, b ? hasPortConfig(b.type) : false);
      });
      document.getElementById('inspTabPorts')?.addEventListener('click', () => {
        tankInspTab = 'ports';
        sfxRotate();
        const b = selectedCell ? grid[selectedCell.y]?.[selectedCell.x] : null;
        syncInspectorTabUI(!!b, b ? hasObserveView(b.type) : false, b ? hasPortConfig(b.type) : false);
        if (b && selectedCell) renderPortsTabView(selectedCell.x, selectedCell.y, b, true);
        requestAnimationFrame(() => ensureSelectedVisibleAboveInspector());
      });
      document.getElementById('inspTabObserve')?.addEventListener('click', () => {
        tankInspTab = 'observe';
        sfxRotate();
        const b = selectedCell ? grid[selectedCell.y]?.[selectedCell.x] : null;
        syncInspectorTabUI(!!b, b ? hasObserveView(b.type) : false, b ? hasPortConfig(b.type) : false);
        renderTankObserveView(0);
        requestAnimationFrame(() => ensureSelectedVisibleAboveInspector());
      });
      document.getElementById('inspTabStats')?.addEventListener('click', () => {
        tankInspTab = 'stats';
        sfxRotate();
        const b = selectedCell ? grid[selectedCell.y]?.[selectedCell.x] : null;
        syncInspectorTabUI(!!b, b ? hasObserveView(b.type) : false, b ? hasPortConfig(b.type) : false);
        renderBuildingStatsChart(true);
        requestAnimationFrame(() => ensureSelectedVisibleAboveInspector());
      });

      function resolveStatsTarget(b, x, y) {
        if (!b) return null;
        if (b.type === 'chamber_ext') {
          const ch = getChamberHost(x, y);
          if (ch) return { b: ch.b, x: ch.x, y: ch.y };
        }
        if (b.type === 'tank_ext') {
          const th = getTankHost(x, y);
          if (th) return { b: th.b, x: th.x, y: th.y };
        }
        return { b, x, y };
      }

      function captureBuildingSnapshot(b, x, y) {
        let eff = (b.totalSec > 0.05) ? Math.round(Math.max(0, Math.min(1, (b.activeSec || 0) / b.totalSec)) * 100) : 0;
        let temp = null, press = null, kw = null, flow = null, vol = null, gas = null, rpm = null;
        let work = eff >= 5 ? 1 : 0;

        if (isThermalChamber(b.type)) {
          temp = +(b.chamberTemp ?? AMBIENT_TEMP).toFixed(1);
          press = +(b.chamberPress || 0).toFixed(2);
          gas = Math.round(getFluidTotal(b.gasesIn || {}) + getFluidTotal(b.gasOutBuf || {}));
          vol = +((b.waterInL || 0) + (b.ch3ohInL || 0) + getFluidTotal(b.liqOutBuf || {})).toFixed(2);
          work = (b.activeRuleId || b.boilingNow || b.gasifyingNow || (b.burnTimer || 0) > 0) ? 1 : 0;
        } else if (isTank(b.type)) {
          const fm = ensureFluidsMap(b);
          temp = +(b.temp ?? AMBIENT_TEMP).toFixed(1);
          press = +(b.pressure || 0).toFixed(2);
          vol = +getLiquidTotal(fm).toFixed(1);
          gas = Math.round(getGasTotal(fm));
          work = (vol > 0.05 || gas > 1 || (b.solids || []).length > 0) ? 1 : 0;
        } else if (isFluidContainer(b.type)) {
          const fm = ensureFluidsMap(b);
          temp = +(b.temp ?? AMBIENT_TEMP).toFixed(1);
          press = +(b.pressure || 0).toFixed(2);
          flow = +(b.lastFlowLS || 0).toFixed(1);
          vol = +getFluidTotal(fm).toFixed(1);
          work = flow > 0.05 ? 1 : 0;
        } else if (b.type === 'turbine') {
          kw = Math.round(b.genKW || 0);
          temp = +(b.lastInTemp ?? AMBIENT_TEMP).toFixed(1);
          press = +(b.lastInPress || 0).toFixed(2);
          flow = Math.round(b.lastFlowSLs || 0);
          eff = Math.min(100, Math.round((kw / Math.max(1, TURBINE_MAX_KW)) * 100));
          work = kw > 0 ? 1 : 0;
        } else if (b.type === 'hydro_turbine') {
          kw = Math.round(b.genKW || 0);
          press = +(b.lastInPress || 0).toFixed(2);
          flow = +(b.lastFlowLS || 0).toFixed(1);
          eff = Math.min(100, Math.round((kw / Math.max(1, HYDRO_MAX_KW)) * 100));
          work = kw > 0 ? 1 : 0;
        } else if (b.type === 'cell') {
          kw = Math.round(b.genKW || 0);
          temp = +(b.temp ?? AMBIENT_TEMP).toFixed(1);
          eff = Math.min(100, Math.round((kw / Math.max(1, CELL_MAX_KW)) * 100));
          work = kw > 0 ? 1 : 0;
        } else if (b.type === 'heat_exchanger' || b.type === 'heat_pipe') {
          kw = Math.round(b.lastTransferKW || 0);
          temp = +(b.temp ?? AMBIENT_TEMP).toFixed(1);
          work = kw > 0 ? 1 : 0;
        } else if (b.type === 'caster') {
          temp = +(typeof b.temp === 'number' ? b.temp : (b.inTemp ?? AMBIENT_TEMP)).toFixed(1);
          vol = +getFluidTotal(b.inFluids || {}).toFixed(2);
          work = b.crafting ? 1 : 0;
        } else if (b.type === 'steam_trap') {
          flow = +(b.lastDrainLS || 0).toFixed(2);
          work = b.draining ? 1 : 0;
        } else if (b.type === 'intake') {
          flow = +(b.lastFlowSLs || 0).toFixed(1);
          rpm = Math.round(b.actualRpm || 0);
          work = rpm > 10 ? 1 : 0;
        } else if (b.type === 'vent') {
          flow = Math.round(b.ventRate || 0);
          work = b.venting ? 1 : 0;
        } else if (b.type === 'storage') {
          vol = (b.items || []).length;
          work = vol > 0 ? 1 : 0;
        } else if (isPowerFacility(b.type)) {
          const net = b.netId >= 0 ? powerState.networks[b.netId] : null;
          if (b.type === 'solar') { kw = SOLAR_OUTPUT; eff = 100; work = 1; }
          else if (b.type === 'coal_gen') { kw = b.burning ? COAL_GEN_OUTPUT : 0; eff = b.burning ? 100 : 0; work = b.burning ? 1 : 0; }
          else {
            kw = net ? Math.round(net.supply) : 0;
            vol = net ? Math.round(net.demand) : 0;
            eff = net && net.supply > 0 ? Math.min(200, Math.round((net.demand / net.supply) * 100)) : 0;
            work = kw > 0 ? 1 : 0;
          }
        } else if (isBeltType(b.type) || b.type === 'splitter') {
          temp = b.item ? +(b.item.temp ?? AMBIENT_TEMP).toFixed(1) : AMBIENT_TEMP;
        }

        return { s: telemetrySec, t: temp, p: press, eff, kw, flow, vol, gas, rpm, work };
      }

      function sampleAllBuildingsTelemetry() {
        telemetrySec++;
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (!b || b.type === 'chamber_ext' || b.type === 'tank_ext') continue;
            if (!Array.isArray(b._hist)) b._hist = [];
            b._hist.push(captureBuildingSnapshot(b, x, y));
            if (b._hist.length > TELEMETRY_MAX) b._hist.shift();
          }
        }
        if (selectedCell && tankInspTab === 'stats') {
          renderBuildingStatsChart(false);
        }
      }

      function getBuildingCompositionSlices(b) {
        const slices = [];
        if (isThermalChamber(b.type)) {
          const combined = {};
          for (const [k, v] of Object.entries(b.gasesIn || {})) if (v > 0.1) combined[k] = (combined[k] || 0) + v;
          for (const [k, v] of Object.entries(b.gasOutBuf || {})) if (v > 0.1) combined[k] = (combined[k] || 0) + v;
          for (const [k, v] of Object.entries(combined)) {
            const fd = FLUIDS[k];
            slices.push({ label: fd ? fd.name : k, value: +v.toFixed(1), unit: 'SL', color: fd ? fd.color : '#38bdf8' });
          }
        } else if (isFluidContainer(b.type)) {
          const fm = ensureFluidsMap(b);
          for (const [k, v] of Object.entries(fm)) {
            if (v <= 0.01) continue;
            const fd = FLUIDS[k];
            const u = fd && fd.kind === 'gas' ? 'SL' : 'L';
            slices.push({ label: fd ? fd.name : k, value: +(u === 'SL' ? v.toFixed(0) : v.toFixed(1)), unit: u, color: fd ? fd.color : '#38bdf8' });
          }
        } else if (b.type === 'caster') {
          for (const [k, v] of Object.entries(b.inFluids || {})) {
            if (v <= 0.01) continue;
            const fd = FLUIDS[k];
            slices.push({ label: fd ? fd.name : k, value: +v.toFixed(2), unit: 'L', color: fd ? fd.color : '#f97316' });
          }
        } else if (b.type === 'storage') {
          const counts = {};
          for (const it of (b.items || [])) {
            const k = storageItemKey(it);
            counts[k] = (counts[k] || 0) + 1;
          }
          for (const [k, v] of Object.entries(counts)) {
            const id = ITEMS[k];
            slices.push({ label: id ? id.name : k, value: v, unit: '件', color: id ? id.color : '#94a3b8' });
          }
        }
        slices.sort((a, c) => c.value - a.value);
        return slices;
      }

      // Each metric declares its natural chart type:
      // 'line' = continuous time-series trend | 'bar' = multi-item comparison | 'pie' = composition / share breakdown
      function getStatsMetricsForBuilding(b) {
        if (isThermalChamber(b.type)) {
          return [
            { id: 't',        label: '温度',     unit: '°C',  color: '#fb923c', chart: 'line' },
            { id: 'p',        label: '气压',     unit: 'bar', color: '#38bdf8', chart: 'line' },
            { id: 'gas',      label: '腔内气量', unit: 'SL',  color: '#a78bfa', chart: 'line' },
            { id: 'gas_bar',  label: '气体对比', unit: 'SL',  color: '#38bdf8', chart: 'bar',  source: 'comp' },
            { id: 'gas_pie',  label: '气体占比', unit: 'SL',  color: '#22d3ee', chart: 'pie',  source: 'comp' }
          ];
        }
        if (isTank(b.type)) {
          return [
            { id: 't',        label: '温度',     unit: '°C',  color: '#fb923c', chart: 'line' },
            { id: 'p',        label: '压力',     unit: 'bar', color: '#38bdf8', chart: 'line' },
            { id: 'vol',      label: '液位',     unit: 'L',   color: '#60a5fa', chart: 'line' },
            { id: 'med_bar',  label: '介质对比', unit: '',    color: '#38bdf8', chart: 'bar',  source: 'comp' },
            { id: 'med_pie',  label: '介质占比', unit: '',    color: '#22d3ee', chart: 'pie',  source: 'comp' }
          ];
        }
        if (isFluidContainer(b.type)) {
          return [
            { id: 't',        label: '温度',     unit: '°C',  color: '#fb923c', chart: 'line' },
            { id: 'p',        label: '压力',     unit: 'bar', color: '#38bdf8', chart: 'line' },
            { id: 'flow',     label: '流速',     unit: '/s',  color: '#34d399', chart: 'line' },
            { id: 'med_pie',  label: '介质占比', unit: '',    color: '#22d3ee', chart: 'pie',  source: 'comp' }
          ];
        }
        if (b.type === 'turbine') {
          return [
            { id: 'kw',       label: '发电功率', unit: 'kW',   color: '#facc15', chart: 'line' },
            { id: 't',        label: '进气温度', unit: '°C',   color: '#fb923c', chart: 'line' },
            { id: 'p',        label: '进气压力', unit: 'bar',  color: '#38bdf8', chart: 'line' },
            { id: 'turb_bar', label: '做功对比', unit: 'kW',   color: '#facc15', chart: 'bar',  source: 'turb_split' },
            { id: 'work_pie', label: '运行占比', unit: 's',    color: '#4ade80', chart: 'pie',  source: 'duty' }
          ];
        }
        if (b.type === 'hydro_turbine') {
          return [
            { id: 'kw',       label: '发电功率', unit: 'kW',  color: '#facc15', chart: 'line' },
            { id: 'p',        label: '进水压力', unit: 'bar', color: '#38bdf8', chart: 'line' },
            { id: 'flow',     label: '水流速率', unit: 'L/s', color: '#60a5fa', chart: 'line' },
            { id: 'work_pie', label: '运行占比', unit: 's',   color: '#4ade80', chart: 'pie',  source: 'duty' }
          ];
        }
        if (b.type === 'heat_exchanger' || b.type === 'heat_pipe') {
          return [
            { id: 'kw',       label: b.type === 'heat_pipe' ? '导热功率' : '换热量', unit: 'kW', color: '#f97316', chart: 'line' },
            { id: 't',        label: '温度',     unit: '°C', color: '#fbbf24', chart: 'line' },
            { id: 'work_pie', label: '运行占比', unit: 's',  color: '#4ade80', chart: 'pie',  source: 'duty' }
          ];
        }
        if (b.type === 'caster') {
          return [
            { id: 't',        label: '熔液温度', unit: '°C', color: '#fb923c', chart: 'line' },
            { id: 'vol',      label: '熔液存量', unit: 'L',  color: '#f59e0b', chart: 'line' },
            { id: 'melt_pie', label: '熔液配比', unit: 'L',  color: '#22d3ee', chart: 'pie',  source: 'comp' },
            { id: 'work_pie', label: '运行占比', unit: 's',  color: '#4ade80', chart: 'pie',  source: 'duty' }
          ];
        }
        if (b.type === 'storage') {
          return [
            { id: 'vol',      label: '库存变化', unit: '件', color: '#38bdf8', chart: 'line' },
            { id: 'inv_bar',  label: '物品对比', unit: '件', color: '#a78bfa', chart: 'bar',  source: 'comp' },
            { id: 'inv_pie',  label: '库存占比', unit: '件', color: '#22d3ee', chart: 'pie',  source: 'storage_cap' }
          ];
        }
        if (b.type === 'steam_trap') {
          return [
            { id: 'flow',     label: '疏水速率', unit: 'L/s', color: '#38bdf8', chart: 'line' },
            { id: 'work_pie', label: '运行占比', unit: 's',   color: '#4ade80', chart: 'pie',  source: 'duty' }
          ];
        }
        if (b.type === 'intake') {
          return [
            { id: 'flow',     label: '进风量',   unit: 'SL/s', color: '#38bdf8', chart: 'line' },
            { id: 'rpm',      label: '转速',     unit: 'RPM',  color: '#a78bfa', chart: 'line' },
            { id: 'eff',      label: '运转效率', unit: '%',    color: '#4ade80', chart: 'line' },
            { id: 'work_pie', label: '运行占比', unit: 's',    color: '#4ade80', chart: 'pie', source: 'duty' }
          ];
        }
        if (b.type === 'vent') {
          return [
            { id: 'flow',     label: '排气速率', unit: 'SL/s', color: '#94a3b8', chart: 'line' },
            { id: 'work_pie', label: '运行占比', unit: 's',    color: '#4ade80', chart: 'pie',  source: 'duty' }
          ];
        }
        if (isPowerFacility(b.type)) {
          if (b.type === 'solar' || b.type === 'coal_gen') {
            return [
              { id: 'kw',       label: '发电功率', unit: 'kW', color: '#facc15', chart: 'line' },
              { id: 'net_bar',  label: '电网供需', unit: 'kW', color: '#4ade80', chart: 'bar',  source: 'power_net' },
              { id: 'work_pie', label: '运行占比', unit: 's',  color: '#4ade80', chart: 'pie',  source: 'duty' }
            ];
          }
          return [
            { id: 'net_bar',  label: '供需对比', unit: 'kW', color: '#4ade80', chart: 'bar',  source: 'power_net' },
            { id: 'kw',       label: '供电趋势', unit: 'kW', color: '#4ade80', chart: 'line' },
            { id: 'eff',      label: '负载趋势', unit: '%',  color: '#38bdf8', chart: 'line' }
          ];
        }
        if (isBeltType(b.type) || b.type === 'splitter') {
          return [
            { id: 'eff',      label: '输送效率', unit: '%',  color: '#4ade80', chart: 'line' },
            { id: 't',        label: '物品温度', unit: '°C', color: '#fb923c', chart: 'line' },
            { id: 'work_pie', label: '运行占比', unit: 's',  color: '#4ade80', chart: 'pie',  source: 'duty' }
          ];
        }
        return [
          { id: 'eff',      label: '运转效率', unit: '%', color: '#4ade80', chart: 'line' },
          { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie',  source: 'duty' }
        ];
      }

      function getComparisonBarsForMetric(metric, b) {
        if (metric.source === 'comp') {
          return getBuildingCompositionSlices(b);
        }
        if (metric.source === 'turb_split') {
          const th = Math.max(0, +(b.lastThermalKW || 0).toFixed(1));
          const pr = Math.max(0, +(b.lastPressKW || 0).toFixed(1));
          const cur = Math.round(b.genKW || 0);
          return [
            { label: '温差做功', value: th, unit: 'kW', color: '#fb923c' },
            { label: '压差做功', value: pr, unit: 'kW', color: '#38bdf8' },
            { label: '实际输出', value: cur, unit: 'kW', color: '#facc15' },
            { label: '额定上限', value: TURBINE_MAX_KW, unit: 'kW', color: '#475569' }
          ];
        }
        if (metric.source === 'power_net') {
          const net = b.netId >= 0 ? powerState.networks[b.netId] : null;
          const sup = net ? Math.round(net.supply) : 0;
          const dem = net ? Math.round(net.demand) : 0;
          const spare = Math.max(0, sup - dem);
          const deficit = Math.max(0, dem - sup);
          const arr = [
            { label: '总供电', value: sup, unit: 'kW', color: '#4ade80' },
            { label: '总需求', value: dem, unit: 'kW', color: '#fb923c' }
          ];
          if (deficit > 0) arr.push({ label: '缺口', value: deficit, unit: 'kW', color: '#f87171' });
          else arr.push({ label: '富余', value: spare, unit: 'kW', color: '#38bdf8' });
          return arr;
        }
        return [];
      }

      function getPieSlicesForMetric(metric, b, hist) {
        if (metric.source === 'comp') {
          return { slices: getBuildingCompositionSlices(b), unit: metric.unit, sub: '总计' };
        }
        if (metric.source === 'storage_cap') {
          const slices = getBuildingCompositionSlices(b);
          const used = (b.items || []).length;
          const free = Math.max(0, STORAGE_CAP - used);
          if (free > 0) slices.push({ label: '剩余空位', value: free, unit: '件', color: '#334155' });
          return { slices, unit: '件', sub: `${used}/${STORAGE_CAP}` };
        }
        if (metric.source === 'duty') {
          let workS = 0, idleS = 0;
          for (const h of hist) { if (h.work) workS++; else idleS++; }
          const slices = [];
          if (workS > 0) slices.push({ label: '运行中', value: workS, unit: 's', color: '#4ade80' });
          if (idleS > 0) slices.push({ label: '待机/停机', value: idleS, unit: 's', color: '#475569' });
          const pct = hist.length > 0 ? Math.round((workS / hist.length) * 100) : 0;
          return { slices, unit: 's', centerOverride: `${pct}%`, sub: '运行率' };
        }
        return { slices: [], unit: '', sub: '' };
      }

      function renderBuildingStatsChart(rebuildPills = false) {
        const pane = document.getElementById('inspStatsPane');
        if (!pane || !pane.classList.contains('show') || !selectedCell) return;
        const rawB = grid[selectedCell.y]?.[selectedCell.x];
        const target = resolveStatsTarget(rawB, selectedCell.x, selectedCell.y);
        if (!target || !target.b) return;
        const { b, x, y } = target;

        if (!Array.isArray(b._hist) || b._hist.length === 0) {
          b._hist = [captureBuildingSnapshot(b, x, y)];
        }
        const metrics = getStatsMetricsForBuilding(b);
        const curKey = `${x},${y},${b.type}`;
        if (curKey !== statsLastBKey || !metrics.some(m => m.id === statsActiveMetric)) {
          statsLastBKey = curKey;
          statsActiveMetric = metrics[0].id;
          rebuildPills = true;
        }
        const chartIcon = { line: '📈', bar: '📊', pie: '🥧' };
        const chartName = { line: '折线图', bar: '柱状图', pie: '饼状图' };

        const pillsEl = document.getElementById('statsMetricPills');
        if (pillsEl && (rebuildPills || pillsEl.children.length !== metrics.length)) {
          pillsEl.innerHTML = '';
          for (const m of metrics) {
            const btn = document.createElement('button');
            btn.className = 'stats-pill' + (m.id === statsActiveMetric ? ' active' : '');
            btn.textContent = `${chartIcon[m.chart] || ''} ${m.label}`;
            btn.addEventListener('click', () => {
              statsActiveMetric = m.id;
              sfxRotate();
              renderBuildingStatsChart(true);
            });
            pillsEl.appendChild(btn);
          }
        } else if (pillsEl) {
          Array.from(pillsEl.children).forEach((el, idx) => {
            el.classList.toggle('active', metrics[idx] && metrics[idx].id === statsActiveMetric);
          });
        }

        const metric = metrics.find(m => m.id === statsActiveMetric) || metrics[0];
        const canvas = document.getElementById('inspStatsCanvas');
        const footer = document.getElementById('inspStatsFooter');
        if (!canvas) return;

        const rect = canvas.getBoundingClientRect();
        const W = Math.max(280, Math.round(rect.width || 380));
        const H = Math.max(190, Math.round(rect.height || 214));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
          canvas.width = Math.round(W * dpr);
          canvas.height = Math.round(H * dpr);
        }
        const ctx = canvas.getContext('2d');
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, W, H);

        // Header title + semantic chart type tag
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '700 11px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${metric.label}${metric.unit ? ` (${metric.unit})` : ''}`, 10, 14);

        const hist = b._hist;
        const fmtVal = (v) => {
          if (v === null || v === undefined || Number.isNaN(v)) return '0';
          if (Math.abs(v) >= 100) return String(Math.round(v));
          if (Math.abs(v) >= 10) return (+v.toFixed(1)).toString();
          return (+v.toFixed(2)).toString();
        };

        // 1. Pie Chart (for composition / share metrics)
        if (metric.chart === 'pie') {
          ctx.fillStyle = '#94a3b8';
          ctx.font = '600 10px sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(`${chartIcon.pie} ${chartName.pie}`, W - 10, 14);

          const { slices, unit, sub, centerOverride } = getPieSlicesForMetric(metric, b, hist);
          const total = slices.reduce((s, it) => s + Math.max(0, it.value), 0);
          if (total <= 1e-6 || slices.length === 0) {
            ctx.fillStyle = '#64748b';
            ctx.font = '600 12px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('当前暂无占比数据', W / 2, H / 2);
            if (footer) footer.innerHTML = `<span>暂无数据</span><span>⏱️ 每秒更新 · ${hist.length}s</span>`;
          } else {
            const cx = Math.round(Math.min(W * 0.30, 106));
            const cy = Math.round(H * 0.54);
            const outerR = Math.min(68, Math.round(Math.min(cx - 14, H * 0.38)));
            const innerR = Math.round(outerR * 0.54);

            let ang = -Math.PI / 2;
            for (const sl of slices) {
              const frac = Math.max(0, sl.value) / total;
              const sweep = frac * Math.PI * 2;
              ctx.beginPath();
              ctx.moveTo(cx, cy);
              ctx.arc(cx, cy, outerR, ang, ang + sweep);
              ctx.closePath();
              ctx.fillStyle = sl.color;
              ctx.fill();
              ctx.strokeStyle = 'rgba(9, 15, 28, 0.85)';
              ctx.lineWidth = 1.5;
              ctx.stroke();
              ang += sweep;
            }
            ctx.beginPath();
            ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
            ctx.fillStyle = '#0b1220';
            ctx.fill();
            ctx.fillStyle = '#f8fafc';
            ctx.font = '700 12px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(centerOverride || fmtVal(total), cx, cy - 5);
            ctx.fillStyle = '#94a3b8';
            ctx.font = '600 9.5px sans-serif';
            ctx.fillText(sub || unit || '总计', cx, cy + 9);

            const lx = cx + outerR + 18;
            const maxRows = Math.min(slices.length, 6);
            const rowH = Math.min(24, Math.floor((H - 36) / Math.max(1, maxRows)));
            let ly = Math.max(30, cy - (maxRows * rowH) / 2 + rowH / 2);
            ctx.textAlign = 'left';
            for (let i = 0; i < maxRows; i++) {
              const sl = slices[i];
              const pct = ((sl.value / total) * 100).toFixed(1);
              ctx.fillStyle = sl.color;
              ctx.fillRect(lx, ly - 5, 9, 9);
              ctx.fillStyle = '#e2e8f0';
              ctx.font = '600 11px sans-serif';
              ctx.fillText(`${sl.label}  ${fmtVal(sl.value)}${sl.unit || ''} (${pct}%)`, lx + 14, ly);
              ly += rowH;
            }
            if (footer) {
              footer.innerHTML = `<span>共 <strong>${slices.length}</strong> 项 · 总计 <strong>${fmtVal(total)}${slices[0]?.unit || unit || ''}</strong></span><span>⏱️ 每秒更新 · ${hist.length}s</span>`;
            }
          }
          ctx.restore();
          return;
        }

        // 2. Bar Chart (for multi-item comparison metrics)
        if (metric.chart === 'bar') {
          ctx.fillStyle = '#94a3b8';
          ctx.font = '600 10px sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(`${chartIcon.bar} ${chartName.bar}`, W - 10, 14);

          const bars = getComparisonBarsForMetric(metric, b);
          if (bars.length === 0) {
            ctx.fillStyle = '#64748b';
            ctx.font = '600 12px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('当前暂无对比数据', W / 2, H / 2);
            if (footer) footer.innerHTML = `<span>暂无数据</span><span>⏱️ 每秒更新 · ${hist.length}s</span>`;
          } else {
            const padL = 44, padR = 14, padT = 30, padB = 28;
            const cw = W - padL - padR, ch = H - padT - padB;
            const maxV = Math.max(1e-3, ...bars.map(it => it.value)) * 1.18;
            ctx.lineWidth = 1;
            for (let g = 0; g <= 3; g++) {
              const gy = padT + (ch * g) / 3;
              ctx.strokeStyle = g === 3 ? 'rgba(148, 163, 184, 0.35)' : 'rgba(148, 163, 184, 0.13)';
              ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - padR, gy); ctx.stroke();
              ctx.fillStyle = '#94a3b8'; ctx.font = '600 9.5px sans-serif'; ctx.textAlign = 'right';
              ctx.fillText(fmtVal(maxV * (1 - g / 3)), padL - 5, gy);
            }
            const show = bars.slice(0, 8);
            const stepX = cw / show.length;
            const bw = Math.min(40, Math.max(14, Math.floor(stepX * 0.56)));
            show.forEach((it, idx) => {
              const cx = padL + stepX * (idx + 0.5);
              const bh = Math.max(2, (it.value / maxV) * ch);
              const by = padT + ch - bh;
              const gr = ctx.createLinearGradient(0, by, 0, padT + ch);
              gr.addColorStop(0, it.color);
              gr.addColorStop(1, it.color + '44');
              ctx.fillStyle = gr;
              ctx.fillRect(cx - bw / 2, by, bw, bh);
              ctx.fillStyle = '#f8fafc';
              ctx.font = '700 10px sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText(`${fmtVal(it.value)}${it.unit || ''}`, cx, Math.max(padT + 6, by - 7));
              ctx.fillStyle = '#94a3b8';
              ctx.font = '600 10px sans-serif';
              ctx.fillText(it.label.slice(0, 5), cx, H - 11);
            });
            const peak = show.reduce((best, it) => (it.value > best.value ? it : best), show[0]);
            if (footer) {
              footer.innerHTML = `<span>最高项：<strong>${peak.label} ${fmtVal(peak.value)}${peak.unit || ''}</strong></span><span>⏱️ 每秒更新 · ${hist.length}s</span>`;
            }
          }
          ctx.restore();
          return;
        }

        // 3. Line Chart (for continuous time-series metrics: temperature, pressure, power, flow, level, etc.)
        const vals = hist.map(h => (typeof h[metric.id] === 'number' ? h[metric.id] : 0));
        const curV = vals[vals.length - 1] ?? 0;
        const minV = Math.min(...vals);
        const maxV = Math.max(...vals);
        const avgV = vals.reduce((s, v) => s + v, 0) / Math.max(1, vals.length);

        const padL = 44, padR = 14, padT = 28, padB = 24;
        const cw = W - padL - padR, ch = H - padT - padB;
        let yMin = metric.id === 'eff' ? 0 : Math.min(0, minV);
        let yMax = metric.id === 'eff' ? Math.max(100, maxV) : Math.max(maxV * 1.12, yMin + 1);
        if (metric.id === 't' && minV >= 0) {
          yMin = 0;
          yMax = Math.max(100, Math.ceil((maxV * 1.15) / 50) * 50);
        } else if (metric.id === 'p') {
          yMin = 0;
          yMax = Math.max(2, Math.ceil(maxV * 1.15));
        } else if (metric.id === 'rpm') {
          yMin = 0;
          yMax = Math.max(1200, Math.ceil((maxV * 1.15) / 400) * 400);
        }
        const ySpan = Math.max(1e-4, yMax - yMin);

        ctx.lineWidth = 1;
        for (let g = 0; g <= 4; g++) {
          const gy = padT + (ch * g) / 4;
          ctx.strokeStyle = g === 4 ? 'rgba(148, 163, 184, 0.35)' : 'rgba(148, 163, 184, 0.13)';
          ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - padR, gy); ctx.stroke();
          ctx.fillStyle = '#94a3b8';
          ctx.font = '600 9.5px sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(fmtVal(yMax - (ySpan * g) / 4), padL - 5, gy);
        }

        ctx.fillStyle = metric.color;
        ctx.font = '700 11px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(`当前 ${fmtVal(curV)} ${metric.unit} · ${chartName.line}`, W - padR, 14);

        const n = vals.length;
        const pts = vals.map((v, i) => ({
          px: padL + (n === 1 ? cw : (i / (n - 1)) * cw),
          py: padT + ch - Math.max(0, Math.min(1, (v - yMin) / ySpan)) * ch
        }));
        ctx.beginPath();
        ctx.moveTo(pts[0].px, padT + ch);
        for (const pt of pts) ctx.lineTo(pt.px, pt.py);
        ctx.lineTo(pts[pts.length - 1].px, padT + ch);
        ctx.closePath();
        const areaG = ctx.createLinearGradient(0, padT, 0, padT + ch);
        areaG.addColorStop(0, metric.color + '55');
        areaG.addColorStop(1, metric.color + '05');
        ctx.fillStyle = areaG;
        ctx.fill();

        ctx.beginPath();
        pts.forEach((pt, idx) => idx === 0 ? ctx.moveTo(pt.px, pt.py) : ctx.lineTo(pt.px, pt.py));
        ctx.strokeStyle = metric.color;
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.stroke();

        const last = pts[pts.length - 1];
        ctx.beginPath();
        ctx.arc(last.px, last.py, 4, 0, Math.PI * 2);
        ctx.fillStyle = metric.color;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.fillStyle = '#64748b';
        ctx.font = '600 9.5px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(`-${Math.max(1, n)}s`, padL, H - 9);
        if (n >= 10) {
          ctx.textAlign = 'center';
          ctx.fillText(`-${Math.round(n / 2)}s`, padL + cw / 2, H - 9);
        }
        ctx.textAlign = 'right';
        ctx.fillText('现在', W - padR, H - 9);

        if (footer) {
          footer.innerHTML = `<span>最小 <strong>${fmtVal(minV)}</strong> · 均值 <strong>${fmtVal(avgV)}</strong> · 最大 <strong>${fmtVal(maxV)}</strong> ${metric.unit}</span><span>⏱️ 每秒更新 · ${hist.length}s</span>`;
        }
        ctx.restore();
      }

      function getLayerDisplayColor(lyr) {
        if (lyr.isSolid) return lyr.color || '#94a3b8';
        if (lyr.isMix) {
          const keys = Object.keys(lyr.map || {});
          const first = keys[0];
          return (first && FLUIDS[first] && FLUIDS[first].color) || '#a78bfa';
        }
        return (FLUIDS[lyr.id] && FLUIDS[lyr.id].color) || '#38bdf8';
      }

      function renderTankObserveView(dt = 0) {
        const obsPane = document.getElementById('tankObservePane');
        if (!obsPane || !obsPane.classList.contains('show')) return;
        if (!selectedCell) return;
        let b = grid[selectedCell.y]?.[selectedCell.x];
        if (!b || !hasObserveView(b.type)) return;

        tankObserveAnimTime += dt;
        const canvas = document.getElementById('tankObserveCanvas');
        const footer = document.getElementById('tankObserveFooter');
        if (!canvas) return;

        const rect = canvas.getBoundingClientRect();
        const W = Math.max(300, Math.round(rect.width || 380));
        const H = Math.max(210, Math.round(rect.height || 236));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
          canvas.width = Math.round(W * dpr);
          canvas.height = Math.round(H * dpr);
        }
        const ctx = canvas.getContext('2d');
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, W, H);

        let obsTank = b;
        let obsX = selectedCell.x, obsY = selectedCell.y;
        if (b.type === 'tank_ext') {
          const th = getTankHost(obsX, obsY);
          if (th) { obsTank = th.b; obsX = th.x; obsY = th.y; }
        }
        if (!isTank(obsTank.type)) {
          drawGenericBuildingObserve(ctx, W, H, footer, b, selectedCell.x, selectedCell.y, tankObserveAnimTime);
          ctx.restore();
          return;
        }
        b = obsTank;
        const obsSt = getTankStats(obsX, obsY);
        const obsCapL = obsSt.capL;
        const obsSolidCap = obsSt.solidCap;

        const isHP = b.type === 'hp_tank';
        const fMap = ensureFluidsMap(b);
        const liqL = getLiquidTotal(fMap);
        const gasSL = getGasTotal(fMap);
        const inSolids = b.solids || [];
        const outSolids = b.outputQueue || [];
        const solids = [...inSolids, ...outSolids];
        const sCnt = solids.length;
        const topP = b.gasPress || 0;
        const botP = b.pressure || 0;

        // Geometry matching the reference layout: left scale + center tank + right callouts
        const topY = 24;
        const botY = H - 14;
        const tankH = botY - topY;
        const axisX = 44;
        const tankX = 54;
        const tankW = Math.min(126, Math.max(90, Math.round(W * 0.29)));
        const rightStartX = tankX + tankW + 30;

        // 1. Left graduated ruler ("液位 / L")
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '700 10.5px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('液位 / L', 6, 11);

        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(axisX, topY);
        ctx.lineTo(axisX, botY);
        ctx.stroke();

        ctx.font = '600 9.5px sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (let i = 0; i <= 10; i++) {
          const val = Math.round((obsCapL * i) / 10);
          const frac = i / 10;
          const yPos = botY - frac * tankH;
          const isMajor = i % 2 === 0;
          ctx.strokeStyle = isMajor ? '#94a3b8' : '#475569';
          ctx.lineWidth = isMajor ? 1.5 : 1;
          ctx.beginPath();
          ctx.moveTo(axisX - (isMajor ? 4.5 : 2.5), yPos);
          ctx.lineTo(axisX + (isMajor ? 3 : 1.5), yPos);
          ctx.stroke();
          if (isMajor) {
            ctx.fillStyle = '#94a3b8';
            ctx.fillText(val.toLocaleString('en-US'), axisX - 7, yPos);
          }
        }

        // 2. Build visual bands from density-sorted layers + settled solids at bottom
        const rawLayers = getTankVerticalLayers(b); // index 0 = top (lowest rho), last = bottom (highest rho)
        const liqLike = rawLayers.filter(l => l.pipeKind === 'liquid' || l.label.startsWith('液'));
        const gasLike = rawLayers.filter(l => !(l.pipeKind === 'liquid' || l.label.startsWith('液')) && l.total >= 0.5);

        const solidH = sCnt > 0 ? Math.min(tankH * 0.16, 12 + sCnt * 1.3) : 0;
        const availH = tankH - solidH;

        // Compute liquid column height strictly proportional to TANK_CAP_L (with tiny readable floor if present)
        const totalLiqLikeVol = liqLike.reduce((s, l) => s + (l.pipeKind === 'liquid' ? l.total : l.total * 0.0015), 0);
        const liqColH = liqLike.length > 0
          ? Math.min(availH, Math.max(16, (totalLiqLikeVol / obsCapL) * availH))
          : 0;
        const liqTopY = botY - solidH - liqColH;
        const headH = Math.max(0, liqTopY - topY);

        // Compute visual bands (stored top -> bottom for clean non-crossing leader lines!)
        const bands = [];

        // 2a. Gas headspace bands (top -> bottom, filling headspace proportional to SL share)
        if (gasLike.length > 0 && headH > 4) {
          const gasSum = gasLike.reduce((s, l) => s + l.total, 0);
          let curY = topY;
          for (let i = 0; i < gasLike.length; i++) {
            const g = gasLike[i];
            const share = gasSum > 0 ? g.total / gasSum : 1 / gasLike.length;
            const bh = (i === gasLike.length - 1) ? Math.max(6, liqTopY - curY) : Math.max(8, headH * share);
            const y1 = Math.min(liqTopY, curY + bh);
            bands.push({
              y0: curY,
              y1,
              midY: (curY + y1) / 2,
              isGas: true,
              isMix: g.isMix,
              color: getLayerDisplayColor(g),
              name: g.isMix ? `${g.label} (气)` : `${FLUIDS[g.id]?.name || g.label} (${g.label})`,
              shortName: g.label,
              amountText: `${g.total.toFixed(0)} SL (${(share * 100).toFixed(1)}%)`,
              pressText: `气压：${topP.toFixed(2)} bar · ρ=${(g.density * 1000).toFixed(2)}g/L`,
              density: g.density
            });
            curY = y1;
          }
        }

        // 2b. Liquid & liquefied bands (top -> bottom, cumulative hydrostatic bottom pressure!)
        let cumP = topP;
        if (liqLike.length > 0 && liqColH > 2) {
          let curY = liqTopY;
          for (let i = 0; i < liqLike.length; i++) {
            const l = liqLike[i];
            const effL = l.pipeKind === 'liquid' ? l.total : l.total * 0.0015;
            const shareOfCol = totalLiqLikeVol > 0 ? effL / totalLiqLikeVol : 1 / liqLike.length;
            const bh = (i === liqLike.length - 1) ? Math.max(6, (botY - solidH) - curY) : Math.max(10, liqColH * shareOfCol);
            const y1 = Math.min(botY - solidH, curY + bh);
            const layerHead = (effL / obsCapL) * 2.2 * Math.max(0.5, l.density);
            cumP = Math.min(obsSt.maxBar, cumP + layerHead);
            const pctOfTank = (effL / obsCapL) * 100;
            bands.push({
              y0: curY,
              y1,
              midY: (curY + y1) / 2,
              isGas: false,
              isLiquid: true,
              color: getLayerDisplayColor(l),
              name: l.pipeKind === 'liquid' ? `${FLUIDS[l.id]?.name || l.label} (${FLUIDS[l.id]?.formula || ''})` : l.label,
              shortName: l.label,
              amountText: l.pipeKind === 'liquid'
                ? `${l.total.toFixed(0)} L (${pctOfTank.toFixed(1)}%)`
                : `${l.total.toFixed(0)} SL (液化)`,
              pressText: `压力(底部)：${cumP.toFixed(2)} bar`,
              density: l.density
            });
            curY = y1;
          }
        }

        // 2c. Settled solids layer at bottom
        if (sCnt > 0 && solidH > 0) {
          const sCounts = {};
          for (const s of solids) sCounts[s.type] = (sCounts[s.type] || 0) + 1;
          const topSolidKey = Object.entries(sCounts).sort((a, c) => c[1] - a[1])[0][0];
          const sLabel = Object.entries(sCounts).map(([k, c]) => `${ITEMS[k]?.name || k}×${c}`).join(' ');
          bands.push({
            y0: botY - solidH,
            y1: botY,
            midY: botY - solidH / 2,
            isSolid: true,
            color: (ITEMS[topSolidKey] && ITEMS[topSolidKey].color) || '#94a3b8',
            name: `固体沉积`,
            shortName: '固体',
            amountText: outSolids.length > 0 ? `${sLabel} (含${outSolids.length}产物)` : `${sLabel} (${sCnt}/${TANK_SOLID_CAP})`,
            pressText: `压力(底部)：${botP.toFixed(2)} bar`,
            density: 5.0
          });
        }

        // 3. Draw Tank Vessel Interior + Animated Fluid/Gas/Solid Cutaway
        ctx.save();
        ctx.beginPath();
        ctx.rect(tankX, topY, tankW, tankH);
        ctx.clip();

        // Dark background + subtle 400L horizontal guide lines
        ctx.fillStyle = '#070d19';
        ctx.fillRect(tankX, topY, tankW, tankH);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
        ctx.lineWidth = 1;
        for (let val = 400; val < TANK_CAP_L; val += 400) {
          const gy = botY - (val / TANK_CAP_L) * tankH;
          ctx.beginPath();
          ctx.moveTo(tankX, gy);
          ctx.lineTo(tankX + tankW, gy);
          ctx.stroke();
        }

        const tAnim = tankObserveAnimTime;

        for (let i = 0; i < bands.length; i++) {
          const bd = bands[i];
          if (bd.isGas) {
            // Translucent stratified gas haze
            const grad = ctx.createLinearGradient(0, bd.y0, 0, bd.y1);
            grad.addColorStop(0, bd.color + '55');
            grad.addColorStop(1, bd.color + '30');
            ctx.fillStyle = grad;
            ctx.fillRect(tankX, bd.y0, tankW, bd.y1 - bd.y0);

            // Drifting gas particles (rising faster if venting!)
            const pCount = Math.min(10, Math.max(3, Math.floor((bd.y1 - bd.y0) / 14)));
            ctx.fillStyle = bd.color;
            for (let p = 0; p < pCount; p++) {
              const seed = (i + 1) * 31.7 + p * 17.3;
              const px = tankX + 8 + ((Math.sin(seed + tAnim * 0.9) * 0.5 + 0.5) * (tankW - 16));
              const speed = b.ventingNow ? 26 : 6;
              const span = Math.max(6, bd.y1 - bd.y0 - 4);
              const py = bd.y1 - 2 - (((seed * 13 + tAnim * speed) % span));
              ctx.globalAlpha = 0.55;
              ctx.beginPath();
              ctx.arc(px, py, 1.5, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.globalAlpha = 1;

            // Subtle dashed boundary between gas strata
            if (i > 0) {
              ctx.save();
              ctx.setLineDash(bd.isMix ? [3, 3] : [5, 2]);
              ctx.strokeStyle = 'rgba(226, 232, 240, 0.32)';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(tankX, bd.y0);
              ctx.lineTo(tankX + tankW, bd.y0);
              ctx.stroke();
              ctx.restore();
            }
          } else if (bd.isLiquid) {
            // Animated wavy liquid surface
            ctx.beginPath();
            ctx.moveTo(tankX, bd.y1);
            ctx.lineTo(tankX, bd.y0);
            const waveAmp = b.boilingNow ? 2.6 : 1.3;
            for (let wx = 0; wx <= tankW; wx += 6) {
              const wy = bd.y0 + Math.sin(tAnim * (b.boilingNow ? 5.2 : 2.3) + wx * 0.09 + i * 1.7) * waveAmp;
              ctx.lineTo(tankX + wx, wy);
            }
            ctx.lineTo(tankX + tankW, bd.y1);
            ctx.closePath();

            const lGrad = ctx.createLinearGradient(0, bd.y0, 0, bd.y1);
            lGrad.addColorStop(0, bd.color + 'ee');
            lGrad.addColorStop(1, bd.color + 'aa');
            ctx.fillStyle = lGrad;
            ctx.fill();

            // Crisp bright interface highlight (inspired by reference image)
            ctx.strokeStyle = 'rgba(241, 245, 249, 0.72)';
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            for (let wx = 0; wx <= tankW; wx += 6) {
              const wy = bd.y0 + Math.sin(tAnim * (b.boilingNow ? 5.2 : 2.3) + wx * 0.09 + i * 1.7) * waveAmp;
              if (wx === 0) ctx.moveTo(tankX + wx, wy);
              else ctx.lineTo(tankX + wx, wy);
            }
            ctx.stroke();

            // Boiling / reaction rising bubbles
            if (b.boilingNow || b.gasifyingNow || b.activeRuleId) {
              const bCnt = b.boilingNow ? 7 : 4;
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
              ctx.lineWidth = 1;
              const span = Math.max(8, bd.y1 - bd.y0 - 4);
              for (let k = 0; k < bCnt; k++) {
                const bx = tankX + 10 + ((k * 29 + i * 13) % Math.max(12, tankW - 20));
                const by = bd.y1 - 2 - ((tAnim * 38 + k * 19) % span);
                ctx.beginPath();
                ctx.arc(bx, by, 1.8 + (k % 2) * 0.8, 0, Math.PI * 2);
                ctx.stroke();
              }
            }
          } else if (bd.isSolid) {
            // Settled granular solid bed at tank floor
            ctx.fillStyle = 'rgba(30, 41, 59, 0.85)';
            ctx.fillRect(tankX, bd.y0, tankW, bd.y1 - bd.y0);
            ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(tankX, bd.y0);
            ctx.lineTo(tankX + tankW, bd.y0);
            ctx.stroke();
            const cols = 6;
            const cellW = (tankW - 12) / cols;
            for (let si = 0; si < solids.length; si++) {
              const sDef = ITEMS[solids[si].type];
              ctx.fillStyle = (sDef && sDef.color) || '#cbd5e1';
              const col = si % cols;
              const row = Math.floor(si / cols);
              const sx = tankX + 6 + col * cellW + cellW * 0.5;
              const sy = botY - 5 - row * 6;
              ctx.beginPath();
              ctx.arc(sx, Math.max(bd.y0 + 3, sy), 3.1, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }

        if (bands.length === 0) {
          ctx.fillStyle = '#475569';
          ctx.font = '600 11px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('储罐空置', tankX + tankW / 2, topY + tankH / 2);
        }
        ctx.restore();

        // 4. Vessel outer frame (open top rim + rising wisps when ventOpen is ON!)
        ctx.strokeStyle = isHP ? '#f59e0b' : '#38bdf8';
        ctx.lineWidth = 2;
        if (b.ventOpen) {
          // Draw U-shape + partial open top lid
          const gapW = tankW * 0.44;
          const gapX0 = tankX + (tankW - gapW) / 2;
          const gapX1 = gapX0 + gapW;
          ctx.beginPath();
          ctx.moveTo(gapX0, topY);
          ctx.lineTo(tankX, topY);
          ctx.lineTo(tankX, botY);
          ctx.lineTo(tankX + tankW, botY);
          ctx.lineTo(tankX + tankW, topY);
          ctx.lineTo(gapX1, topY);
          ctx.stroke();

          // Open lid glowing vent wisps
          ctx.strokeStyle = b.ventingNow ? '#38bdf8' : 'rgba(125, 211, 252, 0.55)';
          ctx.lineWidth = 1.4;
          for (let w = 0; w < 3; w++) {
            const wx = gapX0 + gapW * (0.25 + w * 0.25);
            const lift = ((tAnim * (b.ventingNow ? 22 : 8) + w * 7) % 14);
            ctx.globalAlpha = Math.max(0.15, 1 - lift / 14);
            ctx.beginPath();
            ctx.moveTo(wx, topY - lift);
            ctx.lineTo(wx + Math.sin(tAnim * 4 + w) * 2.5, topY - lift - 5);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        } else {
          ctx.strokeRect(tankX, topY, tankW, tankH);
        }

        // 5. Right-side elbow leader lines & layer info cards (up to 4 cleanly spaced rows)
        const shownBands = bands.slice(0, 4);
        const rowCount = shownBands.length;
        const rowSlotH = rowCount > 0 ? Math.min(54, (tankH + 6) / rowCount) : 50;
        const startCallY = topY + Math.max(0, (tankH - rowSlotH * rowCount) / 2);

        for (let i = 0; i < rowCount; i++) {
          const bd = shownBands[i];
          const cardY = startCallY + i * rowSlotH;
          const swatchY = cardY + 12;
          const dotX = tankX + tankW - 11;
          const dotY = Math.max(topY + 5, Math.min(botY - 5, bd.midY));
          const elbowX = tankX + tankW + 10;
          const lineEndX = rightStartX - 5;

          // Leader elbow line with dark outline halo
          ctx.strokeStyle = '#090f1c';
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(dotX, dotY);
          ctx.lineTo(elbowX, dotY);
          ctx.lineTo(lineEndX - 8, swatchY);
          ctx.lineTo(lineEndX, swatchY);
          ctx.stroke();

          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(dotX, dotY);
          ctx.lineTo(elbowX, dotY);
          ctx.lineTo(lineEndX - 8, swatchY);
          ctx.lineTo(lineEndX, swatchY);
          ctx.stroke();

          // Anchor dot inside tank layer (white ring + dark core, matching reference!)
          ctx.fillStyle = '#0f172a';
          ctx.beginPath();
          ctx.arc(dotX, dotY, 3.6, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#f8fafc';
          ctx.lineWidth = 1.5;
          ctx.stroke();

          // Color swatch box
          const swX = rightStartX;
          const swY = swatchY - 7;
          ctx.fillStyle = bd.color;
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(swX, swY, 13, 13, 3.5) : ctx.rect(swX, swY, 13, 13);
          ctx.fill();
          ctx.strokeStyle = '#e2e8f0';
          ctx.lineWidth = 1.1;
          ctx.stroke();

          // Layer title + amount + bottom pressure
          const tx = swX + 18;
          const maxTextW = Math.max(80, W - tx - 4);
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#f1f5f9';
          ctx.font = '700 11px sans-serif';
          ctx.fillText(bd.name, tx, swatchY, maxTextW);

          ctx.fillStyle = '#cbd5e1';
          ctx.font = '600 10px sans-serif';
          ctx.fillText(bd.amountText, tx, swatchY + 13, maxTextW);

          ctx.fillStyle = '#93a4c3';
          ctx.font = '500 9.5px sans-serif';
          ctx.fillText(bd.pressText, tx, swatchY + 25, maxTextW);

          // Divider between callouts
          if (i < rowCount - 1) {
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(swX, cardY + rowSlotH - 3);
            ctx.lineTo(W - 6, cardY + rowSlotH - 3);
            ctx.stroke();
          }
        }

        if (bands.length > 4) {
          ctx.fillStyle = '#93a4c3';
          ctx.font = '600 9.5px sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(`+${bands.length - 4} 层`, W - 6, botY - 2);
        }

        ctx.restore();

        // 6. Bottom summary footer bar (exact match to reference layout!)
        if (footer) {
          const liqPct = ((liqL / obsCapL) * 100).toFixed(1);
          const extra = [];
          if (gasSL > 0.1) extra.push(`气 ${gasSL.toFixed(0)}SL`);
          if (sCnt > 0) extra.push(outSolids.length > 0 ? `固 ${inSolids.length}/${obsSolidCap} +产物${outSolids.length}` : `固 ${sCnt}/${obsSolidCap}`);
          const extraStr = extra.length ? ` · ${extra.join(' · ')}` : '';
          footer.innerHTML = `
            <div><strong>总量：</strong>${Math.round(liqL).toLocaleString('en-US')} L / ${obsCapL.toLocaleString('en-US')} L (${liqPct}%)${extraStr}</div>
            <div class="tank-obs-pills">
              <span style="color:#93a4c3;">压力(表压)</span>
              <span class="tank-obs-pill top-p">顶部：${topP.toFixed(2)} bar</span>
              <span class="tank-obs-pill bot-p">底部：${botP.toFixed(2)} bar</span>
            </div>
          `;
        }
      }

      function drawObserveCallout(ctx, dotX, dotY, rightX, cardY, color, title, line1, line2, W, drawDivider, slotH) {
        const swatchY = cardY + 12;
        const elbowX = dotX + 18;
        const lineEndX = rightX - 5;
        ctx.strokeStyle = '#090f1c';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(dotX, dotY); ctx.lineTo(elbowX, dotY); ctx.lineTo(lineEndX - 8, swatchY); ctx.lineTo(lineEndX, swatchY);
        ctx.stroke();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(dotX, dotY); ctx.lineTo(elbowX, dotY); ctx.lineTo(lineEndX - 8, swatchY); ctx.lineTo(lineEndX, swatchY);
        ctx.stroke();
        ctx.fillStyle = '#0f172a';
        ctx.beginPath(); ctx.arc(dotX, dotY, 3.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 1.4; ctx.stroke();

        ctx.fillStyle = color;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(rightX, swatchY - 7, 12, 12, 3);
        else ctx.rect(rightX, swatchY - 7, 12, 12);
        ctx.fill();
        ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1; ctx.stroke();

        const tx = rightX + 17;
        const maxW = Math.max(76, W - tx - 4);
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f1f5f9'; ctx.font = '700 11px sans-serif';
        ctx.fillText(title, tx, swatchY, maxW);
        ctx.fillStyle = '#cbd5e1'; ctx.font = '600 10px sans-serif';
        ctx.fillText(line1, tx, swatchY + 13, maxW);
        if (line2) {
          ctx.fillStyle = '#93a4c3'; ctx.font = '500 9.5px sans-serif';
          ctx.fillText(line2, tx, swatchY + 24, maxW);
        }
        if (drawDivider) {
          ctx.strokeStyle = 'rgba(148,163,184,0.16)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(rightX, cardY + slotH - 3); ctx.lineTo(W - 6, cardY + slotH - 3); ctx.stroke();
        }
      }

      function drawGenericBuildingObserve(ctx, W, H, footer, b, gx, gy, t) {
        const setFooter = (leftHtml, pill1, pill2, c1 = 'top-p', c2 = 'bot-p') => {
          if (!footer) return;
          footer.innerHTML = `
            <div>${leftHtml}</div>
            <div class="tank-obs-pills">
              ${pill1 ? `<span class="tank-obs-pill ${c1}">${pill1}</span>` : ''}
              ${pill2 ? `<span class="tank-obs-pill ${c2}">${pill2}</span>` : ''}
            </div>`;
        };

        // 1. Thermal Chamber (smelter / furnace / chamber_ext)
        if (isThermalChamber(b.type) || b.type === 'chamber_ext') {
          const hostObj = b.type === 'chamber_ext' ? getChamberHost(gx, gy) : { x: gx, y: gy, b };
          const h = hostObj ? hostObj.b : null;
          if (!h) {
            ctx.fillStyle = '#94a3b8'; ctx.font = '600 12px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('扩展腔体未连接主反应腔/火炉', W / 2, H / 2);
            setFooter('<strong>状态：</strong>独立空置', '0°C', '0.0 bar');
            return;
          }
          const cSt = getChamberStats(hostObj.x, hostObj.y);
          const tempC = h.chamberTemp ?? AMBIENT_TEMP;
          const pressB = h.chamberPress || 0;
          const topY = 22, botY = H - 14, chH = botY - topY;
          const thermX = 36, chX = 52, chW = Math.min(126, Math.max(92, Math.round(W * 0.29)));
          const rightX = chX + chW + 28;

          // Left Thermometer scale (auto-scales to 2000°C for high-temp smelting)
          const tScaleMax = tempC > 1200 ? 2000 : 1200;
          const tTicks = tScaleMax > 1200 ? [0, 500, 1000, 1500, 2000] : [0, 400, 800, 1200];
          ctx.fillStyle = '#cbd5e1'; ctx.font = '700 10px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.fillText('温度/°C', 4, 11);
          ctx.fillStyle = '#0f172a'; ctx.fillRect(thermX - 3, topY, 6, chH);
          const tFrac = Math.max(0, Math.min(1, tempC / tScaleMax));
          const tFillH = chH * tFrac;
          const tGrad = ctx.createLinearGradient(0, botY, 0, topY);
          tGrad.addColorStop(0, '#38bdf8'); tGrad.addColorStop(0.45, '#f59e0b'); tGrad.addColorStop(1, '#ef4444');
          ctx.fillStyle = tGrad;
          ctx.fillRect(thermX - 2.5, botY - tFillH, 5, tFillH);
          ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1.2; ctx.strokeRect(thermX - 3, topY, 6, chH);
          ctx.font = '600 9px sans-serif'; ctx.textAlign = 'right'; ctx.fillStyle = '#94a3b8';
          for (const tv of tTicks) {
            const ty = botY - (tv / tScaleMax) * chH;
            ctx.fillText(String(tv), thermX - 6, ty);
          }

          // Center reaction chamber vessel
          const gMap = {};
          for (const [k, v] of Object.entries(h.gasesIn || {})) if (v > 0.5) gMap[k] = (gMap[k] || 0) + v;
          for (const [k, v] of Object.entries(h.gasOutBuf || {})) if (v > 0.5) gMap[k] = (gMap[k] || 0) + v;
          const gEntries = Object.entries(gMap).sort((a, c) => c[1] - a[1]);
          const gTot = gEntries.reduce((s, [, v]) => s + v, 0);
          const waterL = h.waterInL || 0;
          const ch3ohL = h.ch3ohInL || 0;
          const liqEntries = Object.entries(h.liqOutBuf || {}).filter(([, v]) => v > 0.01).sort((a, c) => c[1] - a[1]);
          const liqOutTot = liqEntries.reduce((s, [, v]) => s + v, 0);
          const allSol = [...(h.solids || []), ...(h.outputQueue || [])];
          const isHeating = h.type === 'furnace' ? (h.burnTimer || 0) > 0 : (h.targetTempC > 0 && h.powered);

          ctx.save();
          ctx.beginPath(); ctx.rect(chX, topY, chW, chH); ctx.clip();
          ctx.fillStyle = '#090e1a'; ctx.fillRect(chX, topY, chW, chH);
          // Thermal glow from bottom heater / hearth
          if (tempC > 100) {
            const glowA = Math.min(0.42, (tempC - 100) / 1400);
            const gGlow = ctx.createLinearGradient(0, botY, 0, topY);
            gGlow.addColorStop(0, `rgba(249,115,22,${glowA})`);
            gGlow.addColorStop(1, 'rgba(249,115,22,0)');
            ctx.fillStyle = gGlow; ctx.fillRect(chX, topY, chW, chH);
          }
          // Gas zone & liquid layers
          const heatH = 14;
          const solH = allSol.length > 0 ? Math.min(34, 14 + allSol.length * 1.6) : 0;
          const maxLiqRef = 20 + cSt.extCount * 10;
          const liqH = liqOutTot > 0.01 ? Math.max(16, Math.min(chH * 0.38, (liqOutTot / maxLiqRef) * chH * 0.38)) : 0;
          const liqY0 = botY - heatH - solH - liqH;
          const maxW = 2.5 + cSt.extCount * 1.5;
          const feedLiqL = waterL + ch3ohL;
          const watH = feedLiqL > 0.01 ? Math.max(14, Math.min(chH * 0.32, (feedLiqL / maxW) * chH * 0.32)) : 0;
          const watY0 = liqY0 - watH;
          if (gTot > 0.5) {
            const topGas = FLUIDS[gEntries[0][0]] || FLUIDS.steam;
            const gGrad = ctx.createLinearGradient(0, topY, 0, watY0);
            gGrad.addColorStop(0, topGas.color + '55'); gGrad.addColorStop(1, topGas.color + '20');
            ctx.fillStyle = gGrad; ctx.fillRect(chX, topY, chW, Math.max(10, watY0 - topY));
            ctx.fillStyle = topGas.color;
            for (let p = 0; p < 8; p++) {
              const px = chX + 8 + ((Math.sin(p * 19.3 + t * 1.4) * 0.5 + 0.5) * (chW - 16));
              const py = watY0 - 4 - ((t * 24 + p * 23) % Math.max(12, watY0 - topY - 6));
              ctx.globalAlpha = 0.6; ctx.beginPath(); ctx.arc(px, py, 1.6, 0, Math.PI * 2); ctx.fill();
            }
            ctx.globalAlpha = 1;
          }
          // Molten / liquid output pool (liqOutBuf: molten metals, H2SO4, etc.)
          if (liqH > 0 && liqEntries.length > 0) {
            const topLiqKey = liqEntries[0][0];
            const topLiqDef = FLUIDS[topLiqKey] || { color: '#fb923c' };
            const isMolten = topLiqKey.startsWith('molten_');
            ctx.beginPath();
            ctx.moveTo(chX, liqY0 + liqH); ctx.lineTo(chX, liqY0);
            for (let lx = 0; lx <= chW; lx += 6) {
              ctx.lineTo(chX + lx, liqY0 + Math.sin(t * (isMolten ? 2.2 : 3.0) + lx * 0.12) * 1.4);
            }
            ctx.lineTo(chX + chW, liqY0 + liqH); ctx.closePath();
            const lGrad = ctx.createLinearGradient(0, liqY0, 0, liqY0 + liqH);
            lGrad.addColorStop(0, topLiqDef.color + 'ee');
            lGrad.addColorStop(1, topLiqDef.color + 'aa');
            ctx.fillStyle = lGrad; ctx.fill();
            if (isMolten) {
              ctx.strokeStyle = 'rgba(254,240,138,0.72)'; ctx.lineWidth = 1.5;
              ctx.beginPath();
              for (let lx = 0; lx <= chW; lx += 6) {
                const ly = liqY0 + Math.sin(t * 2.2 + lx * 0.12) * 1.4;
                if (lx === 0) ctx.moveTo(chX + lx, ly); else ctx.lineTo(chX + lx, ly);
              }
              ctx.stroke();
            }
          }
          // Water / methanol feed layer with boiling bubbles
          if (watH > 0) {
            ctx.beginPath();
            ctx.moveTo(chX, watY0 + watH); ctx.lineTo(chX, watY0);
            for (let wx = 0; wx <= chW; wx += 6) {
              ctx.lineTo(chX + wx, watY0 + Math.sin(t * (h.boilingNow ? 6 : 2.5) + wx * 0.1) * (h.boilingNow ? 2.4 : 1.2));
            }
            ctx.lineTo(chX + chW, watY0 + watH); ctx.closePath();
            ctx.fillStyle = 'rgba(56,189,248,0.82)'; ctx.fill();
            if (h.boilingNow) {
              ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1;
              for (let k = 0; k < 6; k++) {
                const bx = chX + 10 + ((k * 23) % (chW - 20));
                const by = watY0 + watH - 2 - ((t * 36 + k * 11) % Math.max(8, watH - 3));
                ctx.beginPath(); ctx.arc(bx, by, 1.8, 0, Math.PI * 2); ctx.stroke();
              }
            }
          }
          // Solid bed
          if (solH > 0) {
            ctx.fillStyle = 'rgba(30,41,59,0.85)';
            ctx.fillRect(chX, botY - heatH - solH, chW, solH);
            const cols = 6, cw = (chW - 10) / cols;
            for (let i = 0; i < Math.min(18, allSol.length); i++) {
              const sDef = ITEMS[allSol[i].type];
              ctx.fillStyle = (sDef && sDef.color) || '#cbd5e1';
              ctx.beginPath();
              ctx.arc(chX + 5 + (i % cols + 0.5) * cw, botY - heatH - 5 - Math.floor(i / cols) * 6, 2.8, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          // Bottom heater coils / hearth flames
          ctx.fillStyle = '#111827'; ctx.fillRect(chX, botY - heatH, chW, heatH);
          if (isHeating) {
            for (let f = 0; f < 5; f++) {
              const fx = chX + 12 + f * ((chW - 24) / 4);
              const fh = 5 + Math.sin(t * 9 + f * 1.7) * 3;
              ctx.fillStyle = h.type === 'furnace' ? '#fb923c' : '#f43f5e';
              ctx.beginPath(); ctx.moveTo(fx - 4, botY - 2); ctx.lineTo(fx, botY - 2 - fh); ctx.lineTo(fx + 4, botY - 2); ctx.fill();
            }
          } else {
            ctx.strokeStyle = '#334155'; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(chX + 8, botY - 7); ctx.lineTo(chX + chW - 8, botY - 7); ctx.stroke();
          }
          // Reaction progress overlay bar at top inside chamber
          if (h.activeRuleId) {
            ctx.fillStyle = 'rgba(251,146,60,0.9)';
            ctx.fillRect(chX, topY, chW * Math.min(1, h.progress || 0), 3.5);
          }
          ctx.restore();
          ctx.strokeStyle = h.type === 'furnace' ? '#f97316' : '#fb923c';
          ctx.lineWidth = 2; ctx.strokeRect(chX, topY, chW, chH);

          // Right callouts
          const cards = [];
          if (gEntries.length > 0) {
            const gStr = gEntries.slice(0, 3).map(([k, v]) => `${FLUIDS[k].formula}:${v.toFixed(0)}`).join(' ');
            cards.push({ y: topY + Math.max(14, (watY0 - topY) * 0.45), color: FLUIDS[gEntries[0][0]].color, title: '腔内气体', l1: `${gTot.toFixed(0)} SL`, l2: gStr });
          }
          if (waterL > 0.01) {
            cards.push({ y: watY0 + watH / 2, color: '#38bdf8', title: '液态水 (H₂O)', l1: `${waterL.toFixed(2)} / ${maxW.toFixed(1)} L`, l2: h.boilingNow ? '连续沸腾产汽中' : '加热升温中' });
          }
          if (ch3ohL > 0.01) {
            cards.push({ y: watY0 + watH / 2, color: FLUIDS.ch3oh?.color || '#c084fc', title: '甲醇进液', l1: `${ch3ohL.toFixed(2)} L`, l2: '待反应进料' });
          }
          if (liqEntries.length > 0) {
            const pDef = FLUIDS[liqEntries[0][0]] || { name: liqEntries[0][0], color: '#fb923c' };
            const isMolten = liqEntries[0][0].startsWith('molten_');
            const lStr = liqEntries.slice(0, 2).map(([k, v]) => `${FLUIDS[k]?.name || k} ${v.toFixed(1)}L`).join(' ');
            cards.push({ y: liqY0 + liqH / 2, color: pDef.color, title: isMolten ? '熔融金属液' : '液态产物', l1: `${liqOutTot.toFixed(1)} L`, l2: lStr });
          }
          if (allSol.length > 0) {
            const sm = {}; for (const s of allSol) sm[s.type] = (sm[s.type] || 0) + 1;
            const sTxt = Object.entries(sm).map(([k, c]) => `${ITEMS[k]?.name || k}×${c}`).join(' ');
            cards.push({ y: botY - heatH - solH / 2, color: (ITEMS[allSol[0].type]?.color) || '#cbd5e1', title: `固体 (${(h.solids || []).length}/${cSt.solidCap})`, l1: sTxt, l2: (h.outputQueue || []).length ? `待出产物 ${(h.outputQueue || []).length} 块` : '参与反应/燃料' });
          }
          const rxn = h.activeRuleId ? CHEMICAL_REACTIONS[h.activeRuleId] : (h.gasifyingNow ? CHEMICAL_REACTIONS.water_gas_reaction : (h.boilingNow ? CHEMICAL_REACTIONS.water_vaporization : null));
          cards.push({ y: botY - 8, color: isHeating ? '#fb923c' : '#64748b', title: rxn ? rxn.name : '热源状态', l1: rxn ? `${Math.round((h.progress || 0) * 100)}% 反应中` : (isHeating ? '持续供热中' : '保温待机'), l2: `腔体 ${cSt.extCount + 1} 格 · 速率×${cSt.speedMult.toFixed(2)}` });

          const shown = cards.slice(0, 4);
          const slotH = Math.min(52, (chH + 6) / shown.length);
          const sY = topY + Math.max(0, (chH - slotH * shown.length) / 2);
          shown.forEach((c, idx) => drawObserveCallout(ctx, chX + chW - 10, c.y, rightX, sY + idx * slotH, c.color, c.title, c.l1, c.l2, W, idx < shown.length - 1, slotH));
          setFooter(`<strong>主腔：</strong>${Math.round(tempC)}°C · ${cSt.extCount + 1}格腔体`, `气压 ${pressB.toFixed(1)}/${cSt.maxBar}bar`, h.activeRuleId ? '反应中' : h.boilingNow ? '沸腾产汽' : (isHeating ? '供热中' : '待机'));
          return;
        }

        // 2. Pipe / HP Pipe / Valve
        if (b.type === 'pipe' || b.type === 'insulated_pipe' || b.type === 'hp_pipe' || b.type === 'valve') {
          const fMap = ensureFluidsMap(b);
          const tot = syncLegacyFluidFields(b);
          const kind = getFluidMapKind(fMap);
          const isHP = b.type === 'hp_pipe';
          const cap = kind === 'gas' ? getGasCapSL(b.type) : getFluidCap(b.type);
          const fill = Math.min(1, tot / Math.max(1, cap));
          const pX = 20, pY = 66, pW = W - 40, pH = 74;
          const pColor = (b.fluidType && FLUIDS[b.fluidType]) ? FLUIDS[b.fluidType].color : '#334155';

          ctx.fillStyle = '#070d19'; ctx.fillRect(pX, pY, pW, pH);
          if (tot > 0.01) {
            ctx.save(); ctx.beginPath(); ctx.rect(pX, pY, pW, pH); ctx.clip();
            const fh = kind === 'gas' ? pH : Math.max(8, pH * fill);
            ctx.fillStyle = pColor + (kind === 'gas' ? '55' : 'cc');
            ctx.fillRect(pX, pY + pH - fh, pW, fh);
            // Animated flow streaks
            const flowSpeed = Math.min(120, 20 + (b.lastFlowLS || 0) * 1.5);
            ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 2;
            for (let i = 0; i < 6; i++) {
              const sx = pX + ((t * flowSpeed + i * (pW / 6)) % pW);
              const sy = pY + pH - fh * (0.25 + (i % 3) * 0.25);
              ctx.beginPath(); ctx.moveTo(sx - 12, sy); ctx.lineTo(sx + 10, sy); ctx.stroke();
            }
            ctx.restore();
          } else {
            ctx.fillStyle = '#475569'; ctx.font = '600 12px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('管内空置', W / 2, pY + pH / 2);
          }
          // Valve shutter gate in center
          if (b.type === 'valve') {
            const openFrac = b.open ? (b.flowRate ?? 1.0) : 0;
            const gateH = pH * (1 - openFrac);
            ctx.fillStyle = b.open ? '#34d399' : '#ef4444';
            ctx.fillRect(W / 2 - 5, pY, 10, gateH);
            ctx.fillStyle = '#e2e8f0'; ctx.font = '700 10.5px sans-serif'; ctx.textAlign = 'center';
            ctx.fillText(b.open ? `阀开度 ${Math.round(openFrac * 100)}%` : '阀门关闭', W / 2, pY - 14);
          }
          ctx.strokeStyle = isHP ? '#f59e0b' : '#38bdf8'; ctx.lineWidth = 2.5;
          ctx.strokeRect(pX, pY, pW, pH);

          // Composition legend below pipe
          const entries = Object.entries(fMap).filter(([, v]) => v > 0.05).sort((a, c) => c[1] - a[1]);
          ctx.font = '600 11px sans-serif'; ctx.textAlign = 'left'; ctx.fillStyle = '#cbd5e1';
          if (entries.length > 0) {
            const compStr = entries.map(([k, v]) => `${FLUIDS[k].name}(${FLUIDS[k].formula}) ${kind === 'gas' ? v.toFixed(0) + 'SL' : v.toFixed(1) + 'L'} (${Math.round((v / tot) * 100)}%)`).join('  ·  ');
            ctx.fillText(`管内介质：${compStr}`, pX, pY + pH + 26, pW);
            ctx.fillStyle = '#93a4c3';
            ctx.fillText(`流速：${(b.lastFlowLS || 0).toFixed(1)} ${kind === 'gas' ? 'SL/s' : 'L/s'}   ·   温度：${(b.temp ?? AMBIENT_TEMP).toFixed(1)}°C`, pX, pY + pH + 46, pW);
          } else {
            ctx.fillStyle = '#93a4c3';
            ctx.fillText(`容积：${getFluidCap(b.type)}L · 耐压上限 ${getMaxBarForType(b.type)} bar`, pX, pY + pH + 28, pW);
          }
          setFooter(`<strong>${isHP ? '高压管' : b.type === 'insulated_pipe' ? '🧱 隔热管(散热1/18)' : b.type === 'valve' ? '管道阀' : '低压管'}：</strong>${(fill * 100).toFixed(1)}% 满`, `压力 ${(b.pressure || 0).toFixed(2)} bar`, `${(b.temp ?? AMBIENT_TEMP).toFixed(1)}°C`);
          return;
        }

        // 3. Storage Box (缓存箱)
        if (b.type === 'storage') {
          const items = b.items || [];
          const counts = {};
          for (const it of items) { const k = storageItemKey(it); counts[k] = (counts[k] || 0) + 1; }
          const entries = Object.entries(counts).sort((a, c) => c[1] - a[1]);
          const topY = 24, botY = H - 14, boxH = botY - topY, axisX = 40, boxX = 50, boxW = Math.min(126, Math.max(92, Math.round(W * 0.29)));
          const rightX = boxX + boxW + 28;
          ctx.fillStyle = '#cbd5e1'; ctx.font = '700 10px sans-serif'; ctx.textAlign = 'left'; ctx.fillText('存量/个', 4, 12);
          ctx.strokeStyle = '#475569'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(axisX, topY); ctx.lineTo(axisX, botY); ctx.stroke();
          ctx.font = '600 9.5px sans-serif'; ctx.textAlign = 'right'; ctx.fillStyle = '#94a3b8';
          for (const v of [0, 8, 16, 24, STORAGE_CAP]) {
            const yy = botY - (v / STORAGE_CAP) * boxH;
            ctx.fillText(String(v), axisX - 6, yy);
          }
          ctx.fillStyle = '#070d19'; ctx.fillRect(boxX, topY, boxW, boxH);
          let curY = botY;
          const bands = [];
          for (const [k, cnt] of entries) {
            const bh = Math.max(10, (cnt / STORAGE_CAP) * boxH);
            const y0 = Math.max(topY, curY - bh);
            const col = (ITEMS[k] && ITEMS[k].color) || '#94a3b8';
            ctx.fillStyle = col + 'cc'; ctx.fillRect(boxX + 1, y0, boxW - 2, curY - y0);
            ctx.strokeStyle = 'rgba(241,245,249,0.5)'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(boxX, y0); ctx.lineTo(boxX + boxW, y0); ctx.stroke();
            bands.unshift({ y: (y0 + curY) / 2, color: col, title: ITEMS[k]?.name || k, l1: `${cnt} 个 (${((cnt / STORAGE_CAP) * 100).toFixed(1)}%)`, l2: `价值 $${(ITEMS[k]?.value || 0) * cnt}` });
            curY = y0;
          }
          if (entries.length === 0) {
            ctx.fillStyle = '#475569'; ctx.font = '600 11px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('缓存箱为空', boxX + boxW / 2, topY + boxH / 2);
          }
          ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2; ctx.strokeRect(boxX, topY, boxW, boxH);
          const shown = bands.slice(0, 4);
          const slotH = shown.length ? Math.min(52, (boxH + 6) / shown.length) : 50;
          const sY = topY + Math.max(0, (boxH - slotH * shown.length) / 2);
          shown.forEach((c, idx) => drawObserveCallout(ctx, boxX + boxW - 10, c.y, rightX, sY + idx * slotH, c.color, c.title, c.l1, c.l2, W, idx < shown.length - 1, slotH));
          setFooter(`<strong>总存量：</strong>${items.length} / ${STORAGE_CAP} 个 (${Math.round((items.length / STORAGE_CAP) * 100)}%)`, b.outPaused ? '暂停输出' : '正常出料', `${entries.length} 种物品`);
          return;
        }

        // 4b. Casting Machine (铸造机: molten crucible -> pouring stream -> gear mold cooling!)
        if (b.type === 'caster') {
          const mold = CAST_MOLDS.find(m => m.id === (b.mold || 'gear')) || CAST_MOLDS[0];
          const fMap = b.inFluids || {};
          const totL = getFluidTotal(fMap);
          const entries = Object.entries(fMap).filter(([, v]) => v > 0.01).sort((a, c) => c[1] - a[1]);
          const cruX = 24, cruY = 34, cruW = 86, cruH = 112;
          // Left molten crucible
          ctx.fillStyle = '#070d19'; ctx.fillRect(cruX, cruY, cruW, cruH);
          if (totL > 0.01) {
            const fh = Math.max(10, Math.min(cruH - 4, (totL / 6.0) * (cruH - 4)));
            const liqCol = (entries[0] && FLUIDS[entries[0][0]]?.color) || '#fb7185';
            ctx.fillStyle = liqCol + 'dd';
            ctx.fillRect(cruX + 2, cruY + cruH - fh, cruW - 4, fh - 2);
            // Shimmering molten surface
            ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 1.5;
            ctx.beginPath();
            for (let wx = 2; wx <= cruW - 2; wx += 6) {
              const wy = cruY + cruH - fh + Math.sin(t * 4 + wx * 0.14) * 1.4;
              if (wx === 2) ctx.moveTo(cruX + wx, wy); else ctx.lineTo(cruX + wx, wy);
            }
            ctx.stroke();
          }
          ctx.strokeStyle = '#f97316'; ctx.lineWidth = 2; ctx.strokeRect(cruX, cruY, cruW, cruH);
          ctx.fillStyle = '#cbd5e1'; ctx.font = '700 10px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(`坩埚 ${totL.toFixed(1)}/6.0L`, cruX + cruW / 2, cruY - 10);

          // Center molten pouring stream into mold cavity
          const mX = W * 0.56, mY = 92;
          const pourCol = (b.activeMat && b.activeMat.color) || (entries[0] && FLUIDS[entries[0][0]]?.color) || '#fb923c';
          if (b.crafting) {
            ctx.strokeStyle = pourCol; ctx.lineWidth = 5; ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(cruX + cruW, cruY + 26);
            ctx.quadraticCurveTo((cruX + cruW + mX) / 2, cruY + 18, mX, mY - 22);
            ctx.stroke();
            // Falling molten droplets
            ctx.fillStyle = '#fef08a';
            const dropY = mY - 26 + ((t * 52) % 30);
            ctx.beginPath(); ctx.arc(mX, dropY, 2.5, 0, Math.PI * 2); ctx.fill();
          }
          // Gear mold cavity + fill progress
          ctx.save(); ctx.translate(mX, mY);
          ctx.beginPath(); ctx.arc(0, 0, 34, 0, Math.PI * 2);
          ctx.fillStyle = '#0f172a'; ctx.fill();
          ctx.strokeStyle = b.crafting ? '#fb923c' : '#475569'; ctx.lineWidth = 2.5; ctx.stroke();
          // Progress ring
          ctx.beginPath(); ctx.arc(0, 0, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, b.progress || 0));
          ctx.strokeStyle = pourCol; ctx.lineWidth = 4.5; ctx.stroke();
          // Gear silhouette inside mold
          ctx.fillStyle = b.crafting || b.outputMat ? pourCol : '#334155';
          for (let g = 0; g < 8; g++) {
            const a = (g / 8) * Math.PI * 2 + (b.crafting ? t * 0.6 : 0);
            ctx.save(); ctx.rotate(a); ctx.fillRect(-3.5, -20, 7, 8); ctx.restore();
          }
          ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.arc(0, 0, 5.5, 0, Math.PI * 2); ctx.fill();
          ctx.restore();

          // Right info text
          const curMat = b.activeMat || b.outputMat;
          ctx.textAlign = 'left'; ctx.fillStyle = '#f1f5f9'; ctx.font = '700 11px sans-serif';
          const infoX = mX + 46, maxIW = Math.max(70, W - infoX - 6);
          ctx.fillText(curMat ? curMat.fullName : mold.name, infoX, 66, maxIW);
          ctx.fillStyle = '#cbd5e1'; ctx.font = '600 10px sans-serif';
          ctx.fillText(curMat ? `${curMat.formula} · $${curMat.value}` : `需 ${mold.needL}L 液体`, infoX, 84, maxIW);
          const bodyT = Math.round(typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP);
          const castT = Math.round(typeof b.castTemp === 'number' ? b.castTemp : bodyT);
          const meltLim = curMat && typeof curMat.meltC === 'number' ? curMat.meltC : null;
          ctx.fillStyle = '#93a4c3'; ctx.font = '500 9.5px sans-serif';
          ctx.fillText(
            b.crafting && meltLim !== null
              ? `模腔 ${castT}°C / 凝固≤${meltLim}°C`
              : `机体 ${bodyT}°C · 靠散热凝固`,
            infoX, 102, maxIW
          );

          // Composition bar at bottom
          ctx.textAlign = 'left'; ctx.fillStyle = '#93a4c3'; ctx.font = '600 10.5px sans-serif';
          const compTxt = entries.length
            ? `坩埚 ${Math.round(b.inTemp ?? bodyT)}°C：` + entries.map(([k, v]) => `${FLUIDS[k]?.name || k} ${Math.round((v / totL) * 100)}%`).join(' + ')
            : '任意液体降至凝固点以下即可脱模（可接导热管辅助降温）';
          ctx.fillText(compTxt, 20, H - 18, W - 40);
          setFooter(
            `<strong>机体：</strong>${bodyT}°C · ${mold.name}`,
            b.crafting && meltLim !== null ? `模腔 ${castT}°C→≤${meltLim}°C` : (curMat ? curMat.fullName : `存液 ${totL.toFixed(1)}L`),
            b.crafting ? (castT > (meltLim ?? 9999) ? '等待冷却' : `${Math.round((b.progress || 0) * 100)}%`) : (b.powered ? '待浇注' : '未供电')
          );
          return;
        }

        // 4. Assembler (组装机)
        if (b.type === 'assembler') {
          const rec = ASSEMBLER_RECIPES[b.recipe] || ASSEMBLER_RECIPES.circuit;
          const inKeys = Object.entries(rec.inputs);
          const cx = W * 0.52, cy = H * 0.48;
          // Left input boxes
          inKeys.forEach(([k, need], idx) => {
            const have = b.buffer[k] || 0;
            const bx = 18, by = 36 + idx * 68, bw = 96, bh = 52;
            ctx.fillStyle = '#0f172a'; ctx.fillRect(bx, by, bw, bh);
            ctx.fillStyle = (ITEMS[k]?.color || '#38bdf8') + '44';
            ctx.fillRect(bx, by + bh - bh * Math.min(1, have / need), bw, bh * Math.min(1, have / need));
            ctx.strokeStyle = have >= need ? '#34d399' : '#475569'; ctx.lineWidth = 1.6; ctx.strokeRect(bx, by, bw, bh);
            ctx.fillStyle = '#f1f5f9'; ctx.font = '700 11px sans-serif'; ctx.textAlign = 'center';
            ctx.fillText(ITEMS[k]?.name || k, bx + bw / 2, by + 18);
            ctx.fillStyle = '#cbd5e1'; ctx.font = '600 11px sans-serif';
            ctx.fillText(`${have} / ${need}`, bx + bw / 2, by + 37);
            // Flow arrow to center
            ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1.8;
            ctx.beginPath(); ctx.moveTo(bx + bw, by + bh / 2); ctx.lineTo(cx - 34, cy); ctx.stroke();
          });
          // Center rotating gear + progress ring
          ctx.save(); ctx.translate(cx, cy);
          ctx.beginPath(); ctx.arc(0, 0, 30, 0, Math.PI * 2); ctx.fillStyle = '#0f172a'; ctx.fill();
          ctx.strokeStyle = '#334155'; ctx.lineWidth = 5; ctx.stroke();
          ctx.beginPath(); ctx.arc(0, 0, 30, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, b.progress || 0));
          ctx.strokeStyle = b.crafting ? '#38bdf8' : '#64748b'; ctx.lineWidth = 5; ctx.stroke();
          ctx.rotate(b.crafting ? t * 2.6 : 0);
          ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 2.5;
          for (let g = 0; g < 6; g++) {
            const a = (g / 6) * Math.PI * 2;
            ctx.beginPath(); ctx.moveTo(Math.cos(a) * 8, Math.sin(a) * 8); ctx.lineTo(Math.cos(a) * 18, Math.sin(a) * 18); ctx.stroke();
          }
          ctx.restore();
          ctx.fillStyle = '#e2e8f0'; ctx.font = '700 10px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(b.crafting ? `${Math.round((b.progress || 0) * 100)}%` : '待料', cx, cy + 44);
          // Right output box
          const ox = W - 106, oy = cy - 28, ow = 88, oh = 56;
          ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1.8;
          ctx.beginPath(); ctx.moveTo(cx + 32, cy); ctx.lineTo(ox, cy); ctx.stroke();
          ctx.fillStyle = '#0f172a'; ctx.fillRect(ox, oy, ow, oh);
          ctx.strokeStyle = b.outputItem ? '#fbbf24' : '#38bdf8'; ctx.lineWidth = 1.8; ctx.strokeRect(ox, oy, ow, oh);
          ctx.fillStyle = (ITEMS[rec.output]?.color) || '#38bdf8';
          ctx.beginPath(); ctx.arc(ox + ow / 2, oy + 20, 7, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#f1f5f9'; ctx.font = '700 11px sans-serif';
          ctx.fillText(rec.name, ox + ow / 2, oy + 42);
          setFooter(`<strong>配方：</strong>${rec.name}`, b.crafting ? '加工中' : b.outputItem ? '待输出' : '等待原料', b.powered ? '已供电' : '未供电');
          return;
        }

        // 5. Electrolyzer (电解槽)
        if (b.type === 'electrolyzer') {
          const wL = b.waterInL || 0;
          const cx = W / 2, topY = 26, botY = H - 18, tw = 160, tx = cx - tw / 2, th = botY - topY;
          ctx.fillStyle = '#070d19'; ctx.fillRect(tx, topY, tw, th);
          const wh = Math.max(12, Math.min(th * 0.72, (wL / 2.0) * th * 0.72));
          ctx.fillStyle = 'rgba(56,189,248,0.55)'; ctx.fillRect(tx, botY - wh, tw, wh);
          // Two electrodes
          ctx.fillStyle = '#64748b'; ctx.fillRect(tx + 34, topY + 18, 12, th - 32);
          ctx.fillRect(tx + tw - 46, topY + 18, 12, th - 32);
          ctx.fillStyle = '#f8fafc'; ctx.font = '700 10px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText('- 2H₂', tx + 40, topY + 12); ctx.fillText('+ O₂', tx + tw - 40, topY + 12);
          if (b.working) {
            for (let i = 0; i < 6; i++) {
              const by = botY - 10 - ((t * 42 + i * 24) % Math.max(20, th - 26));
              ctx.fillStyle = '#a78bfa'; ctx.beginPath(); ctx.arc(tx + 40 + Math.sin(t * 5 + i) * 6, by, 2.2, 0, Math.PI * 2); ctx.fill();
              ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.arc(tx + tw - 40 + Math.cos(t * 5 + i) * 6, by, 2.2, 0, Math.PI * 2); ctx.fill();
            }
          }
          ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2; ctx.strokeRect(tx, topY, tw, th);
          setFooter(`<strong>电解池存水：</strong>${(wL * 1000).toFixed(0)} mL`, '2H₂O → 2H₂ + O₂', b.working ? '电解产气中' : '待机');
          return;
        }

        // 5b. Electrochemical Cell (通用电化学槽 / 电池壳)
        if (b.type === 'cell') {
          const cx = W / 2, topY = 24, botY = H - 18, tw = 196, tx = cx - tw / 2, th = botY - topY;
          ctx.fillStyle = '#070d19'; ctx.fillRect(tx, topY, tw, th);
          const elTot = getFluidTotal(b.electrolyte || {});
          const elKey = getPrimaryFluidKey(b.electrolyte || {}) || 'h2so4';
          const elCol = elKey === 'h2so4' ? 'rgba(163, 230, 53, 0.45)' : 'rgba(56, 189, 248, 0.45)';
          if (elTot > 0.02) {
            const lh = Math.max(12, Math.min(th * 0.72, (elTot / 20) * th * 0.72));
            ctx.fillStyle = elCol;
            ctx.fillRect(tx + 2, botY - lh, tw - 4, lh);
          }
          const anCnt = (b.anode || []).length;
          const caCnt = (b.cathode || []).length;
          const anType = anCnt > 0 ? b.anode[0].type : null;
          const caType = caCnt > 0 ? b.cathode[0].type : null;
          ctx.fillStyle = anType === 'lead_ingot' ? '#818cf8' : anType === 'pbso4' ? '#e2e8f0' : anType === 'iron_ingot' ? '#94a3b8' : anType === 'coal' ? '#334155' : '#1e293b';
          ctx.fillRect(tx + 26, topY + 20, 16, th - 34);
          ctx.strokeStyle = anCnt > 0 ? '#38bdf8' : '#475569'; ctx.lineWidth = 1.5;
          ctx.strokeRect(tx + 26, topY + 20, 16, th - 34);

          ctx.fillStyle = caType === 'pbo2' ? '#7c2d12' : caType === 'pbso4' ? '#e2e8f0' : caType === 'copper_ingot' ? '#d97706' : caType === 'coal' ? '#334155' : '#1e293b';
          ctx.fillRect(tx + tw - 42, topY + 20, 16, th - 34);
          ctx.strokeStyle = caCnt > 0 ? '#fbbf24' : '#475569'; ctx.lineWidth = 1.5;
          ctx.strokeRect(tx + tw - 42, topY + 20, 16, th - 34);

          ctx.fillStyle = '#e2e8f0'; ctx.font = '700 10px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(`负极(-) ${anType ? ITEMS[anType].name + '×' + anCnt : '空'}`, tx + 44, topY + 13);
          ctx.fillText(`正极(+) ${caType ? ITEMS[caType].name + '×' + caCnt : '空'}`, tx + tw - 44, topY + 13);

          const isDischarging = (b.genKW || 0) > 0;
          const isCharging = (b.chargeKW || 0) > 0;
          if (isDischarging || isCharging) {
            ctx.strokeStyle = isCharging ? '#38bdf8' : '#fde047'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(tx + 34, topY + 20); ctx.lineTo(tx + 34, topY + 5); ctx.lineTo(tx + tw - 34, topY + 5); ctx.lineTo(tx + tw - 34, topY + 20); ctx.stroke();
            for (let i = 0; i < 4; i++) {
              const span = tw - 68;
              const offset = ((t * 55 + i * 32) % span);
              const ex = isCharging ? (tx + tw - 34 - offset) : (tx + 34 + offset);
              ctx.fillStyle = isCharging ? '#38bdf8' : '#fde047';
              ctx.beginPath(); ctx.arc(ex, topY + 5, 2.5, 0, Math.PI * 2); ctx.fill();
            }
            for (let i = 0; i < 6; i++) {
              const span = tw - 104;
              const offset = ((t * 28 + i * 18) % span);
              const bx = isCharging ? (tx + tw - 52 - offset) : (tx + 52 + offset);
              const by = botY - 12 - (i % 3) * 14;
              ctx.fillStyle = isCharging ? '#38bdf8' : (b.activeSystemId === 'h2_o2_fuel_cell' ? '#38bdf8' : (b.activeSystemId === 'dmfc_methanol' ? '#2dd4bf' : '#a3e635'));
              ctx.beginPath(); ctx.arc(bx, by, 2.2, 0, Math.PI * 2); ctx.fill();
            }
          }
          ctx.strokeStyle = isCharging ? '#38bdf8' : isDischarging ? '#a3e635' : '#475569'; ctx.lineWidth = 2;
          ctx.strokeRect(tx, topY, tw, th);
          const sys = b.activeSystemId ? ELECTROCHEM_SYSTEMS[b.activeSystemId] : null;
          const elStr = elTot > 0.02 ? `${FLUIDS[elKey]?.name || elKey} ${elTot.toFixed(1)}L` : '无电解液';
          const gasH2 = Math.round(b.gasIn?.h2 || 0), gasO2 = Math.round(b.gasIn?.o2 || 0);
          const gasStr = (gasH2 > 0 || gasO2 > 0) ? ` · H₂:${gasH2} O₂:${gasO2}SL` : '';
          const socLbl = sys && sys.id === 'lead_acid_battery' ? ` · SOC ${b.socPct || 0}%` : '';
          const statLbl = isCharging ? `充电 -${formatPower(b.chargeKW)} · ${Math.round(b.temp ?? AMBIENT_TEMP)}°C` : isDischarging ? `放电 +${formatPower(b.genKW)} · ${Math.round(b.temp ?? AMBIENT_TEMP)}°C` : '待机';
          setFooter(`<strong>电解质：</strong>${elStr}${gasStr}`, sys ? `${sys.name} (${sys.voltageV}V)${socLbl}` : '待装填电极/电解质', statLbl);
          return;
        }

        // 6. All other I/O machines (turbines, compressor, regulator, gas_sep, miner, pump, intake, belt, splitter, merger, bridge, heat_exchanger, steam_trap, vent, coal_gen)
        const cx = W / 2, cy = H / 2 - 4;
        const active = !!(b.working || (b.genKW || 0) > 0 || b.venting || b.draining || b.burning || b.item || (b.nsPulse > 0 || b.ewPulse > 0));
        // Inlet & outlet schematic tracks
        ctx.strokeStyle = '#334155'; ctx.lineWidth = 14; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(24, cy); ctx.lineTo(W - 24, cy); ctx.stroke();
        if (b.type === 'bridge') {
          ctx.beginPath(); ctx.moveTo(cx, 24); ctx.lineTo(cx, H - 24); ctx.stroke();
        }
        // Moving flow particles along horizontal channel
        const flowCol = (b.type === 'hydro_turbine' || b.type === 'pump' || b.type === 'steam_trap') ? '#38bdf8'
          : (b.type === 'compressor' || b.type === 'regulator' || b.type === 'heat_exchanger' || b.type === 'heat_pipe') ? '#f59e0b'
          : (b.type === 'gas_sep' || b.type === 'turbine') ? '#a78bfa' : '#60a5fa';
        if (active) {
          ctx.fillStyle = flowCol;
          for (let i = 0; i < 6; i++) {
            const px = 28 + ((t * 70 + i * ((W - 56) / 6)) % (W - 56));
            ctx.beginPath(); ctx.arc(px, cy, 3.2, 0, Math.PI * 2); ctx.fill();
          }
        }
        // Central animated core (rotor / fan / gear / bridge cross)
        ctx.save(); ctx.translate(cx, cy);
        ctx.beginPath(); ctx.arc(0, 0, 38, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a'; ctx.fill();
        ctx.strokeStyle = active ? flowCol : '#475569'; ctx.lineWidth = 2.4; ctx.stroke();
        const spin = (b.type === 'turbine' || b.type === 'hydro_turbine')
          ? t * (0.6 + (b.rotorSpeed || 0) * 9)
          : (active ? t * 3.5 : 0);
        ctx.rotate(spin);
        ctx.strokeStyle = active ? '#e2e8f0' : '#64748b'; ctx.lineWidth = 3;
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * Math.PI * 2;
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * 24, Math.sin(a) * 24); ctx.stroke();
        }
        ctx.restore();

        // Top & bottom live readouts
        ctx.fillStyle = '#e2e8f0'; ctx.font = '700 12px sans-serif'; ctx.textAlign = 'center';
        let topTxt = '实时输入 / 输出运转观察', botTxt = '';
        if (b.type === 'turbine' || b.type === 'hydro_turbine') {
          topTxt = `${b.type === 'turbine' ? '气轮转子' : '水轮转子'}转速 ${Math.round((b.rotorSpeed || 0) * 100)}%`;
          botTxt = `当前发电：+${formatPower(Math.round(b.genKW || 0))} · 入口 ${Math.round(b.lastInTemp || AMBIENT_TEMP)}°C / ${(b.lastInPress || 0).toFixed(1)}bar`;
        } else if (b.type === 'bridge') {
          const ns = getBridgeAxisInfo(gx, gy, 0), ew = getBridgeAxisInfo(gx, gy, 1);
          topTxt = `南北通道(↕)：${ns.label}`;
          botTxt = `东西通道(↔)：${ew.label}`;
        } else if (b.type === 'gas_sep') {
          const gsOmO = getGasSepOutMask(b);
          const fltO = [];
          for (let d = 0; d < 4; d++) {
            if (isPortClosed(b, d) || (gsOmO & (1 << d)) === 0) continue;
            for (const gk of getPortFilterList(b, d)) if (FLUIDS[gk]?.kind === 'gas' && !fltO.includes(gk)) fltO.push(gk);
          }
          topTxt = fltO.length > 0 ? `气体过滤：${fltO.map(k => FLUIDS[k].formula).join(' / ')}` : '气体分流（请在接口页配置过滤）';
          botTxt = '仅允许气体出入 · 白名单口出纯气，空过滤口出余气';
        } else if (b.type === 'heat_pipe') {
          topTxt = `导热管核心温度：${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 导热 ${Math.round(b.lastTransferKW || 0)}kW`;
          botTxt = '高温→低温高效导热（随距离有热损）· 不传输固体/流体';
        } else if (b.type === 'heat_exchanger') {
          const hxVolO = getFluidTotal(b.fluids || {});
          const hxWbO = getEnvWindSpeed(gx, gy);
          topTxt = `换热核心：${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 空气 ${Math.round(getEnvTemp(gx, gy))}°C` + (hxWbO > 0.1 ? ` · 风速 ${hxWbO.toFixed(1)}×` : '');
          const hxKindO = getFluidMapKind(b.fluids || {});
          const hxUnitO = hxKindO === 'gas' ? 'SL' : 'L';
          botTxt = hxVolO > 0.01 ? `管程流体：${FLUIDS[b.fluidType]?.name || ''} ${hxKindO === 'gas' ? hxVolO.toFixed(0) : hxVolO.toFixed(1)}${hxUnitO} · 与外界空气高速换热中` : '支持导热与低压气/液通流 · 内部流体与外界高速换热';
        } else if (b.type === 'packer') {
          const isUnpack = b.mode === 'unpack';
          if (isUnpack) {
            topTxt = `模式：解包 · 待输出队列 ${(b.outQueue || []).length} 件`;
            botTxt = `从三面接收货包，向 ${DIR_ARROWS[b.dir]} 方向逐件拆出`;
          } else if (b.packPolicy === 'timer') {
            const iv = b.packIntervalSec ?? PACKER_DEFAULT_INTERVAL;
            topTxt = `模式：定时发包 (${iv}s) · 当前缓存 ${(b.buf || []).length}/${PACKER_MAX_ITEMS} 件`;
            botTxt = (b.buf || []).length > 0 ? `距离发包还剩 ${Math.max(0, iv - (b.packTimer || 0)).toFixed(1)}s · 满16件堵塞等待到时` : '缓存为空 · 等待来料后开始计时';
          } else {
            const tc = b.packTargetCount ?? PACKER_DEFAULT_COUNT;
            topTxt = `模式：定量发包 (${tc}件/包) · 当前缓存 ${(b.buf || []).length}/${tc} 件`;
            botTxt = `凑齐 ${tc} 件后打包向 ${DIR_ARROWS[b.dir]} 输出`;
          }
        } else if (b.type === 'bottler') {
          const isEmpty = b.mode === 'empty';
          const fMap = ensureFluidsMap(b);
          const fTot = getFluidTotal(fMap);
          const fKind = fTot > 0.005 ? getFluidMapKind(fMap) : null;
          const amtStr = fKind === 'gas' ? `${Math.round(fTot)}SL` : `${fTot.toFixed(1)}L`;
          topTxt = isEmpty
            ? `模式：卸罐 (罐→管道) · 内部缓存 ${fTot > 0.005 ? amtStr : '空'}`
            : `模式：灌装 (管道→罐) · 内部缓存 ${fTot > 0.005 ? amtStr : '空'} (每罐 10L液 / 100SL气)`;
          botTxt = isEmpty ? `三面接入流体罐，向 ${DIR_ARROWS[b.dir]} 管道排液/排气` : `三面吸入管道流体，向 ${DIR_ARROWS[b.dir]} 传送带输出流体罐`;
        } else if (isBeltType(b.type) || b.type === 'splitter' || b.type === 'merger') {
          const held = b.type === 'merger'
            ? ['L', 'C', 'R'].map(s => b.inSlots[s] ? evalSolidEntity(b.inSlots[s]).fullName : null).filter(Boolean).join(' / ')
            : (b.item ? `${evalSolidEntity(b.item).fullName} (${Math.round(b.item.temp ?? AMBIENT_TEMP)}°C)` : '空载');
          topTxt = `当前承载货物：${held || '空载'}`;
          botTxt = b.type === 'insulated_belt' ? `输送方向：${DIR_ARROWS[b.dir]} · 隔热隧道（隔绝外界热交换）` : `输送方向：${DIR_ARROWS[b.dir]}`;
        } else if (b.type === 'miner') {
          const ore = getOre(gx, gy);
          topTxt = ore ? `正在开采：${ITEMS[ore].name}` : '未置于矿脉上';
          botTxt = b.outputItem ? `待输出：${ITEMS[b.outputItem]?.name}` : `开采进度 ${Math.round((b.progress || 0) * 100)}%`;
        } else if (b.type === 'pump' || b.type === 'intake') {
          if (b.type === 'pump') {
            topTxt = '叶轮抽水：水 (H₂O)';
            botTxt = b.powered ? '供电正常 · 持续加压输出' : '未供电 · 待机';
          } else {
            const tRpmO = Math.round(typeof b.targetRpm === 'number' ? b.targetRpm : (b.speedMult || 1) * INTAKE_BASE_RPM);
            const aRpmO = Math.round(b.actualRpm || 0);
            topTxt = `实际转速 ${aRpmO} / ${tRpmO} RPM · 进风 ${(b.lastFlowSLs || 0).toFixed(0)} SL/s`;
            botTxt = b.blowingEnv ? '环境鼓风扩散中（风速决定周围散热效率）' : (b.powered ? '向出口管路供氧 (O₂)' : '未供电 · 待机');
          }
        } else {
          topTxt = `运行状态：${b.stateTag || (active ? '运转中' : '待机')}`;
          botTxt = b.type === 'steam_trap' ? `排水速率 ${(b.lastDrainLS || 0).toFixed(1)} L/s` : b.type === 'vent' ? `排气速率 ${(b.ventRate || 0).toFixed(1)} SL/s` : '';
        }
        ctx.fillText(topTxt, cx, 24, W - 20);
        if (botTxt) {
          ctx.fillStyle = '#93a4c3'; ctx.font = '600 10.5px sans-serif';
          ctx.fillText(botTxt, cx, H - 18, W - 20);
        }
        setFooter(`<strong>模式：</strong>${b.stateTag || (active ? '运转中' : '待机')}`, active ? '运行正常' : '空闲', b.genKW ? `+${formatPower(Math.round(b.genKW))}` : '');
      }

