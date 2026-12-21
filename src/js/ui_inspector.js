      function createSliderInputControl(opts) {
        const card = document.createElement('div');
        card.className = 'ctrl-slider-card';
        if (opts.title) card.title = opts.title;

        const head = document.createElement('div');
        head.className = 'ctrl-slider-head';
        const lbl = document.createElement('span');
        lbl.className = 'ctrl-slider-label';
        lbl.textContent = opts.label;
        head.appendChild(lbl);

        if (opts.actualText !== undefined || opts.actualId) {
          const act = document.createElement('span');
          act.className = 'ctrl-slider-actual';
          if (opts.actualId) act.id = opts.actualId;
          act.textContent = opts.actualText || '';
          head.appendChild(act);
        }
        card.appendChild(head);

        const row = document.createElement('div');
        row.className = 'ctrl-slider-row';

        const range = document.createElement('input');
        range.type = 'range';
        range.className = 'ctrl-slider-range';
        range.min = String(opts.min);
        range.max = String(opts.max);
        range.step = String(opts.step);
        range.value = String(opts.value);

        const num = document.createElement('input');
        num.type = 'number';
        num.className = 'ctrl-slider-num';
        num.min = String(opts.min);
        num.max = String(opts.max);
        num.step = String(opts.step);
        num.value = String(opts.value);

        const unit = document.createElement('span');
        unit.className = 'ctrl-slider-unit';
        unit.textContent = opts.unit || '';

        const clampVal = (raw) => {
          const v = parseFloat(raw);
          if (Number.isNaN(v)) return opts.min;
          const clamped = Math.max(opts.min, Math.min(opts.max, v));
          return opts.step < 1 ? Math.round(clamped * 10) / 10 : Math.round(clamped);
        };

        range.addEventListener('input', () => {
          const v = clampVal(range.value);
          num.value = String(v);
          opts.onChange(v, false);
        });
        range.addEventListener('change', () => {
          const v = clampVal(range.value);
          num.value = String(v);
          opts.onChange(v, true);
        });
        num.addEventListener('change', () => {
          const v = clampVal(num.value);
          range.value = String(v);
          num.value = String(v);
          opts.onChange(v, true);
        });
        num.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') num.blur();
        });

        row.appendChild(range);
        row.appendChild(num);
        if (opts.unit) row.appendChild(unit);
        card.appendChild(row);
        return card;
      }

      function updateInspector() {
        if (inUpdateInspector) return;
        inUpdateInspector = true;
        try {
          updateInspectorImpl();
        } finally {
          inUpdateInspector = false;
        }
      }

      function updateInspectorImpl() {
        const bar = document.getElementById('inspectorBar');
        if (!selectedCell && selectedTerrain) {
          syncInspectorTabUI(false);
          updateTerrainInspector(selectedTerrain.x, selectedTerrain.y);
          return;
        }
        if (!selectedCell) {
          bar.classList.remove('show');
          lastNudgedInspKey = '';
          clampCamera();
          return;
        }
        selectedTerrain = null;
        const { x, y } = selectedCell;
        const b = grid[y][x];
        if (!b) {
          selectedCell = null;
          bar.classList.remove('show');
          return;
        }

        bar.classList.add('show');
        const canObs = hasObserveView(b.type);
        const canPorts = hasPortConfig(b.type);
        syncInspectorTabUI(true, canObs, canPorts);
        const curKey = `${selectedCell.x},${selectedCell.y}`;
        if (curKey !== lastNudgedInspKey) {
          lastNudgedInspKey = curKey;
          requestAnimationFrame(() => ensureSelectedVisibleAboveInspector());
        }
        if (canPorts && tankInspTab === 'ports') {
          renderPortsTabView(x, y, b, true);
          requestAnimationFrame(() => ensureSelectedVisibleAboveInspector());
        } else if (canObs && tankInspTab === 'observe') {
          requestAnimationFrame(() => { renderTankObserveView(0); ensureSelectedVisibleAboveInspector(); });
        } else if (tankInspTab === 'stats') {
          requestAnimationFrame(() => { renderBuildingStatsChart(true); ensureSelectedVisibleAboveInspector(); });
        }
        const names = {
          belt: '传送带',
          insulated_belt: '隧道传送带',
          miner: '采矿机',
          intake: '鼓风机',
          smelter: '电热反应腔',
          furnace: '火炉',
          chamber_ext: '扩展腔体模块',
          assembler: '组装机',
          splitter: '分流器',
          merger: '合流器',
          storage: '缓存箱',
          packer: '打包机',
          bottler: '灌装机',
          pump: '液体泵',
          pipe: '低压管道',
          hp_pipe: '高压管道',
          valve: '管道阀',
          steam_trap: '疏水阀',
          tank: '普通储罐',
          hp_tank: '高压储罐',
          compressor: '压缩机',
          regulator: '减压阀',
          gas_sep: '气体分离阀',
          electrolyzer: '电解槽',
          vent: '排气口',
          heat_pipe: '导热管',
          heat_exchanger: '换热器',
          solar: '太阳能发电机',
          coal_gen: '煤炭发电机',
          turbine: '气轮发电机',
          hydro_turbine: '水轮发电机',
          bridge: '通用运输桥',
          tank_ext: '储罐扩展模块',
          insulated_pipe: '隔热管道',
          caster: '铸造机',
          cell: '电化学槽',
          relay: '无线输电中继器',
          terminal: '无线输电终端'
        };
        document.getElementById('inspName').textContent = names[b.type] || b.type;
        document.getElementById('inspCoord').textContent = `(${x + 1}, ${y + 1})`;
        storageLastSig = '';
        storagePortLastSig = '';
        beltItemLastSig = '';
        updateInspectorStatusOnly();

        const controls = document.getElementById('inspControls');
        controls.innerHTML = '';

        if ((!isPowerFacility(b.type) && b.type !== 'pipe' && b.type !== 'insulated_pipe' && b.type !== 'hp_pipe' && b.type !== 'tank' && b.type !== 'hp_tank' && b.type !== 'tank_ext' && b.type !== 'bridge' && b.type !== 'vent' && b.type !== 'heat_exchanger' && b.type !== 'heat_pipe' && b.type !== 'chamber_ext') || b.type === 'regulator' || b.type === 'turbine' || b.type === 'hydro_turbine' || b.type === 'cell') {
          const rotBtn = document.createElement('button');
          rotBtn.className = 'mini-btn';
          rotBtn.textContent = '旋转 ↻';
          rotBtn.addEventListener('click', () => {
            b.dir = (b.dir + 1) % 4;
            if (b.closedMask) b.closedMask = rotateMaskCW(b.closedMask);
            if (b.portFilters) b.portFilters = rotatePortFiltersCW(b.portFilters);
            if (b.type === 'storage') {
              b.outMask = rotateMaskCW(typeof b.outMask === 'number' ? b.outMask : (1 << ((b.dir + 3) % 4)));
            } else if (isThermalChamber(b.type) || b.type === 'chamber_ext') {
              b.solidOutMask = rotateMaskCW(getChamberSolidOutMask(b));
              b.gasOutMask = rotateMaskCW(getChamberGasOutMask(b));
              b.fuelInMask = rotateMaskCW(getChamberFuelInMask(b));
              syncLegacyChamberDirs(b);
            } else if (isTank(b.type) || b.type === 'tank_ext') {
              if (b.topPortMask) b.topPortMask = rotateMaskCW(b.topPortMask);
            } else if (b.type === 'gas_sep') {
              if (b.pureOutDir >= 0) b.pureOutDir = (b.pureOutDir + 1) % 4;
              if (b.wasteOutDir >= 0) b.wasteOutDir = (b.wasteOutDir + 1) % 4;
            } else if (b.type === 'electrolyzer') {
              if (b.h2OutDir >= 0) b.h2OutDir = (b.h2OutDir + 1) % 4;
              if (b.o2OutDir >= 0) b.o2OutDir = (b.o2OutDir + 1) % 4;
            }
            placeDir = b.dir;
            sfxRotate();
            saveGame();
            updateHUD();
            updateInspector();
          });
          controls.appendChild(rotBtn);
        }

        if (b.type === 'cell') {
          const modes = [
            { id: 'auto', label: '⚡ 自动调峰' },
            { id: 'discharge', label: '🔋 强制放电' },
            { id: 'charge', label: '🔌 强制充电' }
          ];
          const curMode = b.cellMode || 'auto';
          for (const m of modes) {
            const mBtn = document.createElement('button');
            mBtn.className = 'mini-btn' + (curMode === m.id ? ' selected' : '');
            mBtn.textContent = m.label;
            mBtn.addEventListener('click', () => {
              b.cellMode = m.id;
              sfxRotate();
              saveGame();
              updateInspector();
            });
            controls.appendChild(mBtn);
          }
          const clrBtn = document.createElement('button');
          clrBtn.className = 'mini-btn';
          clrBtn.textContent = '🧹 清空槽体';
          clrBtn.addEventListener('click', () => {
            b.anode = []; b.cathode = [];
            b.electrolyte = {}; b.gasIn = {};
            b.gasOutBuf = {}; b.liqOutBuf = {};
            b.genKW = 0; b.smoothKW = 0; b.chargeKW = 0; b.smoothChargeKW = 0;
            b.pbRxnProg = 0; b.pbChargeProg = 0; b.socPct = 0; b.activeSystemId = null;
            recomputePowerGrid(); saveGame(); updateHUD(); updateInspector();
          });
          controls.appendChild(clrBtn);
        }

        if (b.type === 'intake') {
          const curMode = b.blowMode || 'auto';
          const modeBtn = document.createElement('button');
          modeBtn.className = 'mini-btn' + (curMode === 'env' ? ' selected' : '');
          modeBtn.textContent = curMode === 'env' ? '🌬️ 模式: 纯环境鼓风' : '🌬️ 模式: 自动(满管转环境)';
          modeBtn.title = '自动：优先向管道/炉膛供氧，出口无容器或已满时自动向地面吹风加速散热；纯环境鼓风：直接向地面吹风加速温度扩散';
          modeBtn.addEventListener('click', () => {
            b.blowMode = curMode === 'env' ? 'auto' : 'env';
            sfxRotate();
            saveGame();
            updateInspector();
          });
          controls.appendChild(modeBtn);
          const curRpm = typeof b.targetRpm === 'number'
            ? Math.round(b.targetRpm)
            : Math.round((typeof b.speedMult === 'number' ? b.speedMult : 1) * INTAKE_BASE_RPM);
          const actRpm = Math.round(b.actualRpm || 0);
          controls.appendChild(createSliderInputControl({
            label: '🌀 目标转速',
            unit: 'RPM',
            min: INTAKE_MIN_RPM,
            max: INTAKE_MAX_RPM,
            step: 50,
            value: Math.max(INTAKE_MIN_RPM, Math.min(INTAKE_MAX_RPM, curRpm)),
            actualId: 'inspActualIntakeRpm',
            actualText: `实际 ${actRpm} RPM`,
            title: '精确调节鼓风机目标转速（实际转速受供电等机器整体效率影响，功耗随转速提升）',
            onChange: (val, commit) => {
              b.targetRpm = val;
              b.speedMult = val / INTAKE_BASE_RPM;
              recomputePowerGrid();
              updateHUD();
              updateInspectorStatusOnly();
              if (commit) { sfxRotate(); saveGame(); }
            }
          }));
        }

        if (b.type === 'heat_exchanger') {
          const liqTot = getFluidTotal(b.fluids || {});
          if (liqTot > 0.01) {
            const clrHx = document.createElement('button');
            clrHx.className = 'mini-btn danger';
            clrHx.textContent = '🧹 排空流体';
            clrHx.addEventListener('click', () => {
              b.fluids = {}; b.fluidType = null; b.volL = 0; b.pressure = 0;
              sfxDemolish(); saveGame(); updateInspector(); render();
            });
            controls.appendChild(clrHx);
          }
        }

        if (b.type === 'valve') {
          const curPct = b.open ? Math.round((b.flowRate ?? 1.0) * 100) : 0;
          const toggleBtn = document.createElement('button');
          toggleBtn.className = 'mini-btn' + (b.open ? ' selected' : '');
          toggleBtn.textContent = b.open ? '🟢 开启' : '🔴 关闭';
          toggleBtn.addEventListener('click', () => {
            if (b.open) {
              if ((b.flowRate ?? 1.0) > 0) b._lastOpenRate = b.flowRate;
              b.open = false;
            } else {
              b.open = true;
              if ((b.flowRate ?? 0) <= 0) b.flowRate = b._lastOpenRate || 1.0;
            }
            sfxRotate();
            saveGame();
            updateInspector();
          });
          controls.appendChild(toggleBtn);
          controls.appendChild(createSliderInputControl({
            label: '🔧 阀门开度',
            unit: '%',
            min: 0,
            max: 100,
            step: 1,
            value: curPct,
            actualId: 'inspActualValvePct',
            actualText: b.open ? `开启 ${curPct}%` : '已关闭',
            title: '精确调节管道阀流通开度（0% 为关闭，100% 为全开）',
            onChange: (val, commit) => {
              if (val <= 0) {
                b.open = false;
                b.flowRate = 0;
              } else {
                b.open = true;
                b.flowRate = val / 100;
                b._lastOpenRate = b.flowRate;
              }
              const actEl = document.getElementById('inspActualValvePct');
              if (actEl) actEl.textContent = b.open ? `开启 ${val}%` : '已关闭';
              toggleBtn.className = 'mini-btn' + (b.open ? ' selected' : '');
              toggleBtn.textContent = b.open ? '🟢 开启' : '🔴 关闭';
              updateInspectorStatusOnly();
              if (commit) { sfxRotate(); saveGame(); }
            }
          }));
        }

        if (isTank(b.type)) {
          const ventBtn = document.createElement('button');
          ventBtn.className = 'mini-btn' + (b.ventOpen ? ' selected' : '');
          ventBtn.style.borderColor = b.ventOpen ? '#38bdf8' : '';
          ventBtn.textContent = b.ventOpen ? '💨 泄压:开(常压)' : '🔒 泄压:关(密闭)';
          ventBtn.title = '打开相当于给储罐开盖：仅释放多余气体至与大气压(0bar表压)平衡，不释放液体和固体';
          ventBtn.addEventListener('click', () => {
            b.ventOpen = !b.ventOpen;
            if (!b.ventOpen) b.ventingNow = false;
            sfxRotate();
            saveGame();
            updateInspector();
            render();
            showToast(b.ventOpen ? '已开盖泄压：仅释放多余气体至大气压(0bar)' : '已关闭泄压阀：恢复密闭保压');
          });
          controls.appendChild(ventBtn);
          const tExtBtn = document.createElement('button');
          tExtBtn.className = 'mini-btn';
          tExtBtn.style.cssText = 'border-color:#38bdf8;color:#38bdf8;';
          tExtBtn.textContent = creativeMode ? '➕ 扩展储罐(免费)' : `➕ 扩展储罐($${COSTS.tank_ext})`;
          tExtBtn.title = '紧贴储罐拼接扩展模块：可扩容、保温承压或搅拌加速反应，并新增顶/底/关管口';
          tExtBtn.addEventListener('click', () => {
            selectTool('tank_ext');
            sfxRotate();
            showToast('请在储罐相邻空地上点击拼接储罐扩展模块');
          });
          controls.appendChild(tExtBtn);
        }

        if (b.type === 'tank_ext') {
          TANK_MOD_ROLES.forEach(role => {
            const rBtn = document.createElement('button');
            rBtn.className = 'mini-btn' + ((b.modRole || 'cap') === role.id ? ' selected' : '');
            rBtn.textContent = role.short;
            rBtn.title = role.desc;
            rBtn.addEventListener('click', () => {
              b.modRole = role.id;
              sfxRotate();
              saveGame();
              updateInspector();
              render();
            });
            controls.appendChild(rBtn);
          });
          const tContBtn = document.createElement('button');
          tContBtn.className = 'mini-btn';
          tContBtn.style.cssText = 'border-color:#38bdf8;color:#38bdf8;';
          tContBtn.textContent = '➕ 继续扩展';
          tContBtn.addEventListener('click', () => {
            selectTool('tank_ext');
            sfxRotate();
            showToast('请在相邻空地上继续拼接储罐扩展模块');
          });
          controls.appendChild(tContBtn);
        }

        if (isFluidContainer(b.type)) {
          const drainBtn = document.createElement('button');
          drainBtn.className = 'mini-btn danger';
          drainBtn.style.marginLeft = '0';
          drainBtn.textContent = isTank(b.type) ? '🧹 一键清空' : '🚰 一键排空';
          drainBtn.addEventListener('click', () => {
            const hasSolids = isTank(b.type) && ((b.solids || []).length > 0 || (b.outputQueue || []).length > 0);
            if ((!b.fluidType || b.volL <= 0) && !hasSolids) {
              showToast('当前内部已为空');
              return;
            }
            b.fluids = {};
            b.fluidType = null;
            b.volL = 0;
            b.pressure = 0;
            if (isTank(b.type)) {
              b.solids = [];
              b.outputQueue = [];
              b.activeRuleId = null;
              b.progress = 0;
              b.boilingNow = false;
              b.ventingNow = false;
            }
            sfxDemolish();
            saveGame();
            updateInspectorStatusOnly();
            render();
            showToast(isTank(b.type) ? '已清空储罐内全部流体与固体' : '已一键排空内部流体');
          });
          controls.appendChild(drainBtn);
        }

        if (b.type === 'storage') {
          const pauseBtn = document.createElement('button');
          pauseBtn.className = 'mini-btn' + (b.outPaused ? ' selected' : '');
          pauseBtn.textContent = b.outPaused ? '▶ 恢复输出' : '⏸ 暂停输出';
          pauseBtn.addEventListener('click', () => {
            b.outPaused = !b.outPaused;
            sfxRotate();
            saveGame();
            updateInspector();
          });
          controls.appendChild(pauseBtn);

          const clearBtn = document.createElement('button');
          clearBtn.className = 'mini-btn danger';
          clearBtn.style.marginLeft = '0';
          clearBtn.textContent = '🗑️ 一键清空全部';
          clearBtn.addEventListener('click', () => {
            if (b.items.length === 0) {
              showToast('缓存箱当前为空');
              return;
            }
            const removed = b.items.length;
            b.items = [];
            storageCustomItemKey = null;
            storageLastSig = '';
            sfxDemolish();
            saveGame();
            updateInspector();
            showToast(`已一键删除全部 ${removed} 个物品`);
          });
          controls.appendChild(clearBtn);
        }



        if (isThermalChamber(b.type)) {
          if (b.type === 'smelter') {
            const rawT = typeof b.targetTempC === 'number' ? b.targetTempC : 750;
            const curT = rawT >= 9000 ? SMELTER_MAX_TEMP_C : Math.max(0, Math.min(SMELTER_MAX_TEMP_C, Math.round(rawT)));
            const actT = typeof b.effectiveTargetTempC === 'number'
              ? b.effectiveTargetTempC
              : (curT <= 0 ? 0 : Math.round(AMBIENT_TEMP + (curT - AMBIENT_TEMP) * (b.powered ? (b.powerRatio || 0) : 0)));
            controls.appendChild(createSliderInputControl({
              label: '🌡️ 设定温度',
              unit: '°C',
              min: 0,
              max: SMELTER_MAX_TEMP_C,
              step: 10,
              value: curT,
              actualId: 'inspActualTargetTemp',
              actualText: curT <= 0 ? '加热关闭' : `实际控温 ${actT}°C`,
              title: '精确调节电炉目标温度（0°C 为关闭加热；实际可达控温上限受供电效率影响）',
              onChange: (val, commit) => {
                b.targetTempC = val;
                updateInspectorStatusOnly();
                if (commit) { sfxRotate(); saveGame(); }
              }
            }));
          } else {
            const burnBtn = document.createElement('button');
            burnBtn.className = 'mini-btn' + (b.burnEnabled !== false ? ' selected' : '');
            burnBtn.textContent = b.burnEnabled !== false ? '🔥 燃煤点火:开' : '燃煤点火:关';
            burnBtn.addEventListener('click', () => {
              b.burnEnabled = b.burnEnabled === false;
              sfxRotate();
              saveGame();
              updateInspector();
            });
            controls.appendChild(burnBtn);
          }

          const extBtn = document.createElement('button');
          extBtn.className = 'mini-btn';
          extBtn.style.cssText = 'border-color:#38bdf8;color:#38bdf8;';
          extBtn.textContent = creativeMode ? '➕ 扩展腔体(免费)' : `➕ 扩展腔体($${COSTS.chamber_ext})`;
          extBtn.addEventListener('click', () => {
            selectTool('chamber_ext');
            sfxRotate();
            showToast('请在紧邻反应腔的空地上放置扩展腔体模块');
          });
          controls.appendChild(extBtn);

          const clearChBtn = document.createElement('button');
          clearChBtn.className = 'mini-btn danger';
          clearChBtn.style.marginLeft = '0';
          clearChBtn.textContent = '🧹 清空腔体';
          clearChBtn.addEventListener('click', () => {
            b.solids = [];
            b.gasesIn = {};
            b.waterInL = 0;
            b.ch3ohInL = 0;
            b.gasOutBuf = {};
            b.liqOutBuf = {};
            b.outputItem = null;
            b.outputQueue = [];
            b.portWarn = '';
            b.pendingRuleId = null;
            b.activeRuleId = null;
            b.progress = 0;
            b.chamberPress = 0;
            sfxDemolish();
            saveGame();
            updateInspectorStatusOnly();
            render();
            showToast('已清空反应腔内全部物料');
          });
          controls.appendChild(clearChBtn);
          // Boiler back-pressure relief valve setting (precision slider+input, affected by efficiency)
          const cStBp = getChamberStats(selectedCell.x, selectedCell.y);
          const bpMax = Math.max(4, Math.round(cStBp.maxBar * 10) / 10);
          const curBp = Math.max(0, Math.min(bpMax, +(b.backPressBar || 0).toFixed(1)));
          const effBp = typeof b.effectiveBackPressBar === 'number' ? b.effectiveBackPressBar : curBp;
          controls.appendChild(createSliderInputControl({
            label: '🎚️ 背压设定',
            unit: 'bar',
            min: 0,
            max: bpMax,
            step: 0.5,
            value: curBp,
            actualId: 'inspActualBackPress',
            actualText: curBp <= 0 ? '直排 (0 bar)' : `实际背压 ${effBp.toFixed(1)} bar`,
            title: `精确调节出气背压阀（耐压上限 ${cStBp.maxBar}bar；实际维持背压受机器效率影响）`,
            onChange: (val, commit) => {
              b.backPressBar = val;
              updateInspectorStatusOnly();
              if (commit) { sfxRotate(); saveGame(); }
            }
          }));
        }

        if (b.type === 'chamber_ext') {
          CHAMBER_MOD_ROLES.forEach(role => {
            const btn = document.createElement('button');
            btn.className = 'mini-btn' + ((b.modRole || 'port') === role.id ? ' selected' : '');
            btn.textContent = role.short;
            btn.title = role.desc;
            btn.addEventListener('click', () => {
              b.modRole = role.id;
              sfxRotate();
              saveGame();
              updateInspector();
              render();
            });
            controls.appendChild(btn);
          });
          const extBtn = document.createElement('button');
          extBtn.className = 'mini-btn';
          extBtn.style.cssText = 'border-color:#38bdf8;color:#38bdf8;';
          extBtn.textContent = '➕ 继续扩展';
          extBtn.addEventListener('click', () => {
            selectTool('chamber_ext');
            sfxRotate();
            showToast('请在相邻空地上继续拼接扩展腔体');
          });
          controls.appendChild(extBtn);
        }

        if (b.type === 'gas_sep') {
          const goPortsBtn = document.createElement('button');
          goPortsBtn.className = 'mini-btn selected';
          goPortsBtn.textContent = '🔌 在「接口」页配置气体过滤';
          goPortsBtn.addEventListener('click', () => {
            tankInspTab = 'ports';
            sfxRotate();
            syncInspectorTabUI(true, hasObserveView(b.type), hasPortConfig(b.type));
            renderPortsTabView(x, y, b, true);
          });
          controls.appendChild(goPortsBtn);
        }

        if (b.type === 'packer') {
          const isUnpack = b.mode === 'unpack';
          const modeBtn = document.createElement('button');
          modeBtn.className = 'mini-btn selected';
          modeBtn.textContent = isUnpack ? '📂 当前: 解包模式 (点切换打包)' : '📦 当前: 打包模式 (点切换解包)';
          modeBtn.addEventListener('click', () => {
            b.mode = isUnpack ? 'pack' : 'unpack';
            b.packTimer = 0;
            sfxRotate();
            saveGame();
            updateInspector();
          });
          controls.appendChild(modeBtn);

          if (!isUnpack) {
            const isTimer = b.packPolicy === 'timer';
            const polCountBtn = document.createElement('button');
            polCountBtn.className = 'mini-btn' + (!isTimer ? ' selected' : '');
            polCountBtn.textContent = '🔢 定量发包';
            polCountBtn.addEventListener('click', () => {
              b.packPolicy = 'count';
              b.packTimer = 0;
              sfxRotate();
              saveGame();
              updateInspector();
            });
            controls.appendChild(polCountBtn);

            const polTimerBtn = document.createElement('button');
            polTimerBtn.className = 'mini-btn' + (isTimer ? ' selected' : '');
            polTimerBtn.textContent = '⏱️ 定时发包';
            polTimerBtn.addEventListener('click', () => {
              b.packPolicy = 'timer';
              b.packTimer = 0;
              sfxRotate();
              saveGame();
              updateInspector();
            });
            controls.appendChild(polTimerBtn);

            if (isTimer) {
              const curIv = Number(b.packIntervalSec) || PACKER_DEFAULT_INTERVAL;
              controls.appendChild(createSliderInputControl({
                label: '⏱️ 发包周期',
                unit: 's',
                min: 0.5,
                max: 30,
                step: 0.5,
                value: curIv,
                actualId: 'inspActualPackerTimer',
                actualText: `已装 ${(b.buf || []).length}/${PACKER_MAX_ITEMS} · 周期 ${curIv}s`,
                title: '定时发包周期（有货时按固定周期发包；满16个堵塞等待到时；无货不发包）',
                onChange: (val, isCommit) => {
                  b.packIntervalSec = Math.max(0.5, Math.min(30, Math.round(val * 2) / 2));
                  const actEl = document.getElementById('inspActualPackerTimer');
                  if (actEl) {
                    const n = (b.buf || []).length;
                    const rem = n > 0 ? ` · 剩 ${Math.max(0, b.packIntervalSec - (b.packTimer || 0)).toFixed(1)}s` : '';
                    actEl.textContent = `已装 ${n}/${PACKER_MAX_ITEMS} · 周期 ${b.packIntervalSec}s${rem}`;
                  }
                  if (isCommit) saveGame();
                }
              }));
            } else {
              const curCnt = Math.max(1, Math.min(PACKER_MAX_ITEMS, Math.round(b.packTargetCount || PACKER_DEFAULT_COUNT)));
              controls.appendChild(createSliderInputControl({
                label: '🔢 定量数量',
                unit: '个',
                min: 1,
                max: PACKER_MAX_ITEMS,
                step: 1,
                value: curCnt,
                actualId: 'inspActualPackerCount',
                actualText: `已装 ${(b.buf || []).length}/${curCnt} 个`,
                title: '每次凑齐设定数量后自动打包发出（最多 16 个）',
                onChange: (val, isCommit) => {
                  b.packTargetCount = Math.max(1, Math.min(PACKER_MAX_ITEMS, Math.round(val)));
                  const actEl = document.getElementById('inspActualPackerCount');
                  if (actEl) actEl.textContent = `已装 ${(b.buf || []).length}/${b.packTargetCount} 个`;
                  if (isCommit) saveGame();
                }
              }));
            }
          }

          const clrP = document.createElement('button');
          clrP.className = 'mini-btn';
          clrP.textContent = '🗑️ 清空缓存';
          clrP.addEventListener('click', () => {
            b.buf = [];
            b.outQueue = [];
            b.packTimer = 0;
            sfxRotate();
            saveGame();
            updateInspector();
          });
          controls.appendChild(clrP);
        }

        if (b.type === 'bottler') {
          const isEmpty = b.mode === 'empty';
          const modeBtn = document.createElement('button');
          modeBtn.className = 'mini-btn selected';
          modeBtn.textContent = isEmpty ? '💧 当前: 卸罐模式 (罐→管道)' : '🧴 当前: 灌装模式 (管道→罐)';
          modeBtn.addEventListener('click', () => {
            b.mode = isEmpty ? 'fill' : 'empty';
            sfxRotate();
            saveGame();
            updateInspector();
          });
          controls.appendChild(modeBtn);

          const clrB = document.createElement('button');
          clrB.className = 'mini-btn';
          clrB.textContent = '🗑️ 清空缓存';
          clrB.addEventListener('click', () => {
            b.fluids = {};
            b.outQueue = [];
            syncLegacyFluidFields(b);
            sfxRotate();
            saveGame();
            updateInspector();
          });
          controls.appendChild(clrB);
        }

        if (b.type === 'merger') {
          MERGER_MODES.forEach(m => {
            const btn = document.createElement('button');
            btn.className = 'mini-btn' + (b.mode === m.id ? ' selected' : '');
            btn.textContent = m.short;
            btn.title = m.desc;
            btn.addEventListener('click', () => {
              if (b.mode !== m.id) {
                b.mode = m.id;
                b.syncQueue = [];
                sfxRotate();
                saveGame();
                updateInspector();
              }
            });
            controls.appendChild(btn);
          });
        }

        if (b.type === 'caster') {
          CAST_MOLDS.forEach(m => {
            const btn = document.createElement('button');
            btn.className = 'mini-btn' + ((b.mold || 'gear') === m.id ? ' selected' : '');
            btn.textContent = `模具:${m.name}`;
            btn.addEventListener('click', () => { b.mold = m.id; sfxRotate(); saveGame(); updateInspector(); });
            controls.appendChild(btn);
          });
          const clrC = document.createElement('button');
          clrC.className = 'mini-btn danger';
          clrC.textContent = '🧹 清空坩埚';
          clrC.addEventListener('click', () => {
            b.inFluids = {}; b.crafting = false; b.progress = 0; b.activeMat = null; b.outputItem = null; b.outputMat = null; b.castTemp = b.temp ?? AMBIENT_TEMP;
            sfxDemolish(); saveGame(); updateInspector(); showToast('已清空铸造机坩埚');
          });
          controls.appendChild(clrC);
        }

        if (b.type === 'assembler') {
          ['circuit', 'core'].forEach(rid => {
            const rec = ASSEMBLER_RECIPES[rid];
            const btn = document.createElement('button');
            btn.className = 'mini-btn' + (b.recipe === rid ? ' selected' : '');
            btn.textContent = rec.name;
            btn.addEventListener('click', () => {
              if (b.recipe !== rid) {
                b.recipe = rid;
                b.buffer = {};
                b.crafting = false;
                b.progress = 0;
                sfxRotate();
                saveGame();
                updateInspector();
              }
            });
            controls.appendChild(btn);
          });
        }

        const delBtn = document.createElement('button');
        delBtn.className = 'mini-btn danger';
        delBtn.textContent = `拆除 +$${COSTS[b.type]}`;
        delBtn.addEventListener('click', () => {
          demolishAt(x, y);
          selectedCell = null;
          updateInspector();
        });
        controls.appendChild(delBtn);
      }

