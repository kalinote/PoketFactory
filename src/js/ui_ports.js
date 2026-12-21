      function updateTerrainInspectorStatusOnly() {
        if (!selectedTerrain) return;
        const { x, y } = selectedTerrain;
        if (!inBounds(x, y)) return;
        const ore = getOre(x, y);
        const obs = getObstacle(x, y);
        const statusEl = document.getElementById('inspStatus');
        const rateEl = document.getElementById('inspRate');
        const envT = getEnvTemp(x, y);
        const cap = getTileThermalCap(x, y);
        if (ore) {
          const def = ITEMS[ore];
          statusEl.textContent = `${formatMass(def.massG)} · ρ${def.density}g/cm³ · 环境 ${envT.toFixed(1)}°C · 热容 ${cap.toFixed(2)}×`;
          rateEl.textContent = `${envT.toFixed(1)}°C`;
        } else if (obs === 'water') {
          statusEl.textContent = `天然水源 · 环境 ${envT.toFixed(1)}°C · 比热容 4.18 J/(g·K) · 热容 ${cap.toFixed(1)}×`;
          rateEl.textContent = `${envT.toFixed(1)}°C`;
        } else if (obs === 'rock') {
          statusEl.textContent = `坚硬岩层 · 环境 ${envT.toFixed(1)}°C · 热容 ${cap.toFixed(1)}× · 不可建造`;
          rateEl.textContent = `${envT.toFixed(1)}°C`;
        } else {
          statusEl.textContent = `地貌：${currentBiome.name} · 环境 ${envT.toFixed(1)}°C · 热容 ${cap.toFixed(2)}×`;
          rateEl.textContent = `${envT.toFixed(1)}°C`;
        }
      }

      function updateInspectorStatusOnly() {
        if (!selectedCell) return;
        const { x, y } = selectedCell;
        const b = grid[y][x];
        if (!b) return;
        const el = document.getElementById('inspStatus');
        const effEl = document.getElementById('inspEff');
        const tagEl = document.getElementById('inspStateTag');
        const rateEl = document.getElementById('inspRate');
        const mLbl = document.getElementById('inspMetricLabel');
        if (mLbl) mLbl.textContent = isFluidContainer(b.type) ? '压力' : '效率';

        if (isPowerFacility(b.type)) {
          const net = b.netId >= 0 ? powerState.networks[b.netId] : null;
          const linkCount = powerState.links.filter(l => (l.x1 === x && l.y1 === y) || (l.x2 === x && l.y2 === y)).length;
          if (b.type === 'solar') {
            el.textContent = `持续发电 +${formatPower(SOLAR_OUTPUT)}`;
            effEl.textContent = '100%';
            effEl.className = 'eff-pill eff-high';
            tagEl.textContent = `已连接 ${linkCount} 设施`;
            rateEl.textContent = net ? `电网 ${formatPower(net.supply)}/${formatPower(net.demand)}` : `+${formatPower(SOLAR_OUTPUT)}`;
          } else if (b.type === 'coal_gen') {
            el.textContent = b.burning ? `燃烧发电中 (煤 ${b.fuelQueue.length}/3)` : `等待煤炭 (${b.fuelQueue.length}/3)`;
            effEl.textContent = b.burning ? '100%' : '0%';
            effEl.className = 'eff-pill ' + (b.burning ? 'eff-high' : 'eff-low');
            tagEl.textContent = `已连接 ${linkCount} 设施`;
            rateEl.textContent = b.burning ? `+${formatPower(COAL_GEN_OUTPUT)}` : '0kW';
          } else if (b.type === 'relay') {
            el.textContent = `链接半径 ${RELAY_RANGE} 格 · 连接 ${linkCount} 设施`;
            const pct = net && net.demand > 0 ? Math.round(net.ratio * 100) : (net && net.supply > 0 ? 100 : 0);
            effEl.textContent = pct + '%';
            effEl.className = 'eff-pill ' + (pct >= 75 ? 'eff-high' : pct > 0 ? 'eff-mid' : 'eff-low');
            tagEl.textContent = '无线中继';
            rateEl.textContent = net ? `电网 ${formatPower(net.supply)}/${formatPower(net.demand)}` : '未联网';
          } else if (b.type === 'regulator') {
            const kw = Math.round(b.genKW || 0);
            el.textContent = kw > 0 ? `高压→低压膨胀发电 +${formatPower(kw)}` : '后接高压管 · 前接低压管';
            effEl.textContent = Math.round((kw / REGULATOR_MAX_KW) * 100) + '%';
            effEl.className = 'eff-pill ' + (kw > 0 ? 'eff-high' : 'eff-low');
            tagEl.textContent = b.stateTag || '待机';
            rateEl.textContent = `+${formatPower(kw)} / 最高 ${formatPower(REGULATOR_MAX_KW)}`;
          } else if (b.type === 'turbine') {
            const kw = Math.round(b.genKW || 0);
            el.textContent = kw > 0
              ? `进气 ${Math.round(b.lastInTemp || AMBIENT_TEMP)}°C · 气压/热能发电 +${formatPower(kw)}`
              : '后接高压/高温气管 · 前接低压管或排气口';
            effEl.textContent = Math.round((kw / TURBINE_MAX_KW) * 100) + '%';
            effEl.className = 'eff-pill ' + (kw >= 40 ? 'eff-high' : kw > 0 ? 'eff-mid' : 'eff-low');
            tagEl.textContent = b.stateTag || '待机';
            rateEl.textContent = `+${formatPower(kw)} / 最高 ${formatPower(TURBINE_MAX_KW)}`;
          } else if (b.type === 'hydro_turbine') {
            const kw = Math.round(b.genKW || 0);
            el.textContent = kw > 0
              ? `进水 ${(b.lastInPress || 0).toFixed(1)}bar · 水压动能发电 +${formatPower(kw)}`
              : '后接高压水管 · 前接低压水管或水域排水';
            effEl.textContent = Math.round((kw / HYDRO_MAX_KW) * 100) + '%';
            effEl.className = 'eff-pill ' + (kw >= 25 ? 'eff-high' : kw > 0 ? 'eff-mid' : 'eff-low');
            tagEl.textContent = b.stateTag || '待机';
            rateEl.textContent = `+${formatPower(kw)} / 最高 ${formatPower(HYDRO_MAX_KW)}`;
          } else if (b.type === 'cell') {
            const kw = Math.round(b.genKW || 0);
            const ch = Math.round(b.chargeKW || 0);
            const sys = b.activeSystemId ? ELECTROCHEM_SYSTEMS[b.activeSystemId] : null;
            const socStr = sys && sys.id === 'lead_acid_battery' ? ` · 电量 ${b.socPct || 0}%` : '';
            const pwrStr = ch > 0 ? `充电 -${formatPower(ch)}` : `发电 +${formatPower(kw)}`;
            el.textContent = sys
              ? `${sys.name} (${sys.voltageV}V)${socStr} · 槽温 ${Math.round(b.temp ?? AMBIENT_TEMP)}°C · ${pwrStr}`
              : `槽温 ${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 装入电极(铅/PbO₂/铁/铜/煤)+电解液(硫酸/水)或通入H₂/O₂`;
            effEl.textContent = sys && sys.id === 'lead_acid_battery' ? `${b.socPct || 0}%` : Math.round((kw / CELL_MAX_KW) * 100) + '%';
            effEl.className = 'eff-pill ' + ((kw >= 80 || ch >= 40 || (b.socPct || 0) >= 60) ? 'eff-high' : (kw > 0 || ch > 0 || (b.socPct || 0) > 15) ? 'eff-mid' : 'eff-low');
            tagEl.textContent = b.stateTag || '等待装填';
            rateEl.textContent = ch > 0 ? `充电 -${formatPower(ch)} / 120kW` : `+${formatPower(kw)} / 最高 ${formatPower(CELL_MAX_KW)}`;
          } else if (b.type === 'terminal') {
            el.textContent = `供电半径 ${TERMINAL_SUPPLY_RADIUS} 格 · 连接 ${linkCount} 设施`;
            const pct = net && net.demand > 0 ? Math.round(net.ratio * 100) : (net && net.supply > 0 ? 100 : 0);
            effEl.textContent = pct + '%';
            effEl.className = 'eff-pill ' + (pct >= 75 ? 'eff-high' : pct > 0 ? 'eff-mid' : 'eff-low');
            tagEl.textContent = '无线供电';
            rateEl.textContent = net ? `电网 ${formatPower(net.supply)}/${formatPower(net.demand)}` : '未联网';
          }
          const invBoxP = document.getElementById('storageInvBox');
          if (invBoxP) invBoxP.classList.remove('show');
          renderReactionBox(b);
          return;
        }

        const demand = getBuildingPowerDemand(b);
        const pwrText = demand > 0
          ? (!b.powered ? '⚡未接电' : b.powerRatio < 1 ? `⚡缺电${Math.round(b.powerRatio * 100)}%` : `⚡${formatPower(demand)}`)
          : '';

        if (isTank(b.type)) {
          const tSt = getTankStats(x, y);
          const capL = tSt.capL;
          const solidCap = tSt.solidCap;
          const maxBar = tSt.maxBar;
          const fMap = ensureFluidsMap(b);
          syncLegacyFluidFields(b);
          const liqL = getLiquidTotal(fMap);
          const gasSL = getGasTotal(fMap);
          const inSol = b.solids || [];
          const outSol = b.outputQueue || [];
          const allSol = [...inSol, ...outSol];
          const sCnt = allSol.length;
          const parts = [];
          if (liqL > 0.01) {
            const lNames = Object.entries(fMap)
              .filter(([k, v]) => v > 0.01 && FLUIDS[k] && FLUIDS[k].kind === 'liquid')
              .map(([k, v]) => `${FLUIDS[k].name} ${v.toFixed(1)}L`);
            parts.push(lNames.join('+'));
          }
          if (gasSL > 0.05) {
            const gNames = Object.entries(fMap)
              .filter(([k, v]) => v > 0.05 && FLUIDS[k] && FLUIDS[k].kind === 'gas')
              .sort((a, c) => c[1] - a[1])
              .map(([k, v]) => `${FLUIDS[k].formula} ${Math.round((v / gasSL) * 100)}%`);
            parts.push(`${gNames.join('+')} ${gasSL.toFixed(0)}SL`);
          }
          if (sCnt > 0) {
            const sMap = {};
            for (const s of allSol) sMap[s.type] = (sMap[s.type] || 0) + 1;
            const sNames = Object.entries(sMap).map(([k, c]) => `${ITEMS[k] ? ITEMS[k].name : k}×${c}`);
            parts.push(`固:${sNames.join(' ')}`);
          }
          const layers = getTankVerticalLayers(b);
          const layerStr = layers.length >= 2 ? ` · 分层(上→下): ${layers.map(l => l.label).join('→')}` : '';
          el.textContent = parts.length > 0
            ? `${parts.join(' · ')} · ${(b.temp ?? AMBIENT_TEMP).toFixed(1)}°C${layerStr}`
            : `空置 · ${tSt.extCount + 1}格 · 容积 ${capL}L · 固${solidCap}格 · 耐压 ${maxBar}bar`;
          const topP = (b.gasPress || 0).toFixed(1);
          const botP = (b.pressure || 0).toFixed(1);
          effEl.textContent = (b.liqHead || 0) > 0.05 ? `顶${topP}/底${botP}bar` : `${botP}/${maxBar}bar`;
          effEl.className = 'eff-pill ' + ((b.pressure || 0) >= maxBar * 0.7 ? 'eff-high' : (b.pressure || 0) > 0.5 ? 'eff-mid' : 'eff-low');
          tagEl.textContent = b.ventingNow ? '开盖泄压中'
            : b.ventOpen ? '开盖常压(顶0bar)'
            : b.activeRuleId ? '罐内反应中'
            : b.boilingNow ? '沸腾产汽'
            : (b.type === 'hp_tank' ? '高压密闭' : '低压密闭');
          rateEl.textContent = `液${liqL.toFixed(0)}/${capL}L · 气${gasSL.toFixed(0)}SL · 固${inSol.length}/${solidCap}${outSol.length ? '+' + outSol.length : ''}`;
          const invBoxT = document.getElementById('storageInvBox');
          if (invBoxT) invBoxT.classList.remove('show');
          if (tankInspTab === 'ports') renderTankPortBar(x, y, b);
          renderReactionBox(b);
          return;
        }
        if (isFluidContainer(b.type)) {
          const geoCap = getFluidCap(b.type);
          const maxBar = getMaxBarForType(b.type);
          const fMap = ensureFluidsMap(b);
          const tot = syncLegacyFluidFields(b);
          const kind = getFluidMapKind(fMap);
          const fDef = b.fluidType ? FLUIDS[b.fluidType] : null;
          if (fDef && tot > 0.01) {
            const st = getFluidMatterState(b.fluidType, b.temp, b.pressure);
            if (kind === 'gas') {
              const parts = Object.entries(fMap)
                .filter(([, v]) => v > 0.05)
                .sort((a, c) => c[1] - a[1])
                .map(([k, v]) => `${FLUIDS[k].formula} ${Math.round((v / tot) * 100)}%`);
              const totalMassG = Object.entries(fMap).reduce((sm, [k, v]) => sm + v * 1000 * (FLUIDS[k] ? FLUIDS[k].density : 0), 0);
              el.textContent = `${parts.join(' + ')} · ${st.name} ${b.temp.toFixed(1)}°C`;
              effEl.textContent = `${b.pressure.toFixed(1)}/${maxBar}bar`;
              effEl.className = 'eff-pill ' + (b.pressure >= maxBar * 0.7 ? 'eff-high' : b.pressure > 0.5 ? 'eff-mid' : 'eff-low');
              tagEl.textContent = b.type === 'valve' ? (b.open ? `开启 ${Math.round((b.flowRate ?? 1) * 100)}%` : '关闭') : (getPressureTier(b.type) === 'high' ? '高压' : '低压');
              rateEl.textContent = `${tot.toFixed(1)}SL · ${formatMass(totalMassG)}`;
            } else {
              const pts = getFluidPhasePoints(b.fluidType, b.pressure);
              const pct = Math.round((tot / geoCap) * 100);
              el.textContent = b.solidifiedWarn
                ? `⚠️ ${fDef.name} 低温半凝固 (${b.temp.toFixed(1)}°C < 熔点 ${pts.meltC.toFixed(1)}°C，流速骤降，建议换隔热管或用换热器伴热)`
                : `${fDef.name}(${fDef.formula}) ${st.name} ${b.temp.toFixed(1)}°C · 沸${pts.boilC.toFixed(1)}°C`;
              effEl.textContent = `${b.pressure.toFixed(2)} bar`;
              effEl.className = 'eff-pill ' + (b.pressure >= 1.5 ? 'eff-high' : b.pressure > 0.2 ? 'eff-mid' : 'eff-low');
              tagEl.textContent = b.type === 'valve' ? (b.open ? `开启 ${Math.round((b.flowRate ?? 1) * 100)}%` : '关闭') : `${pct}%满`;
              rateEl.textContent = `${tot.toFixed(1)}/${geoCap}L · ${formatMass(tot * 1000 * fDef.density)}`;
            }
          } else {
            el.textContent = `空置 · 容积 ${geoCap}L · 耐压 ${maxBar}bar`;
            effEl.textContent = '0.0 bar';
            effEl.className = 'eff-pill eff-low';
            tagEl.textContent = b.type === 'valve' ? (b.open ? `开启 ${Math.round((b.flowRate ?? 1) * 100)}%` : '关闭') : (getPressureTier(b.type) === 'high' ? '高压' : '低压');
            rateEl.textContent = `0/${geoCap}L`;
          }
          const invBoxF = document.getElementById('storageInvBox');
          if (invBoxF) invBoxF.classList.remove('show');
          if (tankInspTab === 'ports' && isPipeType(b.type)) renderPipePortBar(x, y, b);
          renderReactionBox(b);
          return;
        }
        if (b.type === 'pump' || b.type === 'intake') {
          const isIntake = b.type === 'intake';
          const tRpm = isIntake ? Math.round(typeof b.targetRpm === 'number' ? b.targetRpm : (b.speedMult || 1) * INTAKE_BASE_RPM) : 0;
          const aRpm = isIntake ? Math.round(b.actualRpm || 0) : 0;
          el.textContent = isIntake
            ? `转速 ${aRpm}/${tRpm} RPM · 进风 ${(b.lastFlowSLs || 0).toFixed(0)} SL/s · ${b.blowingEnv ? '环境强风扩散' : '管道供氧'} · ${pwrText}`
            : `抽水 H₂O · ${pwrText}`;
          if (isIntake) {
            const actRpmEl = document.getElementById('inspActualIntakeRpm');
            if (actRpmEl) actRpmEl.textContent = `实际 ${aRpm} RPM`;
          }
          const eff = getBuildingEfficiencyInfo(b);
          effEl.textContent = eff.pct + '%';
          effEl.className = 'eff-pill ' + (eff.pct >= 75 ? 'eff-high' : eff.pct >= 30 ? 'eff-mid' : 'eff-low');
          tagEl.textContent = eff.stateTag;
          rateEl.textContent = isIntake
            ? `${((b.lastFlowSLs || 0) * 60).toFixed(0)} SL/分`
            : `${(PUMP_RATE_LS * 60 * speedMult * (eff.pct / 100)).toFixed(0)} L/分`;
          const invBoxPu = document.getElementById('storageInvBox');
          if (invBoxPu) invBoxPu.classList.remove('show');
          renderReactionBox(b);
          return;
        }

        if (b.type === 'miner') {
          const ore = getOre(x, y);
          el.textContent = (ore ? `开采 ${itemLabel(ore)}` : '未在矿脉上') + (pwrText ? ` · ${pwrText}` : '');
        } else if (isThermalChamber(b.type)) {
          const cSt = getChamberStats(x, y);
          const tNow = Math.round(b.chamberTemp ?? AMBIENT_TEMP);
          const pNow = (b.chamberPress || 0).toFixed(1);
          const tSet = typeof b.targetTempC === 'number' ? b.targetTempC : 750;
          const gIn = b.gasesIn || {};
          const gOut = b.gasOutBuf || {};
          const gTot = (k) => (gIn[k] || 0) + (gOut[k] || 0);
          const parts = [];
          if ((b.solids || []).length > 0) parts.push(`固:${b.solids.length}/${cSt.solidCap}`);
          if (gTot('o2') >= 1) parts.push(`O₂:${gTot('o2').toFixed(0)}`);
          if (gTot('co') >= 1) parts.push(`CO:${gTot('co').toFixed(0)}`);
          if (gTot('co2') >= 1) parts.push(`CO₂:${gTot('co2').toFixed(0)}`);
          if (gTot('steam') >= 1) parts.push(`汽:${gTot('steam').toFixed(0)}`);
          if (gTot('h2') >= 1) parts.push(`H₂:${gTot('h2').toFixed(0)}`);
          if (gTot('so2') >= 1) parts.push(`SO₂:${gTot('so2').toFixed(0)}`);
          if ((b.waterInL || 0) >= 0.01) parts.push(`水:${b.waterInL.toFixed(2)}L`);
          if ((b.ch3ohInL || 0) >= 0.01) parts.push(`甲醇:${b.ch3ohInL.toFixed(2)}L`);
          for (const [lk, lv] of Object.entries(b.liqOutBuf || {})) {
            if (lv >= 0.01) parts.push(`${FLUIDS[lk]?.name || lk}:${lv.toFixed(1)}L`);
          }
          const matStr = parts.length ? parts.join(' ') : '空腔';
          const extTag = cSt.extCount > 0 ? ` · ${cSt.extCount + 1}格` : '';
          const heatLbl = b.type === 'furnace'
            ? ((b.burnTimer || 0) > 0 ? `燃煤中 ${b.burnTimer.toFixed(1)}s` : (b.burnEnabled === false ? '点火关' : '无电燃煤'))
            : `设${tSet > 0 ? tSet + '°C' : '关'}`;
          el.textContent = b.portWarn
            ? `⚠️ ${b.portWarn}`
            : `${tNow}°C/${pNow}bar(${heatLbl})${extTag} · ${matStr}`;
          if (b.type === 'smelter') {
            const actTEl = document.getElementById('inspActualTargetTemp');
            if (actTEl) {
              const effTShow = typeof b.effectiveTargetTempC === 'number' ? b.effectiveTargetTempC : tSet;
              actTEl.textContent = tSet <= 0 ? '加热关闭' : `实际控温 ${effTShow}°C`;
            }
          }
          const actBpEl = document.getElementById('inspActualBackPress');
          if (actBpEl) {
            const setBp = b.backPressBar || 0;
            const effBp = typeof b.effectiveBackPressBar === 'number' ? b.effectiveBackPressBar : setBp;
            actBpEl.textContent = setBp <= 0 ? '直排 (0 bar)' : `实际背压 ${effBp.toFixed(1)} bar`;
          }
          if (!inUpdateInspector) {
            const candsNow = getChamberFilterCandidates(b, b);
            const sigNow = candsNow.solids.join(',') + '|' + candsNow.gases.join(',');
            if (sigNow !== lastInspFilterSig) { lastInspFilterSig = sigNow; updateInspector(); return; }
          }
        } else if (b.type === 'tank_ext') {
          const host = getTankHost(x, y);
          const rObj = TANK_MOD_ROLES.find(m => m.id === (b.modRole || 'cap')) || TANK_MOD_ROLES[0];
          const tStE = host ? getTankStats(host.x, host.y) : null;
          el.textContent = host
            ? `${rObj.name} · 共享${host.b.type === 'hp_tank' ? '高压罐' : '储罐'} ${tStE.capL}L / ${(host.b.temp ?? AMBIENT_TEMP).toFixed(0)}°C / ${(host.b.pressure || 0).toFixed(1)}bar`
            : `${rObj.name} · 未连接主储罐`;
          effEl.textContent = host ? `${(host.b.pressure || 0).toFixed(1)}/${tStE.maxBar}bar` : '未连通';
          effEl.className = 'eff-pill ' + (host ? 'eff-mid' : 'eff-low');
          tagEl.textContent = host ? `${tStE.extCount + 1}格储罐` : '独立';
          rateEl.textContent = host ? `容积 ${tStE.capL}L · 固${tStE.solidCap}格` : '请紧贴储罐';
          const invBoxTE = document.getElementById('storageInvBox');
          if (invBoxTE) invBoxTE.classList.remove('show');
          if (tankInspTab === 'ports') renderTankPortBar(x, y, b);
          renderReactionBox(host ? host.b : b);
          return;
        } else if (b.type === 'chamber_ext') {
          const host = getChamberHost(x, y);
          const rObj = CHAMBER_MOD_ROLES.find(m => m.id === (b.modRole || 'port')) || CHAMBER_MOD_ROLES[0];
          el.textContent = host
            ? `${rObj.name} · 共享主腔 ${Math.round(host.b.chamberTemp ?? AMBIENT_TEMP)}°C / ${(host.b.chamberPress || 0).toFixed(1)}bar`
            : `${rObj.name} · 未连接主电热反应腔`;
          if (!inUpdateInspector) {
            const candsNow = getChamberFilterCandidates(host ? host.b : null, b);
            const sigNow = candsNow.solids.join(',') + '|' + candsNow.gases.join(',');
            if (sigNow !== lastInspFilterSig) { lastInspFilterSig = sigNow; updateInspector(); return; }
          }
        } else if (b.type === 'compressor') {
          el.textContent = `低压→高压增压 · ${pwrText}`;
        } else if (b.type === 'gas_sep') {
          const gsOm = getGasSepOutMask(b);
          const fltSet = [];
          for (let d = 0; d < 4; d++) {
            if (isPortClosed(b, d) || (gsOm & (1 << d)) === 0) continue;
            for (const gk of getPortFilterList(b, d)) {
              if (FLUIDS[gk]?.kind === 'gas' && !fltSet.includes(gk)) fltSet.push(gk);
            }
          }
          const fltTxt = fltSet.length > 0 ? fltSet.map(k => FLUIDS[k].formula).join(', ') : '未设过滤(按端口分流)';
          el.textContent = `气体过滤: ${fltTxt} · 仅气体出入 · ${pwrText}`;
        } else if (b.type === 'electrolyzer') {
          el.textContent = `存水 ${((b.waterInL || 0) * 1000).toFixed(0)}mL · 2H₂O → 2H₂ + O₂ · ${pwrText}`;
        } else if (b.type === 'vent') {
          el.textContent = b.venting ? `正在排空管网气体 (${(b.ventRate || 0).toFixed(1)}SL/s)` : '接在管道/反应腔气口自动排气';
        } else if (b.type === 'heat_pipe') {
          el.textContent = `管体温度 ${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 导热 ${Math.round(b.lastTransferKW || 0)}kW · 仅导热不传料（随距离有热损）`;
        } else if (b.type === 'heat_exchanger') {
          const hxVol = getFluidTotal(b.fluids || {});
          const hxKind = getFluidMapKind(b.fluids || {});
          const hxFluidTxt = hxVol > 0.01
            ? (hxKind === 'gas'
              ? ` · 通气 ${FLUIDS[b.fluidType]?.name || ''} ${Math.round(hxVol)}SL`
              : ` · 通液 ${FLUIDS[b.fluidType]?.name || ''} ${hxVol.toFixed(1)}L`)
            : '';
          const wbNow = getEnvWindSpeed(x, y);
          const windTxt = wbNow > 0.1 ? ` · 风速 ${wbNow.toFixed(1)}×` : '';
          el.textContent = `核心 ${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 换热 ${Math.round(b.lastTransferKW || 0)}kW${hxFluidTxt}${windTxt}`;
        } else if (b.type === 'steam_trap') {
          el.textContent = b.draining ? `正在排出冷凝水 (${(b.lastDrainLS || 0).toFixed(1)}L/s)` : '自动排出相邻管道冷凝液态水，防蒸汽管液封';
        } else if (b.type === 'caster') {
          const mold = CAST_MOLDS.find(m => m.id === (b.mold || 'gear')) || CAST_MOLDS[0];
          const fMap = b.inFluids || {};
          const tot = getFluidTotal(fMap);
          const bodyT = Math.round(typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP);
          const compStr = Object.entries(fMap).filter(([, v]) => v > 0.02).map(([k, v]) => `${FLUIDS[k]?.name || k} ${v.toFixed(1)}L`).join(' + ');
          const castStr = b.crafting
            ? `${b.activeMat ? b.activeMat.fullName : mold.name} 模腔${Math.round(b.castTemp ?? bodyT)}°C(需≤${b.activeMat ? b.activeMat.meltC : 0}°C)`
            : (compStr ? `坩埚: ${compStr} (${tot.toFixed(1)}/${mold.needL}L)` : `通入液体 (${tot.toFixed(1)}/${mold.needL}L)`);
          el.textContent = `机体${bodyT}°C · ${castStr} · ${pwrText}`;
        } else if (b.type === 'assembler') {
          const rec = ASSEMBLER_RECIPES[b.recipe] || ASSEMBLER_RECIPES.circuit;
          const parts = Object.entries(rec.inputs).map(([k, v]) => `${ITEMS[k].name} ${b.buffer[k] || 0}/${v}`);
          el.textContent = (b.crafting ? `制造 ${rec.name}中` : parts.join(' · ')) + ` · ${pwrText}`;
        } else if (b.type === 'bridge') {
          const ns = getBridgeAxisInfo(x, y, 0);
          const ew = getBridgeAxisInfo(x, y, 1);
          el.textContent = `南北(↕): ${ns.label} · 东西(↔): ${ew.label}`;
        } else if (b.type === 'splitter') {
          el.textContent = '自动均衡分流';
        } else if (b.type === 'merger') {
          const mObj = MERGER_MODES.find(m => m.id === b.mode) || MERGER_MODES[0];
          const held = ['L', 'C', 'R'].filter(sd => b.inSlots[sd] !== null).length;
          el.textContent = `${mObj.name} · 缓存 ${held}/3`;
        } else if (b.type === 'storage') {
          const totalMassG = b.items.reduce((sum, it) => { const k = storageItemKey(it); return sum + ((ITEMS[k] && ITEMS[k].massG) || 0); }, 0);
          const totalVol = b.items.reduce((sum, it) => sum + getItemVolumeCm3(storageItemKey(it)), 0);
          el.textContent = `库存 ${b.items.length}/${STORAGE_CAP} · ${formatMass(totalMassG)} · ${formatVolume(totalVol)}` + (b.outPaused ? ' · 暂停' : '');
        } else {
          el.textContent = b.item ? `运送 ${itemLabel(b.item.type)}` : '空载';
        }

        const eff = getBuildingEfficiencyInfo(b);
        effEl.textContent = eff.pct + '%';
        effEl.className = 'eff-pill ' + (eff.pct >= 75 ? 'eff-high' : eff.pct >= 30 ? 'eff-mid' : 'eff-low');
        tagEl.textContent = eff.stateTag;
        rateEl.textContent = eff.massRateStr ? `${eff.actual} ${eff.unit} (${eff.massRateStr})` : `${eff.actual} ${eff.unit}`;

        const invBox = document.getElementById('storageInvBox');
        if (invBox) {
          if (b.type === 'storage') {
            invBox.classList.add('show');
            renderStorageInventoryBox(b);
          } else if (isBeltType(b.type)) {
            invBox.classList.add('show');
            storageCustomItemKey = null;
            renderBeltItemBox(b);
          } else {
            invBox.classList.remove('show');
            storageCustomItemKey = null;
          }
        }
        if (tankInspTab === 'ports' && hasPortConfig(b.type)) {
          renderPortsTabView(x, y, b);
        }
        if (b.type === 'packer') {
          const actTEl = document.getElementById('inspActualPackerTimer');
          if (actTEl) {
            const iv = Number(b.packIntervalSec) || PACKER_DEFAULT_INTERVAL;
            const n = (b.buf || []).length;
            const rem = n > 0 ? ` · 剩 ${Math.max(0, iv - (b.packTimer || 0)).toFixed(1)}s` : '';
            actTEl.textContent = `已装 ${n}/${PACKER_MAX_ITEMS} · 周期 ${iv}s${rem}`;
          }
          const actCEl = document.getElementById('inspActualPackerCount');
          if (actCEl) {
            const tc = Math.max(1, Math.min(PACKER_MAX_ITEMS, Math.round(b.packTargetCount || PACKER_DEFAULT_COUNT)));
            actCEl.textContent = `已装 ${(b.buf || []).length}/${tc} 个`;
          }
        }
        renderReactionBox(b);
      }

      let reactionBoxLastSig = '';
      function renderReactionBox(b) {
        const box = document.getElementById('reactionBox');
        if (!box) return;
        const supportsChem = b && (isThermalChamber(b.type) || isTank(b.type) || b.type === 'coal_gen' || b.type === 'electrolyzer' || b.type === 'cell');
        if (!supportsChem) {
          box.classList.remove('show', 'clickable');
          reactionBoxLastSig = '';
          return;
        }
        const isSmelter = isThermalChamber(b.type) || isTank(b.type);
        let rxn = null;
        if (isSmelter && b.activeRuleId) {
          rxn = CHEMICAL_REACTIONS[b.activeRuleId];
        } else if (isSmelter && b.lastRuleId) {
          rxn = CHEMICAL_REACTIONS[b.lastRuleId];
        } else if (b.type === 'coal_gen' && b.burning) {
          rxn = CHEMICAL_REACTIONS.coal_combustion;
        } else if (b.type === 'electrolyzer') {
          rxn = CHEMICAL_REACTIONS.water_electrolysis;
        } else if (b.type === 'cell' && b.activeSystemId && ELECTROCHEM_SYSTEMS[b.activeSystemId]) {
          const es = ELECTROCHEM_SYSTEMS[b.activeSystemId];
          rxn = { id: es.id, name: es.name, equation: es.equation, condition: `${es.voltageV}V · 最高 ${formatPower(es.maxKW)}`, isPhysical: false };
        }
        const isActive = isSmelter ? (!!b.activeRuleId || !!b.boilingNow || !!b.gasifyingNow) : b.type === 'electrolyzer' ? !!b.working : b.type === 'cell' ? ((b.genKW || 0) > 0 || (b.chargeKW || 0) > 0) : !!b.burning;
        const sig = `${b.type}:${rxn ? rxn.id : 'IDLE'}:${isActive ? 1 : 0}`;
        if (sig === reactionBoxLastSig && box.classList.contains('show')) return;
        reactionBoxLastSig = sig;
        box.classList.add('show');
        box.classList.toggle('clickable', isSmelter);

        const rightHint = isSmelter
          ? `<span style="color:#38bdf8;font-weight:700;">自由涌现 · 查看规则库 ▾</span>`
          : `<span>反应方程式</span>`;

        if (rxn) {
          box.classList.toggle('idle', !isActive);
          const kindTag = rxn.isPhysical ? '🌡️ 物理变化' : '⚗️ 化学反应';
          const statusTitle = isActive ? `${kindTag}：${rxn.name}` : `上次触发：${rxn.name}（待机）`;
          box.innerHTML = `
            <div class="reaction-head">
              <span style="color:${isActive ? '#38bdf8' : '#cbd5e1'};font-weight:700;">${statusTitle}</span>
              ${rightHint}
            </div>
            <div class="reaction-eq">${rxn.equation}<span class="reaction-cond">${rxn.condition}</span></div>
          `;
        } else {
          box.classList.add('idle');
          const hintEq = b.type === 'coal_gen'
            ? CHEMICAL_REACTIONS.coal_combustion.equation
            : '按腔温与腔内物质自动触发（点此查看全部物理/化学规则）';
          box.innerHTML = `
            <div class="reaction-head">
              <span>⚗️ 反应待机</span>
              ${rightHint}
            </div>
            <div class="reaction-eq" style="color:#93a4c3;font-size:11px;">${hintEq}</div>
          `;
        }
      }

      const reactionModal = document.getElementById('reactionModal');
      const reactionSearch = document.getElementById('reactionSearch');
      let reactionPickerTarget = null;

      function renderReactionPickerList() {
        const listEl = document.getElementById('reactionPickerList');
        if (!listEl) return;
        const b = reactionPickerTarget;
        const q = (reactionSearch.value || '').trim().toLowerCase();
        const curT = b ? Math.round(b.chamberTemp ?? AMBIENT_TEMP) : null;

        const items = [];
        for (const r of EMERGENT_RULES) {
          const hay = `${r.name} ${r.equation} ${r.condition} ${r.summary || ''}`.toLowerCase();
          if (q && !hay.includes(q)) continue;
          const isCur = b && b.activeRuleId === r.id;
          const tempOk = curT !== null && curT >= r.minTempC;
          const badge = isCur
            ? '<span style="color:#34d399;font-weight:700;">● 正在触发</span>'
            : tempOk
              ? '<span style="color:#38bdf8;">温度已达标</span>'
              : `<span style="color:#94a3b8;">需 ≥${r.minTempC}°C</span>`;
          items.push(`
            <div class="recipe-card ${isCur ? 'expanded' : ''}" style="cursor:default;">
              <div class="recipe-card-top">
                <div class="recipe-left">
                  <div class="recipe-meta-row">
                    <span class="machine-tag">${r.isPhysical ? '🌡️ ' : '⚗️ '}${r.name}</span>
                    <span class="reaction-cond" style="margin-left:0;">${r.condition}</span>
                    ${badge}
                  </div>
                  <div class="recipe-formula" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;">${r.equation}</div>
                  <div style="font-size:11px;color:#93a4c3;margin-top:3px;">${r.summary || ''}</div>
                </div>
              </div>
            </div>
          `);
        }

        listEl.innerHTML = items.length ? items.join('') : `<div style="text-align:center;color:#93a4c3;font-size:12px;padding:16px 0;">未找到匹配的涌现规则</div>`;
      }

      document.getElementById('reactionBox').addEventListener('click', () => {
        if (!selectedCell) return;
        const b = grid[selectedCell.y][selectedCell.x];
        if (!b || !isThermalChamber(b.type)) return;
        ensureAudio();
        reactionPickerTarget = b;
        reactionSearch.value = '';
        renderReactionPickerList();
        reactionModal.classList.add('show');
      });
      document.getElementById('closeReactionModal').addEventListener('click', () => reactionModal.classList.remove('show'));
      reactionModal.addEventListener('click', (e) => {
        if (e.target === reactionModal) reactionModal.classList.remove('show');
      });
      reactionSearch.addEventListener('input', () => renderReactionPickerList());

      let storageCustomItemKey = null;
      let storageLastSig = '';
      let storagePortLastSig = '';
      let beltItemLastSig = '';

      function getMachineForcedInMask(x, y, includePipeIn = false) {
        let forced = 0;
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          if (!inBounds(nx, ny)) continue;
          const nb = grid[ny][nx];
          if (!nb) continue;
          const intoMe = (d + 2) % 4;
          if (isBeltType(nb.type) && nb.dir === intoMe) forced |= (1 << d);
          if (includePipeIn && nb.type === 'valve' && nb.dir === intoMe) forced |= (1 << d);
        }
        return forced;
      }

      const PORT_MACHINE_META = {
        smelter: { icon: '⚡', name: '电热反应腔', sub: '4向可配接口' },
        furnace: { icon: '🔥', name: '火炉', sub: '含独立燃料口' },
        chamber_ext: { icon: '🧱', name: '扩展腔体', sub: '共享主腔接口' },
        tank: { icon: '🛢️', name: '普通储罐', sub: '顶/底分层口' },
        hp_tank: { icon: '🧪', name: '高压储罐', sub: '顶/底分层口' },
        tank_ext: { icon: '🧩', name: '储罐扩展', sub: '共享储罐接口' },
        gas_sep: { icon: '🌬️', name: '气体分离阀', sub: '纯气/余气分流' },
        electrolyzer: { icon: '⚗️', name: '电解槽', sub: '水入 · H₂/O₂出' },
        storage: { icon: '📦', name: '缓存箱', sub: '4向收发配置' },
        pipe: { icon: '🧪', name: '低压管道', sub: '4向通断配置' },
        hp_pipe: { icon: '🟨', name: '高压管道', sub: '4向通断配置' },
        insulated_pipe: { icon: '🟧', name: '隔热管道', sub: '4向通断配置' },
        heat_pipe: { icon: '🔥', name: '导热管', sub: '4向导热通断' },
        heat_exchanger: { icon: '🌡️', name: '换热器', sub: '4向导热/通流配置' },
      };

      const PORT_NB_SHORT = {
        belt: '传送带', miner: '采矿机', intake: '鼓风机', smelter: '反应腔',
        furnace: '火炉', chamber_ext: '扩展腔', assembler: '组装机', splitter: '分流器',
        merger: '合流器', storage: '缓存箱', pump: '液体泵', pipe: '低压管',
        hp_pipe: '高压管', insulated_pipe: '隔热管', valve: '管道阀', steam_trap: '疏水阀',
        tank: '储罐', hp_tank: '高压罐', tank_ext: '罐扩展', compressor: '压缩机',
        regulator: '减压阀', gas_sep: '分离阀', electrolyzer: '电解槽', vent: '排气口',
        heat_pipe: '导热管', heat_exchanger: '换热器', turbine: '气轮机', hydro_turbine: '水轮机', cell: '电化学槽',
        bridge: '运输桥', caster: '铸造机', solar: '太阳能', coal_gen: '煤电厂',
        relay: '中继器', terminal: '终端'
      };

      function getNeighborPortTag(x, y, d) {
        const nx = x + DX[d], ny = y + DY[d];
        if (!inBounds(nx, ny)) return '边界';
        if (isHub(nx, ny)) return '接 交易中心';
        const nb = grid[ny][nx];
        if (!nb) return '空';
        return '接 ' + (PORT_NB_SHORT[nb.type] || nb.type);
      }

      // 方向箭头: mode = 'in' | 'out' | 'bi' | 'closed'
      function getPortDirArrow(d, mode) {
        if (mode === 'closed') return '✕';
        if (mode === 'bi') return (d === 0 || d === 2) ? '⇅' : '⇄';
        const outArrows = ['↑', '→', '↓', '←'];
        const inArrows = ['↓', '←', '↑', '→'];
        return mode === 'out' ? outArrows[d] : inArrows[d];
      }

      let selectedPortKey = '';
      let selectedPortDir = 0;
      let portPickerExpanded = false;

      function getSubstanceInfo(key) {
        if (ITEMS[key]) return { name: ITEMS[key].name, color: ITEMS[key].color || '#fbbf24', phase: 'solid' };
        if (FLUIDS[key]) return { name: FLUIDS[key].name, color: FLUIDS[key].color || '#38bdf8', phase: FLUIDS[key].kind || 'fluid' };
        return { name: key, color: '#94a3b8', phase: 'other' };
      }

      function buildPortFilterBadgeHTML(b, d) {
        const flt = getPortFilterList(b, d);
        if (flt.length === 0) return '';
        const first = getSubstanceInfo(flt[0]);
        const label = flt.length === 1 ? first.name : `${first.name} +${flt.length - 1}`;
        return `<div class="port-filter-badge"><span class="port-filter-dot" style="background:${first.color};"></span><span>${label}</span></div>`;
      }

      function hidePortConfigDrawer() {
        const drawer = document.getElementById('portConfigDrawer');
        if (drawer) { drawer.classList.remove('show'); drawer.innerHTML = ''; }
      }

      function ensureSelectedPortDir(x, y, preferredDir = 0) {
        const key = `${x},${y}`;
        if (selectedPortKey !== key) {
          selectedPortKey = key;
          selectedPortDir = (preferredDir >= 0 && preferredDir < 4) ? preferredDir : 0;
          portPickerExpanded = false;
        }
        return selectedPortDir;
      }

      function getSmartRecommendedKeys(x, y, b, filterScope) {
        const rec = [];
        const scopeAllows = (k) => {
          if (!k) return false;
          if (filterScope === 'solid') return !!ITEMS[k];
          if (filterScope === 'gas') return !!(FLUIDS[k] && FLUIDS[k].kind === 'gas');
          if (filterScope === 'fluid') return !!FLUIDS[k];
          if (filterScope === 'tank_bottom') return !!(FLUIDS[k] || ITEMS[k]);
          return false;
        };
        const add = (k) => { if (scopeAllows(k) && !rec.includes(k)) rec.push(k); };
        const addRuleSubstances = (rule) => {
          if (!rule) return;
          if (rule.solidInputs) Object.keys(rule.solidInputs).forEach(add);
          if (rule.solidOutputs) rule.solidOutputs.forEach(add);
          if (rule.primaryOutput) add(rule.primaryOutput);
          if (rule.gasInputs) Object.keys(rule.gasInputs).forEach(add);
          if (rule.gasOutputs) Object.keys(rule.gasOutputs).forEach(add);
          if (rule.liquidInputs) Object.keys(rule.liquidInputs).forEach(add);
          if (rule.liquidOutputs) Object.keys(rule.liquidOutputs).forEach(add);
          if (rule.catalyst) add(rule.catalyst);
        };
        const addChamberEquations = (ch) => {
          if (!ch) return;
          let matchedAny = false;
          for (const rid of [ch.activeRuleId, ch.pendingRuleId, ch.lastRuleId]) {
            if (rid && CHEMICAL_REACTIONS[rid]) { addRuleSubstances(CHEMICAL_REACTIONS[rid]); matchedAny = true; }
          }
          const curS = new Set((ch.solids || []).map(s => s.type));
          const curG = new Set();
          for (const [k, v] of Object.entries(ch.gasesIn || {})) if (v > 0.5) curG.add(k);
          for (const [k, v] of Object.entries(ch.gasOutBuf || {})) if (v > 0.05) curG.add(k);
          const hasW = (ch.waterInL || 0) > 0.005;
          const hasM = (ch.ch3ohInL || 0) > 0.005;
          for (const rule of EMERGENT_RULES) {
            if (rule.inTank) continue;
            const sHit = rule.solidInputs && Object.keys(rule.solidInputs).some(k => curS.has(k));
            const gHit = rule.gasInputs && Object.keys(rule.gasInputs).some(k => curG.has(k));
            const lHit = rule.liquidInputs && ((rule.liquidInputs.water && hasW) || (rule.liquidInputs.ch3oh && hasM));
            if (sHit || gHit || lHit) { addRuleSubstances(rule); matchedAny = true; }
          }
          for (const it of (ch.outputQueue || [])) add(it.type);
          for (const it of (ch.solids || [])) add(it.type);
          for (const [k, v] of Object.entries(ch.gasOutBuf || {})) if (v > 0.01) add(k);
          for (const [k, v] of Object.entries(ch.liqOutBuf || {})) if (v > 0.005) add(k);
          for (const [k, v] of Object.entries(ch.gasesIn || {})) if (v > 0.5) add(k);
          if (ch.type === 'furnace') add('co2');
          if (!matchedAny && rec.length === 0) {
            for (const rule of EMERGENT_RULES) { if (!rule.inTank) addRuleSubstances(rule); }
          }
        };
        const addTankEquations = (tk) => {
          if (!tk) return;
          let matchedAny = false;
          for (const rid of [tk.activeRuleId, tk.lastRuleId]) {
            if (rid && CHEMICAL_REACTIONS[rid]) { addRuleSubstances(CHEMICAL_REACTIONS[rid]); matchedAny = true; }
          }
          const fm = tk.fluids || {};
          const curF = new Set(Object.entries(fm).filter(([, v]) => v > 0.01).map(([k]) => k));
          const curS = new Set((tk.solids || []).map(s => s.type));
          for (const rule of EMERGENT_RULES) {
            const sHit = rule.solidInputs && Object.keys(rule.solidInputs).some(k => curS.has(k));
            const fHit = (rule.liquidInputs && Object.keys(rule.liquidInputs).some(k => curF.has(k))) ||
                         (rule.gasInputs && Object.keys(rule.gasInputs).some(k => curF.has(k)));
            if ((rule.inTank && (sHit || fHit)) || (sHit && fHit)) { addRuleSubstances(rule); matchedAny = true; }
          }
          curF.forEach(add);
          for (const it of (tk.outputQueue || [])) add(it.type);
          for (const it of (tk.solids || [])) add(it.type);
          if (!matchedAny && rec.length === 0) {
            for (const rule of EMERGENT_RULES) { if (rule.inTank) addRuleSubstances(rule); }
            add('water'); add('steam');
          }
        };

        const hostC = b.type === 'chamber_ext' ? getChamberHost(x, y) : (isThermalChamber(b.type) ? { b } : null);
        const hostT = b.type === 'tank_ext' ? getTankHost(x, y) : (isTank(b.type) ? { b } : null);

        if (hostC && hostC.b) {
          addChamberEquations(hostC.b);
        } else if (hostT && hostT.b) {
          addTankEquations(hostT.b);
        } else if (b.type === 'gas_sep') {
          for (let d = 0; d < 4; d++) {
            const res = resolveFluidSourceAcrossBridge(x, y, d);
            const nb = res ? res.b : (inBounds(x + DX[d], y + DY[d]) ? grid[y + DY[d]][x + DX[d]] : null);
            if (!nb) continue;
            if (isFluidContainer(nb.type)) {
              for (const [k, v] of Object.entries(nb.fluids || {})) if (v > 0.05) add(k);
            }
            if (isThermalChamber(nb.type)) addChamberEquations(nb);
            else if (nb.type === 'chamber_ext') { const ch = getChamberHost(x + DX[d], y + DY[d]); if (ch) addChamberEquations(ch.b); }
            else if (isTank(nb.type)) addTankEquations(nb);
            else if (nb.type === 'electrolyzer') { add('h2'); add('o2'); }
            else if (nb.type === 'intake') { add('o2'); }
          }
          if (rec.length === 0) {
            for (const rule of EMERGENT_RULES) addRuleSubstances(rule);
            for (const sys of (typeof ELECTROCHEM_SYSTEMS !== 'undefined' ? Object.values(ELECTROCHEM_SYSTEMS) : [])) {
              if (sys.gasInputs) Object.keys(sys.gasInputs).forEach(add);
              if (sys.gasOutputs) Object.keys(sys.gasOutputs).forEach(add);
            }
          }
        } else if (b.type === 'storage') {
          for (const it of (b.items || [])) add(storageItemKey(it));
          for (let d = 0; d < 4; d++) {
            const nx = x + DX[d], ny = y + DY[d];
            if (!inBounds(nx, ny)) continue;
            const nb = grid[ny][nx];
            if (!nb) continue;
            if (isThermalChamber(nb.type)) addChamberEquations(nb);
            else if (nb.type === 'chamber_ext') { const ch = getChamberHost(nx, ny); if (ch) addChamberEquations(ch.b); }
            else if (nb.type === 'assembler') {
              const r = ASSEMBLER_RECIPES[nb.recipe];
              if (r) { Object.keys(r.inputs || {}).forEach(add); add(r.id); }
            }
          }
          if (rec.length === 0) {
            for (const rule of EMERGENT_RULES) addRuleSubstances(rule);
          }
        }
        return rec;
      }

      function renderPortConfigDrawer(x, y, b, d, cfg) {
        const drawer = document.getElementById('portConfigDrawer');
        if (!drawer) return;
        const dirNames = ['上 (↑)', '右 (→)', '下 (↓)', '左 (←)'];
        drawer.classList.add('show');
        drawer.innerHTML = '';

        const head = document.createElement('div');
        head.className = 'port-drawer-head';
        head.innerHTML = `<span>配置方向：${dirNames[d]}</span><span class="port-drawer-nb">相邻：${getNeighborPortTag(x, y, d)}</span>`;
        drawer.appendChild(head);

        // Role segmented control
        const seg = document.createElement('div');
        seg.className = 'port-role-seg';
        for (const r of cfg.roles) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'port-role-btn' + (r.active ? ` active ${r.activeCls || ''}` : '');
          btn.textContent = r.label;
          if (r.disabled) btn.disabled = true;
          if (r.title) btn.title = r.title;
          btn.addEventListener('click', () => {
            ensureAudio();
            r.onSelect();
            storagePortLastSig = '';
            sfxRotate();
            saveGame();
            syncInspectorTabUI(true, hasObserveView(b.type), hasPortConfig(b.type));
            renderPortsTabView(x, y, b, true);
            render();
          });
          seg.appendChild(btn);
        }
        drawer.appendChild(seg);

        // Whitelist filter UI (only for output-capable roles)
        if (cfg.filterScope) {
          const curFlt = getPortFilterList(b, d);
          const sec = document.createElement('div');
          sec.className = 'port-filter-section';

          const bar = document.createElement('div');
          bar.className = 'port-filter-bar';
          bar.innerHTML = `<span>白名单过滤（空=全部放行）</span>`;
          const act = document.createElement('div');
          act.className = 'port-filter-actions';

          const allBtn = document.createElement('button');
          allBtn.type = 'button';
          allBtn.className = 'port-chip' + (curFlt.length === 0 ? ' selected' : '');
          allBtn.textContent = curFlt.length === 0 ? '✓ 全部放行' : '全部放行';
          allBtn.addEventListener('click', () => {
            ensureAudio();
            setPortFilterList(b, d, []);
            storagePortLastSig = '';
            sfxRotate();
            saveGame();
            syncInspectorTabUI(true, hasObserveView(b.type), hasPortConfig(b.type));
            renderPortsTabView(x, y, b, true);
            render();
          });
          act.appendChild(allBtn);

          if (curFlt.length > 0) {
            const cntTag = document.createElement('span');
            cntTag.style.cssText = 'color:#38bdf8;font-weight:700;';
            cntTag.textContent = `已选 ${curFlt.length} 项`;
            act.appendChild(cntTag);
          }
          bar.appendChild(act);
          sec.appendChild(bar);

          // Layer 1: Smart recommended + already selected chips
          const recKeys = [...new Set([...curFlt, ...getSmartRecommendedKeys(x, y, b, cfg.filterScope)])];
          const makeChip = (k) => {
            const info = getSubstanceInfo(k);
            const chip = document.createElement('button');
            chip.type = 'button';
            const isSel = curFlt.includes(k);
            chip.className = 'port-chip' + (isSel ? ' selected' : '');
            chip.innerHTML = `<span class="port-filter-dot" style="background:${info.color};"></span><span>${info.name}</span>`;
            chip.addEventListener('click', () => {
              ensureAudio();
              togglePortFilterKey(b, d, k);
              storagePortLastSig = '';
              sfxRotate();
              saveGame();
              syncInspectorTabUI(true, hasObserveView(b.type), hasPortConfig(b.type));
              renderPortsTabView(x, y, b, true);
              render();
            });
            return chip;
          };

          const recRow = document.createElement('div');
          recRow.className = 'port-chip-row';
          recKeys.forEach(k => recRow.appendChild(makeChip(k)));
          sec.appendChild(recRow);

          // Layer 2: Only substances NOT already shown in Layer 1 (non-equation / other substances)
          const recSet = new Set(recKeys);
          const otherCats = [];
          if (cfg.filterScope === 'solid' || cfg.filterScope === 'tank_bottom') {
            const remItems = ITEM_LIST.filter(k => !recSet.has(k));
            const ores = remItems.filter(k => /ore|coal|limestone|sand|slag|feo|pbso4|pbo2/.test(k));
            const ingots = remItems.filter(k => /ingot|bar|plate|wire/.test(k) && !ores.includes(k));
            const others = remItems.filter(k => !ores.includes(k) && !ingots.includes(k));
            if (ores.length) otherCats.push({ title: '其他矿石 / 燃料 / 副产物', keys: ores });
            if (ingots.length) otherCats.push({ title: '其他金属锭 / 板材', keys: ingots });
            if (others.length) otherCats.push({ title: '其他零件 / 成品', keys: others });
          }
          if (cfg.filterScope === 'gas') {
            const remGases = FLUID_LIST.filter(k => FLUIDS[k]?.kind === 'gas' && !recSet.has(k));
            if (remGases.length) otherCats.push({ title: '其他气体', keys: remGases });
          } else if (cfg.filterScope === 'fluid' || cfg.filterScope === 'tank_bottom') {
            const remFluids = FLUID_LIST.filter(k => !recSet.has(k));
            const liqs = remFluids.filter(k => FLUIDS[k]?.kind === 'liquid' && !/^molten_/.test(k));
            const molt = remFluids.filter(k => /^molten_/.test(k));
            const gases = remFluids.filter(k => FLUIDS[k]?.kind === 'gas');
            if (liqs.length) otherCats.push({ title: '其他液体', keys: liqs });
            if (gases.length) otherCats.push({ title: '其他气体', keys: gases });
            if (molt.length) otherCats.push({ title: '其他熔融金属', keys: molt });
          }

          if (otherCats.length > 0) {
            const toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'port-picker-toggle';
            toggleBtn.textContent = portPickerExpanded ? '▾ 收起其他物质' : '＋ 选择其他物质';
            toggleBtn.addEventListener('click', () => {
              portPickerExpanded = !portPickerExpanded;
              storagePortLastSig = '';
              renderPortsTabView(x, y, b, true);
            });
            sec.appendChild(toggleBtn);

            if (portPickerExpanded) {
              const box = document.createElement('div');
              box.className = 'port-picker-box';
              for (const c of otherCats) {
                const wrap = document.createElement('div');
                const t = document.createElement('div');
                t.className = 'port-picker-cat';
                t.textContent = c.title;
                wrap.appendChild(t);
                const r = document.createElement('div');
                r.className = 'port-chip-row';
                c.keys.forEach(k => r.appendChild(makeChip(k)));
                wrap.appendChild(r);
                box.appendChild(wrap);
              }
              sec.appendChild(box);
            }
          }
          drawer.appendChild(sec);
        }
      }

      function renderPortCrossDiagram(x, y, b, ports, hintText) {
        const gridEl = document.getElementById('portsCrossGrid');
        if (!gridEl) return;
        const hintEl = document.getElementById('portsPaneHint');
        if (hintEl && hintText) hintEl.textContent = hintText;

        gridEl.innerHTML = '';
        const meta = PORT_MACHINE_META[b.type] || { icon: '⚙️', name: b.type, sub: '4向接口' };

        const center = document.createElement('div');
        center.className = 'port-center-card';
        center.innerHTML = `
          <div class="port-center-icon">${meta.icon}</div>
          <div class="port-center-name">${meta.name}</div>
          <div class="port-center-sub">(${x + 1}, ${y + 1}) · ${meta.sub}</div>
        `;
        gridEl.appendChild(center);

        const dirNames = ['上', '右', '下', '左'];
        for (let d = 0; d < 4; d++) {
          const p = ports[d];
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `port-node dir-${d}` + (p.cls ? ` ${p.cls}` : '') + (p.selected ? ' is-selected' : '');
          if (p.style) btn.style.cssText = p.style;
          if (p.title) btn.title = p.title;
          btn.innerHTML = `
            <div class="port-node-top">
              <span style="color:#93a4c3;">${dirNames[d]}</span>
              <span class="port-node-arrow">${p.arrow}</span>
            </div>
            <div class="port-node-role" ${p.roleStyle ? `style="${p.roleStyle}"` : ''}>${p.role}</div>
            ${p.filterBadge || ''}
            <div class="port-node-nb">${p.nb}</div>
          `;
          btn.addEventListener('click', p.onClick);
          gridEl.appendChild(btn);
        }
      }

      function renderPortsTabView(x, y, b, force = false) {
        if (!b) return;
        if (force) storagePortLastSig = '';
        if (isThermalChamber(b.type)) renderSmelterPortBar(x, y, b);
        else if (b.type === 'chamber_ext') renderChamberExtPortBar(x, y, b);
        else if (isTank(b.type) || b.type === 'tank_ext') renderTankPortBar(x, y, b);
        else if (b.type === 'gas_sep') renderGasSepPortBar(x, y, b);
        else if (b.type === 'electrolyzer') renderElectrolyzerPortBar(x, y, b);
        else if (b.type === 'storage') renderStoragePortBar(x, y, b);
        else if (isPipeType(b.type)) renderPipePortBar(x, y, b);
        else if (b.type === 'heat_pipe') renderHeatPipePortBar(x, y, b);
        else if (b.type === 'heat_exchanger') renderHeatExchangerPortBar(x, y, b);
      }

      function renderChamberPortBarCommon(x, y, b, isExt) {
        if (!document.getElementById('portsCrossGrid')) return;
        const forced = getMachineForcedInMask(x, y, true);
        const heatMask = getHeatPortLockedMask(x, y);
        let connMask = 0;
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          if (inBounds(nx, ny) && grid[ny][nx] && (isThermalChamber(grid[ny][nx].type) || grid[ny][nx].type === 'chamber_ext')) {
            connMask |= (1 << d);
          }
        }
        const hostInfo = isExt ? getChamberHost(x, y) : { b };
        const isFurn = isExt ? !!(hostInfo && hostInfo.b && hostInfo.b.type === 'furnace') : (b.type === 'furnace');
        const cm = b.closedMask || 0;
        const sm = getChamberSolidOutMask(b);
        const gm = getChamberGasOutMask(b);
        const fm = isFurn ? getChamberFuelInMask(b) : 0;

        let defaultDir = 0;
        for (let d = 0; d < 4; d++) { if (((connMask | heatMask) & (1 << d)) === 0) { defaultDir = d; break; } }
        let selDir = ensureSelectedPortDir(x, y, defaultDir);
        if (((connMask | heatMask) & (1 << selDir)) !== 0) { selDir = defaultDir; selectedPortDir = selDir; }

        const pfSig = JSON.stringify(b.portFilters || {});
        const sig = `${isExt ? 'CE' : 'SM'}:${x},${y}:${forced}:${connMask}:${heatMask}:${cm}:${sm}:${gm}:${fm}:${selDir}:${portPickerExpanded}:${pfSig}`;
        if (sig === storagePortLastSig) return;
        storagePortLastSig = sig;

        const ports = [];
        for (let d = 0; d < 4; d++) {
          const isConn = (connMask & (1 << d)) !== 0;
          const isHeat = !isConn && ((heatMask & (1 << d)) !== 0);
          if (isHeat) {
            ports.push({
              arrow: getPortDirArrow(d, 'bi'),
              role: '🔥导热',
              cls: 'is-conn',
              style: 'background:rgba(249,115,22,0.20);border-color:#fb923c;',
              roleStyle: 'background:rgba(249,115,22,0.34);color:#ffedd5;',
              selected: false,
              filterBadge: '',
              nb: getNeighborPortTag(x, y, d),
              title: '已连接导热管/换热器，此接口固定为导热（仅双向传热）',
              onClick: () => { ensureAudio(); showToast('已连接导热管/换热器，此接口固定为导热（仅传热，不区分输入输出）'); }
            });
            continue;
          }
          const isClosed = !isConn && ((cm & (1 << d)) !== 0);
          const isFuel = isFurn && !isConn && !isClosed && ((fm & (1 << d)) !== 0);
          const isForced = !isConn && !isClosed && !isFuel && ((forced & (1 << d)) !== 0);
          const isSolid = !isConn && !isClosed && !isFuel && !isForced && ((sm & (1 << d)) !== 0);
          const isGas = !isConn && !isClosed && !isFuel && !isForced && ((gm & (1 << d)) !== 0);
          const mode = isConn ? 'bi' : isClosed ? 'closed' : (isSolid || isGas) ? 'out' : 'in';
          const role = isConn ? '连通' : isClosed ? '关' : isFuel ? '🔥燃入' : isForced ? '入🔒' : isSolid ? '固出' : isGas ? '流出' : '入';
          const cls = isConn ? 'is-conn' : isClosed ? 'is-closed' : isForced ? 'is-locked' : isSolid ? 'is-out' : '';
          let style = '';
          let roleStyle = '';
          if (isGas) {
            style = 'background:rgba(167,139,250,0.16);border-color:#a78bfa;';
            roleStyle = 'background:rgba(167,139,250,0.28);color:#e9d5ff;';
          } else if (isFuel) {
            style = 'background:rgba(249,115,22,0.18);border-color:#fb923c;';
            roleStyle = 'background:rgba(249,115,22,0.3);color:#ffedd5;';
          }
          ports.push({
            arrow: getPortDirArrow(d, mode),
            role,
            cls,
            style,
            roleStyle,
            selected: !isConn && d === selDir,
            filterBadge: (isSolid || isGas) ? buildPortFilterBadgeHTML(b, d) : '',
            nb: getNeighborPortTag(x, y, d),
            title: isConn ? '内部连通壁' : '点击选中该方向，在下方配置角色与多选过滤',
            onClick: () => {
              ensureAudio();
              if (isConn) { showToast('内部连通壁，共享腔室物质与热量'); return; }
              selectedPortDir = d;
              portPickerExpanded = false;
              storagePortLastSig = '';
              sfxRotate();
              renderChamberPortBarCommon(x, y, b, isExt);
            }
          });
        }
        renderPortCrossDiagram(x, y, b, ports, '点击方向选中接口，在下方自由多开固出/流出并配置多选白名单');

        if (((connMask | heatMask) & (1 << selDir)) !== 0) {
          hidePortConfigDrawer();
        } else {
          const isClosed = (cm & (1 << selDir)) !== 0;
          const isFuel = isFurn && !isClosed && ((fm & (1 << selDir)) !== 0);
          const isForced = !isClosed && !isFuel && ((forced & (1 << selDir)) !== 0);
          const isSolid = !isClosed && !isFuel && !isForced && ((sm & (1 << selDir)) !== 0);
          const isGas = !isClosed && !isFuel && !isForced && ((gm & (1 << selDir)) !== 0);
          const isAutoIn = !isClosed && !isFuel && !isSolid && !isGas;
          const roles = [
            { label: isForced ? '入🔒' : '自动进', active: isAutoIn, onSelect: () => setChamberPortRole(b, selDir, 'in') },
            { label: '固出', active: isSolid, activeCls: 'role-solid', disabled: isForced, title: isForced ? '外部传送带/机器正朝此面输入，无法设为输出' : '固体输出口（可同块多开）', onSelect: () => setChamberPortRole(b, selDir, 'solid') },
            { label: '流/气出', active: isGas, activeCls: 'role-gas', disabled: isForced, title: isForced ? '外部正朝此面输入' : '液体/气体输出口（可同块多开）', onSelect: () => setChamberPortRole(b, selDir, 'gas') }
          ];
          if (isFurn) {
            roles.push({ label: '🔥燃入', active: isFuel, activeCls: 'role-fuel', title: '独立燃料注入口（仅烧燃料，不参与腔内反应）', onSelect: () => setChamberPortRole(b, selDir, 'fuel') });
          }
          roles.push({ label: '关闭', active: isClosed, activeCls: 'role-closed', onSelect: () => setChamberPortRole(b, selDir, 'closed') });
          renderPortConfigDrawer(x, y, b, selDir, {
            roles,
            filterScope: isSolid ? 'solid' : isGas ? 'fluid' : null
          });
        }
      }

      function renderSmelterPortBar(x, y, b) {
        renderChamberPortBarCommon(x, y, b, false);
      }

      function renderChamberExtPortBar(x, y, b) {
        renderChamberPortBarCommon(x, y, b, true);
      }

      function renderTankPortBar(x, y, b) {
        if (!document.getElementById('portsCrossGrid')) return;
        const tm = b.topPortMask || 0;
        const cm = b.closedMask || 0;
        const heatMask = getHeatPortLockedMask(x, y);
        let connMask = 0;
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          const nb = inBounds(nx, ny) ? grid[ny][nx] : null;
          if (nb && (isTank(nb.type) || nb.type === 'tank_ext') && (b.type === 'tank_ext' || nb.type === 'tank_ext')) {
            connMask |= (1 << d);
          }
        }
        let defaultDir = 0;
        for (let d = 0; d < 4; d++) { if (((connMask | heatMask) & (1 << d)) === 0) { defaultDir = d; break; } }
        let selDir = ensureSelectedPortDir(x, y, defaultDir);
        if (((connMask | heatMask) & (1 << selDir)) !== 0) { selDir = defaultDir; selectedPortDir = selDir; }

        const pfSig = JSON.stringify(b.portFilters || {});
        const sig = `TK:${x},${y}:${tm}:${cm}:${connMask}:${heatMask}:${selDir}:${portPickerExpanded}:${pfSig}`;
        if (sig === storagePortLastSig) return;
        storagePortLastSig = sig;

        const ports = [];
        for (let d = 0; d < 4; d++) {
          const isInternal = (connMask & (1 << d)) !== 0;
          if (isInternal) {
            ports.push({
              arrow: getPortDirArrow(d, 'bi'),
              role: '连通',
              cls: 'is-conn',
              style: '',
              roleStyle: '',
              nb: getNeighborPortTag(x, y, d),
              title: '内部与相邻储罐模块直接贯通',
              onClick: () => { showToast('内部连通壁，与主储罐共享容积与压力'); }
            });
            continue;
          }
          if ((heatMask & (1 << d)) !== 0) {
            ports.push({
              arrow: getPortDirArrow(d, 'bi'),
              role: '🔥导热',
              cls: 'is-conn',
              style: 'background:rgba(249,115,22,0.20);border-color:#fb923c;',
              roleStyle: 'background:rgba(249,115,22,0.34);color:#ffedd5;',
              selected: false,
              filterBadge: '',
              nb: getNeighborPortTag(x, y, d),
              title: '已连接导热管/换热器，此接口固定为导热（仅双向传热）',
              onClick: () => { ensureAudio(); showToast('已连接导热管/换热器，此接口固定为导热（仅传热，不区分输入输出）'); }
            });
            continue;
          }
          const isClosed = (cm & (1 << d)) !== 0;
          const isTop = !isClosed && (tm & (1 << d)) !== 0;
          const mode = isClosed ? 'closed' : 'bi';
          const role = isClosed ? '关' : isTop ? '顶口' : '底口';
          const cls = isClosed ? 'is-closed' : isTop ? 'is-out' : '';
          const style = isTop ? 'background:rgba(56,189,248,0.16);border-color:#38bdf8;' : '';
          const roleStyle = isTop ? 'background:rgba(56,189,248,0.28);color:#e0f2fe;' : '';
          ports.push({
            arrow: getPortDirArrow(d, mode),
            role,
            cls,
            style,
            roleStyle,
            selected: d === selDir,
            filterBadge: !isClosed ? buildPortFilterBadgeHTML(b, d) : '',
            nb: getNeighborPortTag(x, y, d),
            title: '点击选中该方向，在下方配置顶/底口及输出白名单',
            onClick: () => {
              ensureAudio();
              selectedPortDir = d;
              portPickerExpanded = false;
              storagePortLastSig = '';
              sfxRotate();
              renderTankPortBar(x, y, b);
            }
          });
        }
        renderPortCrossDiagram(x, y, b, ports, '点击方向选中接口，在下方切换底口/顶口/关，并配置多选输出白名单');

        if (((connMask | heatMask) & (1 << selDir)) !== 0) {
          hidePortConfigDrawer();
        } else {
          const isClosed = (cm & (1 << selDir)) !== 0;
          const isTop = !isClosed && (tm & (1 << selDir)) !== 0;
          const isBot = !isClosed && !isTop;
          const bit = 1 << selDir;
          renderPortConfigDrawer(x, y, b, selDir, {
            roles: [
              { label: '底口 (下层)', active: isBot, onSelect: () => { b.closedMask = (b.closedMask || 0) & ~bit; b.topPortMask = (b.topPortMask || 0) & ~bit; } },
              { label: '顶口 (上层)', active: isTop, onSelect: () => { b.closedMask = (b.closedMask || 0) & ~bit; b.topPortMask = (b.topPortMask || 0) | bit; setPortFilterList(b, selDir, getPortFilterList(b, selDir).filter(k => !!FLUIDS[k])); } },
              { label: '关闭', active: isClosed, activeCls: 'role-closed', onSelect: () => { b.topPortMask = (b.topPortMask || 0) & ~bit; b.closedMask = (b.closedMask || 0) | bit; setPortFilterList(b, selDir, []); } }
            ],
            filterScope: isClosed ? null : isTop ? 'fluid' : 'tank_bottom'
          });
        }
      }

      function renderGasSepPortBar(x, y, b) {
        if (!document.getElementById('portsCrossGrid')) return;
        const forced = getMachineForcedInMask(x, y, true);
        const outMask = getGasSepOutMask(b);
        const cm = b.closedMask || 0;
        const heatMask = getHeatPortLockedMask(x, y);
        const selDir = ensureSelectedPortDir(x, y, 0);
        const pfSig = JSON.stringify(b.portFilters || {});
        const sig = `GS:${x},${y}:${forced}:${heatMask}:${cm}:${outMask}:${pfSig}:${selDir}:${portPickerExpanded ? 1 : 0}`;
        if (sig === storagePortLastSig) return;
        storagePortLastSig = sig;

        const ports = [];
        for (let d = 0; d < 4; d++) {
          if ((heatMask & (1 << d)) !== 0) {
            ports.push({
              arrow: getPortDirArrow(d, 'bi'), role: '🔥导热', cls: 'is-conn',
              style: 'background:rgba(249,115,22,0.20);border-color:#fb923c;',
              roleStyle: 'background:rgba(249,115,22,0.34);color:#ffedd5;',
              nb: getNeighborPortTag(x, y, d), selected: selDir === d,
              title: '已连接导热管/换热器，固定为导热接口',
              onClick: () => { ensureAudio(); showToast('已连接导热管/换热器，此接口固定为导热'); }
            });
            continue;
          }
          const isClosed = (cm & (1 << d)) !== 0;
          const isForced = !isClosed && (forced & (1 << d)) !== 0;
          const isOut = !isClosed && !isForced && (outMask & (1 << d)) !== 0;
          const flt = isOut ? getPortFilterList(b, d).filter(k => FLUIDS[k]?.kind === 'gas') : [];
          const mode = isClosed ? 'closed' : isOut ? 'out' : 'in';
          const role = isClosed ? '关' : isForced ? '进气🔒' : isOut ? (flt.length > 0 ? '滤气出' : '余气出') : '进气';
          const cls = isClosed ? 'is-closed' : isForced ? 'is-locked' : isOut ? 'is-out' : '';
          const style = isOut && flt.length > 0 ? 'background:rgba(167,139,250,0.18);border-color:#a78bfa;' : '';
          const roleStyle = isOut && flt.length > 0 ? 'background:rgba(167,139,250,0.3);color:#e9d5ff;' : '';
          ports.push({
            arrow: getPortDirArrow(d, mode),
            role,
            cls,
            style,
            roleStyle,
            filterBadge: isOut ? buildPortFilterBadgeHTML(b, d) : '',
            nb: getNeighborPortTag(x, y, d),
            selected: selDir === d,
            title: '点击选择此方向，并在下方配置进气 / 出气及气体白名单过滤',
            onClick: () => {
              ensureAudio();
              selectedPortDir = d;
              portPickerExpanded = false;
              storagePortLastSig = '';
              renderGasSepPortBar(x, y, b);
            }
          });
        }
        renderPortCrossDiagram(x, y, b, ports, '仅允许气体出入：点击任意方向设为进气、出气（可设气体白名单）或关闭');

        if ((heatMask & (1 << selDir)) !== 0) {
          hidePortConfigDrawer();
        } else {
          const isClosed = (cm & (1 << selDir)) !== 0;
          const isForced = !isClosed && (forced & (1 << selDir)) !== 0;
          const isOut = !isClosed && !isForced && (outMask & (1 << selDir)) !== 0;
          const isIn = !isClosed && !isOut;
          const syncLegacyDirs = () => {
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
          };
          renderPortConfigDrawer(x, y, b, selDir, {
            roles: [
              {
                label: isForced ? '进气🔒' : '进气',
                active: isIn,
                onSelect: () => {
                  b.closedMask = (b.closedMask || 0) & ~(1 << selDir);
                  b.outMask = getGasSepOutMask(b) & ~(1 << selDir);
                  setPortFilterList(b, selDir, []);
                  syncLegacyDirs();
                }
              },
              {
                label: '出气',
                active: isOut,
                activeCls: 'is-out',
                disabled: isForced,
                title: isForced ? '上游管路正朝此方向供气，已锁定为进气' : '设为此方向出气，并可在下方选择允许通过的气体',
                onSelect: () => {
                  b.closedMask = (b.closedMask || 0) & ~(1 << selDir);
                  b.outMask = getGasSepOutMask(b) | (1 << selDir);
                  syncLegacyDirs();
                }
              },
              {
                label: '关',
                active: isClosed,
                activeCls: 'is-closed',
                onSelect: () => {
                  b.closedMask = (b.closedMask || 0) | (1 << selDir);
                  b.outMask = getGasSepOutMask(b) & ~(1 << selDir);
                  setPortFilterList(b, selDir, []);
                  syncLegacyDirs();
                }
              }
            ],
            filterScope: isOut ? 'gas' : null
          });
        }
      }

      function renderElectrolyzerPortBar(x, y, b) {
        if (!document.getElementById('portsCrossGrid')) return;
        hidePortConfigDrawer();
        const forced = getMachineForcedInMask(x, y, true);
        const hDir = typeof b.h2OutDir === 'number' ? b.h2OutDir : b.dir;
        const oDir = typeof b.o2OutDir === 'number' ? b.o2OutDir : ((b.dir + 1) % 4);
        const cm = b.closedMask || 0;
        const heatMask = getHeatPortLockedMask(x, y);
        const sig = `EL:${x},${y}:${forced}:${heatMask}:${cm}:${hDir}:${oDir}`;
        if (sig === storagePortLastSig) return;
        storagePortLastSig = sig;

        const ports = [];
        for (let d = 0; d < 4; d++) {
          if ((heatMask & (1 << d)) !== 0) {
            ports.push({
              arrow: getPortDirArrow(d, 'bi'), role: '🔥导热', cls: 'is-conn',
              style: 'background:rgba(249,115,22,0.20);border-color:#fb923c;',
              roleStyle: 'background:rgba(249,115,22,0.34);color:#ffedd5;',
              nb: getNeighborPortTag(x, y, d), title: '已连接导热管/换热器，固定为导热接口',
              onClick: () => { ensureAudio(); showToast('已连接导热管/换热器，此接口固定为导热'); }
            });
            continue;
          }
          const isClosed = (cm & (1 << d)) !== 0;
          const isForced = !isClosed && (forced & (1 << d)) !== 0;
          const isH2 = !isClosed && !isForced && d === hDir;
          const isO2 = !isClosed && !isForced && d === oDir;
          const mode = isClosed ? 'closed' : (isH2 || isO2) ? 'out' : 'in';
          const role = isClosed ? '关' : isForced ? '入🔒' : isH2 ? 'H₂出' : isO2 ? 'O₂出' : '水入';
          const cls = isClosed ? 'is-closed' : isForced ? 'is-locked' : (isH2 || isO2) ? 'is-out' : '';
          let style = '';
          let roleStyle = '';
          if (isH2) {
            style = 'background:rgba(244,114,182,0.18);border-color:#f472b6;';
            roleStyle = 'background:rgba(244,114,182,0.28);color:#fbcfe8;';
          } else if (isO2) {
            style = 'background:rgba(34,211,238,0.18);border-color:#22d3ee;';
            roleStyle = 'background:rgba(34,211,238,0.28);color:#cffafe;';
          }
          ports.push({
            arrow: getPortDirArrow(d, mode),
            role,
            cls,
            style,
            roleStyle,
            nb: getNeighborPortTag(x, y, d),
            title: '点击切换：水入 → H₂出 → O₂出 → 关',
            onClick: () => {
              ensureAudio();
              if (isForced) {
                b.closedMask = (b.closedMask || 0) | (1 << d);
                if (b.h2OutDir === d) b.h2OutDir = -1;
                if (b.o2OutDir === d) b.o2OutDir = -1;
              } else if (isClosed) {
                b.closedMask = (b.closedMask || 0) & ~(1 << d);
              } else if (!isH2 && !isO2) {
                b.h2OutDir = d;
                if (b.o2OutDir === d) b.o2OutDir = -1;
              } else if (isH2) {
                b.h2OutDir = -1;
                b.o2OutDir = d;
              } else {
                b.o2OutDir = -1;
                b.closedMask = (b.closedMask || 0) | (1 << d);
              }
              storagePortLastSig = '';
              sfxRotate();
              saveGame();
              renderElectrolyzerPortBar(x, y, b);
              render();
            }
          });
        }
        renderPortCrossDiagram(x, y, b, ports, '点击方向节点切换：水入 → H₂出 → O₂出 → 关');
      }

      function renderBeltItemBox(b) {
        const invBox = document.getElementById('storageInvBox');
        if (!invBox) return;
        const m = b.item ? getBeltItemMetrics(b.item) : null;
        const ev = b.item ? evalSolidEntity(b.item) : null;
        const sig = m ? `${b.item.type}:${ev ? ev.fullName : ''}:${Math.round(m.massG)}:${Math.round(m.temp / 5)}` : 'EMPTY';
        if (sig === beltItemLastSig) return;
        beltItemLastSig = sig;

        if (!m) {
          invBox.innerHTML = `<div style="text-align:center;color:#93a4c3;font-size:11px;padding:6px 0;">传送带上当前无物品</div>`;
          return;
        }

        invBox.innerHTML = '';
        const row = document.createElement('div');
        row.className = 'storage-inv-row';

        const main = document.createElement('div');
        main.className = 'storage-inv-main';
        const tagTxt = ev ? formatEntityTags(ev.tags) : '';
        const nameChip = (b.item.mat && ev)
          ? `<span style="display:inline-flex;align-items:center;gap:4px;"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${ev.color};border:1px solid ${ev.stroke};"></span><strong style="color:#e2e8f0;">${ev.fullName}</strong><span style="color:#94a3b8;font-size:10px;">(${ev.formula})</span></span>`
          : itemChipHtml(b.item.type);
        const propLine = ev
          ? `熔点 <strong style="color:#fbbf24;">${ev.meltC}°C</strong> · 强度 <strong style="color:#38bdf8;">${ev.strength}</strong>${tagTxt ? ` · <span style="color:#a78bfa;">${tagTxt}</span>` : ''}`
          : '';
        main.innerHTML = `
          <div style="display:flex;flex-direction:column;gap:2px;min-width:0;">
            <span>${nameChip} <strong style="color:#34d399;margin-left:4px;">${formatMass(m.massG)}</strong> <span style="color:${m.state.color};font-size:10px;border:1px solid rgba(148,163,184,0.3);border-radius:4px;padding:0 4px;margin-left:3px;">${m.state.name}</span></span>
            <span style="font-size:11px;color:#93a4c3;">温度 <strong style="color:${tempColor(m.temp)};">${formatTemp(m.temp)}</strong> · 体积 <strong style="color:#a78bfa;">${formatVolume(m.volCm3)}</strong> · ρ${m.density}g/cm³</span>
            ${propLine ? `<span style="font-size:11px;color:#93a4c3;">${propLine}</span>` : ''}
          </div>
        `;

        const delBtn = document.createElement('button');
        delBtn.className = 'inv-del-btn';
        delBtn.textContent = '🗑️ 删除物品';
        delBtn.addEventListener('click', () => {
          ensureAudio();
          if (!b.item) return;
          const nm = ITEMS[b.item.type] ? ITEMS[b.item.type].name : b.item.type;
          b.item = null;
          beltItemLastSig = '';
          sfxDemolish();
          saveGame();
          updateInspectorStatusOnly();
          render();
          showToast(`已删除传送带上的 ${nm}`);
        });
        main.appendChild(delBtn);

        row.appendChild(main);
        invBox.appendChild(row);
      }

      function renderStoragePortBar(x, y, b) {
        if (!document.getElementById('portsCrossGrid')) return;
        const forced = getStorageForcedInputMask(x, y);
        const heatMask = getHeatPortLockedMask(x, y);
        const cm = b.closedMask || 0;
        const effOut = getEffectiveStorageOutMask(x, y, b);
        let defaultDir = b.dir & 3;
        if ((heatMask & (1 << defaultDir)) !== 0) {
          for (let d = 0; d < 4; d++) { if ((heatMask & (1 << d)) === 0) { defaultDir = d; break; } }
        }
        let selDir = ensureSelectedPortDir(x, y, defaultDir);
        if ((heatMask & (1 << selDir)) !== 0) { selDir = defaultDir; selectedPortDir = selDir; }
        const pfSig = JSON.stringify(b.portFilters || {});
        const sig = `ST:${x},${y}:${forced}:${heatMask}:${cm}:${effOut}:${selDir}:${portPickerExpanded}:${pfSig}`;
        if (sig === storagePortLastSig) return;
        storagePortLastSig = sig;

        const ports = [];
        for (let d = 0; d < 4; d++) {
          if ((heatMask & (1 << d)) !== 0) {
            ports.push({
              arrow: getPortDirArrow(d, 'bi'), role: '🔥导热', cls: 'is-conn',
              style: 'background:rgba(249,115,22,0.20);border-color:#fb923c;',
              roleStyle: 'background:rgba(249,115,22,0.34);color:#ffedd5;',
              selected: false, filterBadge: '', nb: getNeighborPortTag(x, y, d),
              title: '已连接导热管/换热器，固定为导热接口',
              onClick: () => { ensureAudio(); showToast('已连接导热管/换热器，此接口固定为导热'); }
            });
            continue;
          }
          const isClosed = (cm & (1 << d)) !== 0;
          const isForcedIn = !isClosed && (forced & (1 << d)) !== 0;
          const isOut = !isClosed && (effOut & (1 << d)) !== 0;
          const mode = isClosed ? 'closed' : isOut ? 'out' : 'in';
          const role = isClosed ? '关' : isForcedIn ? '入🔒' : isOut ? '出' : '入';
          const cls = isClosed ? 'is-closed' : isForcedIn ? 'is-locked' : isOut ? 'is-out' : '';
          ports.push({
            arrow: getPortDirArrow(d, mode),
            role,
            cls,
            style: '',
            roleStyle: '',
            selected: d === selDir,
            filterBadge: isOut ? buildPortFilterBadgeHTML(b, d) : '',
            nb: getNeighborPortTag(x, y, d),
            title: '点击选中该方向，在下方配置输入/输出及多选白名单',
            onClick: () => {
              ensureAudio();
              selectedPortDir = d;
              portPickerExpanded = false;
              storagePortLastSig = '';
              sfxRotate();
              renderStoragePortBar(x, y, b);
            }
          });
        }
        renderPortCrossDiagram(x, y, b, ports, '点击方向选中接口，在下方切换输入/输出/关，并为输出口配置多选白名单');

        const isClosed = (cm & (1 << selDir)) !== 0;
        const isForcedIn = !isClosed && (forced & (1 << selDir)) !== 0;
        const isOut = !isClosed && (effOut & (1 << selDir)) !== 0;
        const isIn = !isClosed && !isOut;
        const bit = 1 << selDir;
        const curMask = typeof b.outMask === 'number' ? b.outMask : (1 << (b.dir & 3));
        renderPortConfigDrawer(x, y, b, selDir, {
          roles: [
            { label: isForcedIn ? '输入🔒' : '输入', active: isIn, onSelect: () => { b.closedMask = (b.closedMask || 0) & ~bit; b.outMask = curMask & ~bit; setPortFilterList(b, selDir, []); } },
            { label: '输出', active: isOut, activeCls: 'role-solid', disabled: isForcedIn, title: isForcedIn ? '外部传入方向已锁定，无法设为输出' : '固体输出口', onSelect: () => { b.closedMask = (b.closedMask || 0) & ~bit; b.outMask = curMask | bit; } },
            { label: '关闭', active: isClosed, activeCls: 'role-closed', onSelect: () => { b.outMask = curMask & ~bit; b.closedMask = (b.closedMask || 0) | bit; setPortFilterList(b, selDir, []); } }
          ],
          filterScope: isOut ? 'solid' : null
        });
      }

      function renderPipePortBar(x, y, b) {
        if (!document.getElementById('portsCrossGrid')) return;
        hidePortConfigDrawer();
        const cm = b.closedMask || 0;
        let nbSig = '';
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          const res = inBounds(nx, ny) ? resolveThroughBridge(nx, ny, d) : null;
          const nb = res ? res.b : null;
          const brCnt = res && res.bridges ? res.bridges.length : 0;
          nbSig += nb ? `${brCnt}:${nb.type}:${isPortClosed(nb, (d + 2) % 4) ? 1 : 0},` : (isHub(nx, ny) ? 'H,' : '0,');
        }
        const heatMask = getHeatPortLockedMask(x, y);
        const sig = `PP:${x},${y}:${cm}:${heatMask}:${nbSig}`;
        if (sig === storagePortLastSig) return;
        storagePortLastSig = sig;

        const ports = [];
        for (let d = 0; d < 4; d++) {
          if ((heatMask & (1 << d)) !== 0) {
            ports.push({
              arrow: getPortDirArrow(d, 'bi'), role: '🔥导热', cls: 'is-conn',
              style: 'background:rgba(249,115,22,0.20);border-color:#fb923c;',
              roleStyle: 'background:rgba(249,115,22,0.34);color:#ffedd5;',
              nb: getNeighborPortTag(x, y, d), title: '已连接导热管/换热器，固定为导热接口（仅传热不传流体）',
              onClick: () => { ensureAudio(); showToast('已连接导热管/换热器，此接口固定为导热（仅传热不传流体）'); }
            });
            continue;
          }
          const nx = x + DX[d], ny = y + DY[d];
          const res = inBounds(nx, ny) ? resolveThroughBridge(nx, ny, d) : null;
          const nb = res ? res.b : null;
          const viaBridge = !!(res && res.bridges && res.bridges.length > 0);
          const opp = (d + 2) % 4;
          const selfClosed = isPortClosed(b, d);
          const samePipeNb = !!(nb && isPipeType(nb.type) && getPressureTier(nb.type) === getPressureTier(b.type));
          const nbClosed = samePipeNb && isPortClosed(nb, opp);
          const isAnyClosed = selfClosed || nbClosed;
          const mode = isAnyClosed ? 'closed' : 'bi';
          const role = selfClosed ? '已断开' : nbClosed ? '邻侧断开' : '连通';
          const cls = isAnyClosed ? 'is-closed' : 'is-conn';
          const nbTag = viaBridge && nb ? `跨桥→${PORT_NB_SHORT[nb.type] || nb.type}` : getNeighborPortTag(x, y, d);
          ports.push({
            arrow: getPortDirArrow(d, mode),
            role,
            cls,
            style: '',
            roleStyle: '',
            nb: nbTag,
            title: isAnyClosed ? '点击打通此方向连接（可与相邻/跨桥管道连通）' : '点击封堵此方向（可与相邻管道独立平行）',
            onClick: () => {
              ensureAudio();
              if (selfClosed || nbClosed) {
                b.closedMask = (b.closedMask || 0) & ~(1 << d);
                if (samePipeNb) {
                  nb.closedMask = (nb.closedMask || 0) & ~(1 << opp);
                }
              } else {
                b.closedMask = (b.closedMask || 0) | (1 << d);
              }
              storagePortLastSig = '';
              sfxRotate();
              saveGame();
              renderPipePortBar(x, y, b);
              render();
            }
          });
        }
        renderPortCrossDiagram(x, y, b, ports, '点击方向节点切换：连通(⇄) ↔ 断开(✕)，轻松隔离平行管道');
      }

      function renderHeatPipePortBar(x, y, b) {
        if (!document.getElementById('portsCrossGrid')) return;
        hidePortConfigDrawer();
        const cm = b.closedMask || 0;
        let nbSig = '';
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          const res = inBounds(nx, ny) ? resolveThroughBridge(nx, ny, d) : null;
          const nb = res ? res.b : null;
          const brCnt = res && res.bridges ? res.bridges.length : 0;
          nbSig += nb ? `${brCnt}:${nb.type}:${isPortClosed(nb, (d + 2) % 4) ? 1 : 0},` : (isHub(nx, ny) ? 'H,' : '0,');
        }
        const sig = `HP:${x},${y}:${cm}:${nbSig}`;
        if (sig === storagePortLastSig) return;
        storagePortLastSig = sig;

        const ports = [];
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          const res = inBounds(nx, ny) ? resolveThroughBridge(nx, ny, d) : null;
          const nb = res ? res.b : null;
          const viaBridge = !!(res && res.bridges && res.bridges.length > 0);
          const opp = (d + 2) % 4;
          const selfClosed = isPortClosed(b, d);
          const nbClosed = !!(nb && nb.type === 'heat_pipe' && isPortClosed(nb, opp));
          const isAnyClosed = selfClosed || nbClosed;
          const isCompatible = !!(nb && canHeatConductTarget(nb.type));
          const isIncompatibleNb = !!(nb && !isCompatible);
          const mode = isAnyClosed ? 'closed' : 'bi';
          const role = selfClosed ? '已断开' : nbClosed ? '邻侧断开' : isCompatible ? '🔥导热' : isIncompatibleNb ? '不导热' : '待接';
          const cls = isAnyClosed ? 'is-closed' : isCompatible ? 'is-conn' : '';
          const style = isAnyClosed ? '' : isCompatible
            ? 'background:rgba(249,115,22,0.18);border-color:#fb923c;'
            : isIncompatibleNb
              ? 'background:rgba(100,116,139,0.14);border-color:rgba(148,163,184,0.45);'
              : '';
          const roleStyle = isAnyClosed ? '' : isCompatible
            ? 'background:rgba(249,115,22,0.32);color:#ffedd5;'
            : isIncompatibleNb
              ? 'background:rgba(100,116,139,0.28);color:#cbd5e1;'
              : 'background:rgba(148,163,184,0.18);color:#94a3b8;';
          const nbTag = viaBridge && nb ? `跨桥→${PORT_NB_SHORT[nb.type] || nb.type}` : getNeighborPortTag(x, y, d);
          const title = isAnyClosed
            ? '点击打通此方向导热连接'
            : isCompatible
              ? '已建立热传导连接，点击可断开此方向（可隔离平行导热管）'
              : isIncompatibleNb
                ? '相邻设备不支持直接导热（端口未封堵，点击可手动断开）'
                : '端口开放，等待连接支持导热的设施（点击可断开）';
          ports.push({
            arrow: getPortDirArrow(d, mode),
            role,
            cls,
            style,
            roleStyle,
            nb: nbTag,
            title,
            onClick: () => {
              ensureAudio();
              if (selfClosed || nbClosed) {
                b.closedMask = (b.closedMask || 0) & ~(1 << d);
                if (nb && nb.type === 'heat_pipe') nb.closedMask = (nb.closedMask || 0) & ~(1 << opp);
              } else {
                b.closedMask = (b.closedMask || 0) | (1 << d);
              }
              storagePortLastSig = '';
              sfxRotate();
              saveGame();
              renderHeatPipePortBar(x, y, b);
              render();
            }
          });
        }
        renderPortCrossDiagram(x, y, b, ports, '导热管不区分输入输出：点击方向切换 导热(⇄) ↔ 断开(✕)，热量始终由高温向低温传导');
      }

      function renderHeatExchangerPortBar(x, y, b) {
        if (!document.getElementById('portsCrossGrid')) return;
        hidePortConfigDrawer();
        let nbSig = '';
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          const res = inBounds(nx, ny) ? resolveThroughBridge(nx, ny, d) : null;
          const nb = res ? res.b : null;
          const opp = (d + 2) % 4;
          const nbC = nb && (nb.type === 'heat_pipe' || nb.type === 'heat_exchanger') && isPortClosed(nb, opp) ? 1 : 0;
          nbSig += nb ? `${nb.type}:${nbC},` : '0,';
        }
        const sig = `HX:${x},${y}:${b.closedMask || 0}:${b.fluidClosedMask || 0}:${nbSig}`;
        if (sig === storagePortLastSig) return;
        storagePortLastSig = sig;

        const ports = [];
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          const res = inBounds(nx, ny) ? resolveThroughBridge(nx, ny, d) : null;
          const nb = res ? res.b : null;
          const viaBridge = !!(res && res.bridges && res.bridges.length > 0);
          const opp = (d + 2) % 4;
          const selfHeatClosed = isPortClosed(b, d);
          const selfFluidClosed = ((b.fluidClosedMask || 0) & (1 << d)) !== 0;
          const nbClosed = !!(nb && (nb.type === 'heat_pipe' || nb.type === 'heat_exchanger') && isPortClosed(nb, opp));
          const isCompatible = !!(nb && !nbClosed && canHeatConductTarget(nb.type));
          const isIncompatibleNb = !!(nb && !nbClosed && !canHeatConductTarget(nb.type));
          const canFluidNb = !!(nb && !nbClosed && ((isFluidContainer(nb.type) && getPressureTier(nb.type) === 'low') || nb.type === 'heat_exchanger' || nb.type === 'caster' || nb.type === 'bottler' || nb.type === 'pump' || nb.type === 'vent' || nb.type === 'regulator'));

          let role, cls, style, roleStyle, arrow, title;
          if (selfHeatClosed) {
            role = '✕ 已断开';
            cls = 'is-closed';
            style = '';
            roleStyle = '';
            arrow = getPortDirArrow(d, 'closed');
            title = '已断开该方向（不导热也不通流），点击恢复为「导热·通流」';
          } else if (nbClosed) {
            role = '邻侧断开';
            cls = 'is-closed';
            style = '';
            roleStyle = '';
            arrow = getPortDirArrow(d, 'closed');
            title = '相邻设备已断开该方向，点击可切换本侧模式';
          } else if (selfFluidClosed) {
            role = isCompatible ? '🔥仅导热' : isIncompatibleNb ? '仅导热(不兼容)' : '🌬️空气换热';
            cls = isCompatible ? 'is-conn' : '';
            style = isCompatible
              ? 'background:rgba(245,158,11,0.22);border-color:#f59e0b;'
              : 'background:rgba(56,189,248,0.12);border-color:rgba(56,189,248,0.45);';
            roleStyle = isCompatible
              ? 'background:rgba(245,158,11,0.38);color:#fef3c7;'
              : 'background:rgba(56,189,248,0.24);color:#bae6fd;';
            arrow = getPortDirArrow(d, 'bi');
            title = '当前为「仅导热」模式（已断开气/液连通），点击切换为「已断开」';
          } else {
            role = (isCompatible && canFluidNb) ? '🔥导热·通流' : canFluidNb ? '💧通流' : isCompatible ? '🔥导热' : isIncompatibleNb ? '不导热' : '🌬️空气换热';
            cls = (isCompatible || canFluidNb) ? 'is-conn' : '';
            style = (isCompatible && canFluidNb)
              ? 'background:rgba(20,184,166,0.18);border-color:#2dd4bf;'
              : canFluidNb
                ? 'background:rgba(14,165,233,0.18);border-color:#38bdf8;'
                : isCompatible
                  ? 'background:rgba(249,115,22,0.20);border-color:#fb923c;'
                  : isIncompatibleNb
                    ? 'background:rgba(100,116,139,0.14);border-color:rgba(148,163,184,0.45);'
                    : 'background:rgba(56,189,248,0.12);border-color:rgba(56,189,248,0.45);';
            roleStyle = (isCompatible && canFluidNb)
              ? 'background:rgba(20,184,166,0.34);color:#ccfbf1;'
              : canFluidNb
                ? 'background:rgba(14,165,233,0.32);color:#e0f2fe;'
                : isCompatible
                  ? 'background:rgba(249,115,22,0.34);color:#ffedd5;'
                  : isIncompatibleNb
                    ? 'background:rgba(100,116,139,0.28);color:#cbd5e1;'
                    : 'background:rgba(56,189,248,0.24);color:#bae6fd;';
            arrow = getPortDirArrow(d, 'bi');
            title = '当前为「导热·通流」模式，点击切换为「仅导热」（可隔断流体连接）';
          }
          const nbTag = viaBridge && nb ? `跨桥→${PORT_NB_SHORT[nb.type] || nb.type}` : getNeighborPortTag(x, y, d);
          ports.push({
            arrow,
            role,
            cls,
            style,
            roleStyle,
            nb: nbTag,
            title,
            onClick: () => {
              ensureAudio();
              const bit = (1 << d);
              const cm = b.closedMask || 0;
              const fcm = b.fluidClosedMask || 0;
              if (cm & bit) {
                // Closed -> Heat + Fluid open
                b.closedMask = cm & ~bit;
                b.fluidClosedMask = fcm & ~bit;
                showToast(`${DIR_NAMES[d]}侧已切换为「🔥导热·通流」`);
              } else if (fcm & bit) {
                // Heat only -> All closed
                b.closedMask = cm | bit;
                b.fluidClosedMask = fcm | bit;
                showToast(`${DIR_NAMES[d]}侧已断开（不导热·不通流）`);
              } else {
                // Heat + Fluid open -> Heat only
                b.closedMask = cm & ~bit;
                b.fluidClosedMask = fcm | bit;
                showToast(`${DIR_NAMES[d]}侧已切换为「🔥仅导热」（已断开流体连接）`);
              }
              sfxClick();
              saveGame();
              storagePortLastSig = '';
              renderHeatExchangerPortBar(x, y, b);
              render();
            }
          });
        }
        renderPortCrossDiagram(x, y, b, ports, '点击方向循环切换：🔥导热·通流 ↔ 🔥仅导热（隔断流体） ↔ ✕已断开；管内气/液持续与周围空气换热');
      }

      function removeStorageItems(b, itemKey, amount) {
        if (!b || b.type !== 'storage' || amount <= 0) return 0;
        let removed = 0;
        const next = [];
        for (let i = 0; i < b.items.length; i++) {
          if (storageItemKey(b.items[i]) === itemKey && removed < amount) {
            removed++;
          } else {
            next.push(b.items[i]);
          }
        }
        b.items = next;
        if (removed > 0) {
          sfxDemolish();
          saveGame();
          storageLastSig = '';
          updateInspectorStatusOnly();
          const nm = ITEMS[itemKey] ? ITEMS[itemKey].name : itemKey;
          showToast(`已删除 ${nm} ×${removed}`);
        }
        return removed;
      }

      function renderStorageInventoryBox(b) {
        const invBox = document.getElementById('storageInvBox');
        if (!invBox) return;
        const counts = {};
        const tempSums = {};
        for (const it of b.items) {
          const k = storageItemKey(it);
          counts[k] = (counts[k] || 0) + 1;
          tempSums[k] = (tempSums[k] || 0) + storageItemTemp(it);
        }
        const entries = Object.entries(counts).sort((a, c) => c[1] - a[1]);
        const sig = entries.map(([k, v]) => k + ':' + v + ':' + Math.round(tempSums[k] / v / 5)).join('|') + '#' + (storageCustomItemKey || '');
        if (sig === storageLastSig) return;
        storageLastSig = sig;

        if (entries.length === 0) {
          storageCustomItemKey = null;
          invBox.innerHTML = `<div style="text-align:center;color:#93a4c3;font-size:11px;padding:6px 0;">缓存箱内暂无物品</div>`;
          return;
        }

        invBox.innerHTML = '';
        for (const [key, cnt] of entries) {
          const row = document.createElement('div');
          row.className = 'storage-inv-row';

          const main = document.createElement('div');
          main.className = 'storage-inv-main';
          const rowMassG = cnt * ((ITEMS[key] && ITEMS[key].massG) || 0);
          const rowVol = cnt * getItemVolumeCm3(key);
          const avgT = tempSums[key] / cnt;
          const stObj = getMatterState(key, avgT);
          main.innerHTML = `<div style="display:flex;flex-direction:column;gap:1px;min-width:0;"><span>${itemChipHtml(key)} <strong style="color:#e2e8f0;margin-left:3px;">×${cnt}</strong> <span style="color:${stObj.color};font-size:10px;border:1px solid rgba(148,163,184,0.3);border-radius:4px;padding:0 4px;margin-left:2px;">${stObj.name}</span></span><span style="color:#93a4c3;font-size:10px;">${formatMass(rowMassG)} · ${formatVolume(rowVol)} · <strong style="color:${tempColor(avgT)};">${formatTemp(avgT)}</strong></span></div>`;

          const acts = document.createElement('div');
          acts.className = 'storage-inv-actions';

          const btn1 = document.createElement('button');
          btn1.className = 'inv-del-btn';
          btn1.textContent = '-1';
          btn1.addEventListener('click', () => removeStorageItems(b, key, 1));
          acts.appendChild(btn1);

          const btnCustom = document.createElement('button');
          btnCustom.className = 'inv-del-btn custom';
          btnCustom.textContent = '指定';
          btnCustom.addEventListener('click', () => {
            storageCustomItemKey = storageCustomItemKey === key ? null : key;
            storageLastSig = '';
            renderStorageInventoryBox(b);
          });
          acts.appendChild(btnCustom);

          const btnAll = document.createElement('button');
          btnAll.className = 'inv-del-btn';
          btnAll.textContent = '全删';
          btnAll.addEventListener('click', () => {
            if (storageCustomItemKey === key) storageCustomItemKey = null;
            removeStorageItems(b, key, cnt);
          });
          acts.appendChild(btnAll);

          main.appendChild(acts);
          row.appendChild(main);

          if (storageCustomItemKey === key) {
            const crow = document.createElement('div');
            crow.className = 'storage-custom-row';

            const lbl = document.createElement('span');
            lbl.style.cssText = 'font-size:11px;color:#93a4c3;';
            lbl.textContent = '删除数量:';
            crow.appendChild(lbl);

            const inp = document.createElement('input');
            inp.type = 'number';
            inp.min = '1';
            inp.max = String(cnt);
            inp.value = String(Math.min(5, cnt));
            inp.className = 'storage-qty-input';
            crow.appendChild(inp);

            const okBtn = document.createElement('button');
            okBtn.className = 'inv-del-btn';
            okBtn.textContent = '确认删除';
            okBtn.addEventListener('click', () => {
              const qty = Math.max(1, Math.min(cnt, parseInt(inp.value, 10) || 1));
              storageCustomItemKey = null;
              removeStorageItems(b, key, qty);
            });
            crow.appendChild(okBtn);

            row.appendChild(crow);
          }

          invBox.appendChild(row);
        }
      }

      function stepParticles(dt) {
        for (let i = particles.length - 1; i >= 0; i--) {
          const p = particles[i];
          p.life -= dt;
          if (p.life <= 0) {
            particles.splice(i, 1);
            continue;
          }
          if (p.kind === 'text') {
            p.y += p.vy * dt;
          } else {
            p.x += p.vx * dt;
            p.y += p.vy * dt;
          }
        }
      }

      // ===== Rendering =====
      let cameraInitialized = false;
      function resizeCanvas() {
        const rect = stageWrap.getBoundingClientRect();
        viewW = Math.max(200, Math.floor(rect.width));
        viewH = Math.max(200, Math.floor(rect.height));
        tileSize = BASE_TILE;
        dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.style.width = viewW + 'px';
        canvas.style.height = viewH + 'px';
        canvas.width = Math.round(viewW * dpr);
        canvas.height = Math.round(viewH * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        if (!cameraInitialized) {
          cameraInitialized = true;
          centerCamera(1);
        } else {
          clampCamera();
        }
        render();
      }

      function drawRoundedRect(x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
      }

      function getBeltInputs(x, y) {
        const inputs = [];
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d];
          const ny = y + DY[d];
          if (!inBounds(nx, ny)) continue;
          const nb = grid[ny][nx];
          if (!nb) continue;
          const intoMe = (d + 2) % 4;
          if (nb.type === 'bridge') {
            const back = resolveThroughBridge(nx, ny, d);
            if (back.b && canBuildingOutputSolidToDir(back.x, back.y, back.b, intoMe)) {
              inputs.push(d);
            }
          } else if (canBuildingOutputSolidToDir(nx, ny, nb, intoMe)) {
            inputs.push(d);
          }
        }
        return inputs;
      }

