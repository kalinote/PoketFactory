    (() => {
      // ===== Constants =====
      const COLS = 48;
      const ROWS = 48;
      const HUB_SIZE = 4;
      const GAME_VERSION = 1;
      const MIN_COMPAT_SAVE_VERSION = 1;
      const SAVE_KEY = 'pocket_factory_v1';

      const DX = [0, 1, 0, -1];
      const DY = [-1, 0, 1, 0];
      const DIR_ARROWS = ['↑', '→', '↓', '←'];

      const COSTS = {
        belt: 2,
        insulated_belt: 12,
        miner: 15,
        pump: 30,
        intake: 20,
        smelter: 30,
        furnace: 25,
        chamber_ext: 18,
        assembler: 60,
        compressor: 60,
        gas_sep: 55,
        electrolyzer: 65,
        splitter: 20,
        merger: 20,
        storage: 25,
        packer: 45,
        bottler: 50,
        pipe: 4,
        hp_pipe: 10,
        valve: 12,
        steam_trap: 25,
        tank: 45,
        hp_tank: 90,
        bridge: 15,
        tank_ext: 25,
        insulated_pipe: 15,
        caster: 75,
        vent: 15,
        heat_pipe: 28,
        heat_exchanger: 45,
        solar: 35,
        coal_gen: 75,
        turbine: 85,
        hydro_turbine: 70,
        cell: 65,
        regulator: 65,
        relay: 25,
        terminal: 40
      };

      const STORAGE_CAP = 50;
      const PACKER_MAX_ITEMS = 16;
      const PACKER_DEFAULT_INTERVAL = 2.0;
      const PACKER_DEFAULT_COUNT = 8;
      const BOTTLER_LIQ_L = 10.0;
      const BOTTLER_GAS_SL = 100.0;
      const BOTTLER_PULL_LIQ_LS = 15.0;
      const BOTTLER_PULL_GAS_SLS = 180.0;
      const STORAGE_OUT_TIME = 0.54;
      const PIPE_CAP_L = 100;
      const TANK_CAP_L = 2000;
      const TANK_SOLID_CAP = 12;
      const LOW_MAX_BAR = 10;
      const HIGH_MAX_BAR = 80;
      const BELT_SPEED = 1.85;            // tiles/sec
      const MINER_TIME = 1.35;            // sec/ore
      const SMELT_TIME = 1.5;             // fallback reaction duration (sec)
      const CHAMBER_BASE_VOL_L = 1200;    // L (single Thermal Chamber geometric volume)
      const CHAMBER_EXT_VOL_L = 800;      // L per extension module
      const PUMP_RATE_LS = 40;
      const INTAKE_RATE_LS = 600;
      const GAS_SEP_RATE_SLS = 1100;
      const ELECTROLYZER_WATER_LS = 0.5;
      const STEAM_TRAP_RATE_LS = 25;
      const VENT_RATE_SLS = 1500;
      const VALVE_RATES = [0.25, 0.5, 1.0];
      const INTAKE_SPEED_PRESETS = [0.5, 1, 2, 4];
      const INTAKE_BASE_RPM = 1200;
      const INTAKE_MIN_RPM = 300;
      const INTAKE_MAX_RPM = 4800;
      const SMELTER_MAX_TEMP_C = 2200;
      const REGULATOR_MAX_KW = 20;
      const TURBINE_MAX_KW = 120;
      const HYDRO_MAX_KW = 80;
      const CELL_MAX_KW = 185;
      const FURNACE_BURN_TIME = 6.0;
      // Extensible furnace fuel table (firebox fuel is physically isolated from reaction chamber solids)
      const FUEL_SPECS = {
        coal: { id: 'coal', name: '煤炭', burnTime: FURNACE_BURN_TIME, heatPower: 28, co2PerUnit: 1020 }
      };
      const FUEL_BUF_CAP = 12;
      const BAILOUT_COIN_FLOOR = 50;      // Auto-subsidy active only while coins < $50
      const BAILOUT_INTERVAL_SEC = 5.0;   // +$1 every 5s (anti-softlock safety net)
      const CHAMBER_TEMP_PRESETS = [0, 500, 950, 1300, 1750, 9999];
      const CAST_MOLDS = [
        { id: 'gear', name: '齿轮模具', item: 'gear', needL: 2.0, time: 2.0 }
      ];
      const CHAMBER_BACKPRESS_PRESETS = [0, 3, 8, 15];
      const CHAMBER_MOD_ROLES = [
        { id: 'port',     name: '接口扩容区', short: '接口扩容', color: '#38bdf8', desc: '新增四向可配接口，固体容量+4、气体容量+1200SL' },
        { id: 'catalyst', name: '催化加速区', short: '催化加速', color: '#c084fc', desc: '化学反应活化温度 -80°C、反应速率 +35%（可叠加）' },
        { id: 'insulate', name: '保温增压区', short: '保温增压', color: '#fbbf24', desc: '自然散热减半，腔体耐压上限 +5bar（提高沸点）' }
      ];

      const TANK_MOD_ROLES = [
        { id: 'cap',      name: '扩容增容区', short: '扩容增容', color: '#38bdf8', desc: '容积 +2000L、固体容量 +12，新增四向顶/底/关管口' },
        { id: 'insulate', name: '保温承压区', short: '保温承压', color: '#fbbf24', desc: '散热减半，低压罐耐压+5bar / 高压罐耐压+20bar，容积+1000L' },
        { id: 'stir',     name: '搅拌反应区', short: '搅拌加速', color: '#c084fc', desc: '罐内化学反应速率 +35%、气体混合加速 ×2.5，容积+1000L' }
      ];

      const P_ATM_BAR = 1.01325;
      const GAS_R = 8.31446;

      const FLUIDS = {
        water: {
          name: '水',
          formula: 'H₂O',
          kind: 'liquid',
          density: 1.00,
          cp: 4.184,
          meltC: 0,
          boilC: 100,
          dHvap: 40650,
          meltSlopeBar: -0.0074,
          gamma: 1.33,
          color: '#38bdf8',
          darkColor: '#0284c7',
          defaultTemp: 20
        },
        co: {
          name: '一氧化碳',
          formula: 'CO',
          kind: 'gas',
          density: 0.001145,     // g/cm³ at 25°C, 1 atm (1.145 g/SL)
          cp: 1.04,
          meltC: -205,
          boilC: -191.5,
          critTempC: -140.2,
          critPressBar: 35.0,
          dHvap: 6040,
          meltSlopeBar: 0.02,
          gamma: 1.40,
          color: '#a78bfa',
          darkColor: '#7c3aed',
          defaultTemp: 25
        },
        co2: {
          name: '二氧化碳',
          formula: 'CO₂',
          kind: 'gas',
          density: 0.00180,      // g/cm³ at 25°C, 1 atm (1.80 g/SL)
          liqDensity: 0.77,      // g/cm³ when liquefied at ~25°C, >64 bar
          cp: 0.844,
          meltC: -56.6,
          boilC: -78.5,
          critTempC: 31.1,
          critPressBar: 73.8,
          liqPress25Bar: 64.3,   // liquefies at ~64.3 bar abs at 25°C
          dHvap: 16500,
          meltSlopeBar: 0.02,
          gamma: 1.29,
          color: '#94a3b8',
          darkColor: '#475569',
          defaultTemp: 25
        },
        steam: {
          name: '水蒸气',
          formula: 'H₂O(g)',
          kind: 'gas',
          density: 0.000736,     // g/cm³ equivalent at 25°C 1atm (18.015 / 24.465 = 0.736 g/SL)
          cp: 2.01,
          meltC: 0,
          boilC: 100,
          dHvap: 40650,
          meltSlopeBar: -0.0074,
          gamma: 1.33,
          color: '#e0f2fe',
          darkColor: '#7dd3fc',
          defaultTemp: 280
        },
        o2: {
          name: '氧气',
          formula: 'O₂',
          kind: 'gas',
          density: 0.001308,     // g/cm³ at 25°C, 1 atm (1.308 g/SL)
          cp: 0.918,
          meltC: -218.8,
          boilC: -183.0,
          critTempC: -118.6,
          critPressBar: 50.4,
          dHvap: 6820,
          meltSlopeBar: 0.01,
          gamma: 1.40,
          color: '#22d3ee',
          darkColor: '#0891b2',
          defaultTemp: 25
        },
        h2: {
          name: '氢气',
          formula: 'H₂',
          kind: 'gas',
          density: 0.0000824,    // g/cm³ at 25°C, 1 atm (0.0824 g/SL)
          cp: 14.30,
          meltC: -259.2,
          boilC: -252.9,
          critTempC: -240.0,
          critPressBar: 13.0,
          dHvap: 904,
          meltSlopeBar: 0.03,
          gamma: 1.41,
          color: '#f472b6',
          darkColor: '#db2777',
          defaultTemp: 25
        },
        molten_iron: {
          name: '液态铁',
          formula: 'Fe(l)',
          kind: 'liquid',
          density: 6.98,
          cp: 0.82,
          meltC: 1538,
          boilC: 2862,
          dHvap: 340000,
          gamma: 1.20,
          color: '#fb7185',
          darkColor: '#e11d48',
          defaultTemp: 1580
        },
        molten_copper: {
          name: '液态铜',
          formula: 'Cu(l)',
          kind: 'liquid',
          density: 8.02,
          cp: 0.49,
          meltC: 1085,
          boilC: 2562,
          dHvap: 300400,
          gamma: 1.20,
          color: '#f97316',
          darkColor: '#c2410c',
          defaultTemp: 1120
        },
        molten_feo: {
          name: '液态氧化亚铁',
          formula: 'FeO(l)',
          kind: 'liquid',
          density: 4.90,
          cp: 0.90,
          meltC: 1377,
          boilC: 3414,
          dHvap: 310000,
          gamma: 1.20,
          color: '#a8a29e',
          darkColor: '#78716c',
          defaultTemp: 1420
        },
        molten_lead: {
          name: '液态铅',
          formula: 'Pb(l)',
          kind: 'liquid',
          density: 10.66,
          cp: 0.147,
          meltC: 327.5,
          boilC: 1749,
          dHvap: 179500,
          gamma: 1.20,
          color: '#6366f1',
          darkColor: '#3730a3',
          defaultTemp: 380
        },
        ch3oh: {
          name: '甲醇',
          formula: 'CH₃OH',
          kind: 'liquid',
          density: 0.792,
          cp: 2.53,
          meltC: -97.6,
          boilC: 64.7,
          dHvap: 35210,
          gamma: 1.20,
          color: '#2dd4bf',
          darkColor: '#0f766e',
          defaultTemp: 25
        },
        so2: {
          name: '二氧化硫',
          formula: 'SO₂',
          kind: 'gas',
          density: 0.00262,      // g/cm³ at 25°C, 1 atm (2.62 g/SL)
          liqDensity: 1.37,      // g/cm³ when liquefied at ~25°C, >3.9 bar
          cp: 0.62,
          meltC: -72.7,
          boilC: -10.0,
          critTempC: 157.6,
          critPressBar: 78.8,
          liqPress25Bar: 3.9,
          dHvap: 24940,
          meltSlopeBar: 0.015,
          gamma: 1.29,
          color: '#eab308',
          darkColor: '#a16207',
          defaultTemp: 25
        },
        h2so4: {
          name: '硫酸',
          formula: 'H₂SO₄',
          kind: 'liquid',
          density: 1.84,
          cp: 1.42,
          meltC: 10,
          boilC: 337,
          dHvap: 56000,
          meltSlopeBar: 0.01,
          gamma: 1.2,
          color: '#a3e635',
          darkColor: '#65a30d',
          defaultTemp: 25
        }
      };

      const MERGER_MODES = [
        { id: 'alternate',   name: '合流输入', short: '合流',   desc: '多路阻塞时交替轮流输出' },
        { id: 'sync',        name: '同步输入', short: '同步',   desc: '需所有已接入方向都有物品才放行' },
        { id: 'prio_left',   name: '左侧优先', short: '左优先', desc: '优先输出左侧来料' },
        { id: 'prio_center', name: '中侧优先', short: '中优先', desc: '优先输出正后方来料' },
        { id: 'prio_right',  name: '右侧优先', short: '右优先', desc: '优先输出右侧来料' },
        { id: 'random',      name: '随机输入', short: '随机',   desc: '多路阻塞时随机选择输出' }
      ];

      const POWER_DEMAND = {
        miner: 10,
        intake: 10,
        pump: 15,
        gas_sep: 15,
        smelter: 20,
        compressor: 30,
        assembler: 35,
        electrolyzer: 40,
        caster: 25
      };

      const SOLAR_OUTPUT = 25;
      const COAL_GEN_OUTPUT = 80;
      const COAL_BURN_TIME = 4.0;
      const RELAY_RANGE = 8.0;
      const TERMINAL_LINK_RANGE = 6.5;
      const TERMINAL_SUPPLY_RADIUS = 3.5;

      const TOOL_HINTS = {
        pan: '单指拖拽移动地图、双指捏合缩放，轻点机器或地面查看详情',
        belt: '单指滑动铺设传送带并自动转弯，轻点已有传送带可旋转',
        insulated_belt: '隔热隧道传送带：隔绝物品与外界空气及周边建筑的热交换，滑动铺设并自动转弯',
        miner: '按住拖动预览（电脑端移动指针），松手/点击放在矿脉上开采',
        intake: '按住拖动预览：耗电 10kW 从空气中抽入氧气(O₂ 600SL/s)至前方低压管道或电热反应腔',
        smelter: '按住拖动预览：电热反应腔（耗电 20kW），按设定腔温与腔内物质自动触发相变与化学反应',
        furnace: '按住拖动预览：火炉（无需通电），通入煤炭点火燃烧升温（最高 ~980°C），支持全部涌现反应与扩展腔体',
        chamber_ext: '按住拖动预览：紧贴电热反应腔或已有扩展模块放置无源扩展腔体，轻点扩展块可切换功能与端口',
        assembler: '按住拖动预览（电脑端移动指针），松手/点击放置组装机（耗电 35kW）',
        splitter: '按住拖动预览，松手/点击放置分流器（可直接覆盖传送带并自动对齐）',
        merger: '按住拖动预览，松手/点击放置合流器（轻点可切换合流/同步/优先/随机模式）',
        storage: '按住拖动预览，松手/点击放置缓存箱（可直接覆盖传送带并自动对齐）',
        packer: '打包机：最多将 16 个固体物品打成 1 个货包（支持定时/定量发包），可一键切换解包模式',
        bottler: '灌装机：将管道流体灌装为流体罐上带运输（10L液/100SL气），可一键切换卸罐模式排回管道',
        pump: '按住拖动预览，松手/点击放在水域上抽取液体（需供电 15kW）',
        pipe: '单指滑动铺设低压管道（耐压10bar），支持输水与低压气体，不可直连高压管',
        hp_pipe: '单指滑动铺设高压管道（耐压80bar），用于高压气/液输送，需经压缩机/减压阀连接低压管',
        valve: '按住拖动预览，松手/点击放置管道阀（支持开关截断与 25%/50%/100% 流量节流，可直接覆盖低压管道）',
        steam_trap: '按住拖动预览：疏水阀，自动从相邻管道排出冷凝液态水至箭头方向，防止蒸汽管道液封堵塞',
        tank: '按住拖动预览，松手/点击放置普通储罐（200L / 10bar），可存液体或气体',
        hp_tank: '按住拖动预览：高压储罐（2000L / 80bar），支持多固/液/气共存、罐内涌现反应与开盖泄压',
        bridge: '通用运输桥：十字立交跨越，南北与东西独立通行；两端只需为同种传输方式（传送带 / 低压管 / 高压管）即可自动连通',
        tank_ext: '储罐扩展模块：紧贴普通储罐、高压储罐或已有储罐扩展拼接，共享容积、压强与四向顶/底管口',
        insulated_pipe: '隔热管道：双层陶瓷保温夹套（散热仅为普通管 1/18），专为输送高温熔融金属与过热蒸汽设计',
        caster: '铸造机：无固定配方，通入任意单种或混合液态金属/液体（甚至水→冰齿轮），按模具铸造成型',
        vent: '按住拖动预览，松手/点击放置排气口，自动将连通管道内的气体排入空气',
        heat_pipe: '按住拖动铺设：导热管，高效双向导热（高温→低温，随距离有热损），不可运输固体或流体；所连机器接口固定为导热',
        heat_exchanger: '按住拖动预览：换热器，四面均为固定导热接口，可与相邻设施及周围空气进行高效热交换',
        compressor: '按住拖动预览：后方接低压管、前方接高压管，耗电 30kW 将流体增压送入高压管网',
        regulator: '按住拖动预览：后方接高压管、前方接低压管，降压并回收膨胀动能发电（最高 +20kW）',
        gas_sep: '按住拖动预览：耗电 15kW，从混合气体中分离目标纯气与余气，轻点可配置端口与目标气体',
        electrolyzer: '按住拖动预览：电解槽（耗电 40kW），通入液态水电解产生 2:1 氢气(H₂)与氧气(O₂)，轻点可配置双气出口',
        solar: '按住拖动预览（电脑端移动指针），松手/点击放置太阳能（+25kW）',
        coal_gen: '按住拖动预览（电脑端移动指针），松手/点击放置煤电机（+80kW）',
        turbine: '按住拖动预览：气轮发电机（最高 +120kW），后方通入高压/高温气体，将气体压强动能与热能转为电能',
        hydro_turbine: '按住拖动预览：水轮发电机（最高 +80kW），后方通入高压液态水，将水流压强动能转为电能并从前方排水',
        cell: '按住拖动预览：通用电化学槽（电池壳），装入电极材料与电解液/气体即可自由涌现原电池或燃料电池发电，前方排出副产物',
        relay: '按住拖动预览范围与连线，松手/点击放置无线中继器（8格）',
        terminal: '按住拖动预览供电圈与连线，松手/点击放置无线输电终端（3.5格）',
        demolish: '轻点拆除单个；PC端直接拖拽框选，移动端长按后拖拽框选，再点拆除批量移除'
      };

      const AMBIENT_TEMP = 25;
      const HEAT_PIPE_CONDUCT_K = 280;     // High thermal conductance along heat pipes
      const HEAT_PIPE_HOP_LOSS = 0.022;    // Fraction of transferred heat lost to ambient per hop
      const HEAT_PIPE_AMBIENT_LOSS = 0.022;// Continuous surface heat dissipation rate (/s)
      const HX_AIR_EXCHANGE_K = 0.24;      // Heat exchanger convective exchange rate with ambient air

      function formatPower(kw) {
        const v = Math.max(0, Number(kw) || 0);
        if (v >= 1000) {
          const mw = v / 1000;
          return (mw >= 10 ? mw.toFixed(1) : mw.toFixed(2)).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1') + 'MW';
        }
        return Math.round(v) + 'kW';
      }

      const ITEMS = {
        iron_ore:    { name: '铁矿石', formula: 'Fe₂O₃',  value: 2,  massG: 1000, density: 5.20, cp: 0.65,  decompC: 1457, meltC: 1565, color: '#60a5fa', stroke: '#1e3a8a', shape: 'ore' },
        copper_ore:  { name: '铜矿石', formula: 'CuFeS₂', value: 3,  massG: 1000, density: 4.20, cp: 0.54,  decompC: 900,  meltC: 950,  color: '#fb923c', stroke: '#7c2d12', shape: 'ore' },
        coal:        { name: '煤炭',   formula: 'C',      value: 3,  massG: 500,  density: 1.40, cp: 0.71,  sublimes: true, sublimeC: 3642, color: '#111827', stroke: '#475569', shape: 'coal' },
        iron_ingot:  { name: '铁锭',   formula: 'Fe',     value: 6,  massG: 650,  density: 7.87, cp: 0.45,  meltC: 1538, boilC: 2862, dHvap: 349600, meltSlopeBar: 0.003, color: '#cbd5e1', stroke: '#334155', shape: 'ingot' },
        copper_ingot:{ name: '铜锭',   formula: 'Cu',     value: 8,  massG: 320,  density: 8.96, cp: 0.385, meltC: 1085, boilC: 2562, dHvap: 300400, meltSlopeBar: 0.004, color: '#f59e0b', stroke: '#78350f', shape: 'ingot' },
        feo:         { name: '氧化亚铁', formula: 'FeO',   value: 2,  massG: 360,  density: 5.74, cp: 0.67,  meltC: 1377, boilC: 3414, dHvap: 320000, meltSlopeBar: 0.004, color: '#64748b', stroke: '#1e293b', shape: 'ore' },
        galena_ore:  { name: '方铅矿',   formula: 'PbS',   value: 4,  massG: 1000, density: 7.50, cp: 0.21,  decompC: 700, meltC: 1114, color: '#a78bfa', stroke: '#3b0764', shape: 'ore' },
        lead_ingot:  { name: '铅锭',     formula: 'Pb',    value: 9,  massG: 866,  density: 11.34, cp: 0.129, meltC: 327.5, boilC: 1749, dHvap: 179500, meltSlopeBar: 0.008, color: '#818cf8', stroke: '#1e1b4b', shape: 'ingot' },
        pbo2:        { name: '二氧化铅', formula: 'PbO₂',  value: 14, massG: 998,  density: 9.38, cp: 0.27,  decompC: 290, meltC: 888,  color: '#7c2d12', stroke: '#431407', shape: 'ore' },
        pbso4:       { name: '硫酸铅',   formula: 'PbSO₄', value: 10, massG: 1265, density: 6.29, cp: 0.34,  meltC: 1087, color: '#e2e8f0', stroke: '#64748b', shape: 'ore' },
        gear:        { name: '齿轮',   formula: '铸件',     value: 18, massG: 1300, density: 7.87, cp: 0.45,  meltC: 1538, boilC: 2862, dHvap: 349600, meltSlopeBar: 0.003, color: '#94a3b8', stroke: '#1e293b', shape: 'gear' },
        circuit:     { name: '电路板', formula: 'Fe/Cu',  value: 28, massG: 970,  density: 8.20, cp: 0.43,  meltC: 1085, boilC: 2562, dHvap: 300400, meltSlopeBar: 0.004, color: '#34d399', stroke: '#064e3b', shape: 'circuit' },
        core:        { name: '智能核心', formula: '',     value: 95, massG: 2270, density: 8.01, cp: 0.44,  meltC: 1085, boilC: 2562, dHvap: 300400, meltSlopeBar: 0.004, color: '#c084fc', stroke: '#4c1d95', shape: 'core' },
        package:     { name: '货包',     formula: 'PKG',  value: 0,  massG: 200,  density: 2.00, cp: 0.60,  meltC: 2400, color: '#d97706', stroke: '#78350f', shape: 'package' },
        canister:    { name: '流体罐',   formula: 'CAN',  value: 0,  massG: 350,  density: 4.50, cp: 0.50,  meltC: 2400, color: '#38bdf8', stroke: '#0f172a', shape: 'canister' }
      };

      function getSubstancePhasePoints(itemKey, gaugeBar = 0) {
        const def = ITEMS[itemKey];
        if (!def) return { meltC: 0, boilC: null, sublimeC: null, decompC: null };
        const pAbs = Math.max(0.05, P_ATM_BAR + (Number(gaugeBar) || 0));
        if (def.sublimes) {
          return { meltC: null, boilC: null, sublimeC: def.sublimeC, decompC: null };
        }
        const meltC = typeof def.meltC === 'number'
          ? def.meltC + (def.meltSlopeBar || 0) * (pAbs - P_ATM_BAR)
          : null;
        let boilC = null;
        if (typeof def.boilC === 'number') {
          if (def.dHvap && Math.abs(pAbs - P_ATM_BAR) > 1e-4) {
            const tb0K = def.boilC + 273.15;
            const invTb = (1 / tb0K) - (GAS_R / def.dHvap) * Math.log(pAbs / P_ATM_BAR);
            boilC = (1 / Math.max(1e-5, invTb)) - 273.15;
          } else {
            boilC = def.boilC;
          }
        }
        return { meltC, boilC, sublimeC: null, decompC: def.decompC || null };
      }

      function getMatterState(itemKey, tempC = AMBIENT_TEMP, gaugeBar = 0) {
        const def = ITEMS[itemKey];
        if (!def) return { id: 'solid', name: '固态', color: '#94a3b8' };
        const pts = getSubstancePhasePoints(itemKey, gaugeBar);
        if (pts.sublimeC !== null && tempC >= pts.sublimeC) return { id: 'gas', name: '气态', color: '#38bdf8' };
        if (pts.boilC !== null && tempC >= pts.boilC) return { id: 'gas', name: '气态', color: '#38bdf8' };
        if (pts.meltC !== null && tempC >= pts.meltC) return { id: 'liquid', name: '液态', color: '#fb923c' };
        return { id: 'solid', name: '固态', color: '#94a3b8' };
      }

      function formatTemp(tempC) {
        return Math.round(typeof tempC === 'number' ? tempC : AMBIENT_TEMP) + '°C';
      }

      function tempColor(tempC) {
        const t = typeof tempC === 'number' ? tempC : AMBIENT_TEMP;
        if (t >= 600) return '#f97316';
        if (t >= 150) return '#fbbf24';
        if (t >= 50)  return '#fde047';
        return '#94a3b8';
      }

      function coolTemp(tempC, dt, rate = 0.08) {
        const t = typeof tempC === 'number' ? tempC : AMBIENT_TEMP;
        if (Math.abs(t - AMBIENT_TEMP) < 0.2) return AMBIENT_TEMP;
        return AMBIENT_TEMP + (t - AMBIENT_TEMP) * Math.exp(-rate * dt);
      }

      let envTempGrid = [];
      let envWindBoost = [];
      let envWindDir = [];

      function isNearWater(x, y) {
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          if (inBounds(nx, ny) && getObstacle(nx, ny) === 'water') return true;
        }
        return false;
      }

      function getTileBaseTemp(x, y) {
        if (!inBounds(x, y)) return AMBIENT_TEMP;
        if (getObstacle(x, y) === 'water') return 20;
        return AMBIENT_TEMP;
      }

      function getTileThermalCap(x, y) {
        if (!inBounds(x, y)) return 1.0;
        const obs = getObstacle(x, y);
        if (obs === 'water') return 6.0;
        if (obs === 'rock') return 2.2;
        if (isNearWater(x, y)) return 1.65;
        return 1.0;
      }

      function initEnvTempGrid() {
        envTempGrid = Array.from({ length: ROWS }, (_, y) =>
          Array.from({ length: COLS }, (__, x) => getTileBaseTemp(x, y))
        );
        envWindBoost = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
        envWindDir = Array.from({ length: ROWS }, () => Array(COLS).fill(-1));
      }

      function getEnvTemp(x, y) {
        if (!inBounds(x, y)) return AMBIENT_TEMP;
        if (envTempGrid[y] && typeof envTempGrid[y][x] === 'number') return envTempGrid[y][x];
        return getTileBaseTemp(x, y);
      }

      function addEnvHeat(x, y, heatDelta) {
        if (!inBounds(x, y) || !Number.isFinite(heatDelta) || Math.abs(heatDelta) < 1e-7) return;
        if (!envTempGrid[y]) initEnvTempGrid();
        const cap = getTileThermalCap(x, y);
        const cur = getEnvTemp(x, y);
        envTempGrid[y][x] = Math.max(-40, Math.min(1200, cur + heatDelta / cap));
      }

      function getEnvWindSpeed(x, y) {
        if (!inBounds(x, y) || !envWindBoost[y]) return 0;
        return envWindBoost[y][x] || 0;
      }

      function coolAndEmitEnvHeat(x, y, tempC, dt, rate = 0.08, emitScale = 0.22, windSensitive = true) {
        const t = typeof tempC === 'number' ? tempC : AMBIENT_TEMP;
        const envT = getEnvTemp(x, y);
        if (Math.abs(t - envT) < 1e-6) return envT;
        const windMult = windSensitive ? (1 + 1.45 * getEnvWindSpeed(x, y)) : 1;
        const newT = envT + (t - envT) * Math.exp(-rate * windMult * dt);
        if (emitScale > 0) {
          addEnvHeat(x, y, (t - newT) * emitScale);
        }
        return newT;
      }

      function stepEnvironmentTemperature(dt) {
        if (!envTempGrid || envTempGrid.length !== ROWS) initEnvTempGrid();
        if (dt <= 0) return;
        const next = envTempGrid.map(row => row.slice());
        // Lateral thermal diffusion between adjacent tiles (weighted by wind & water interface)
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const ta = envTempGrid[y][x];
            const capA = getTileThermalCap(x, y);
            const boostA = (envWindBoost[y] && envWindBoost[y][x]) || 0;
            const obsA = getObstacle(x, y);
            // Right neighbor
            if (x + 1 < COLS) {
              const tb = envTempGrid[y][x + 1];
              const capB = getTileThermalCap(x + 1, y);
              const boostB = (envWindBoost[y] && envWindBoost[y][x + 1]) || 0;
              const obsB = getObstacle(x + 1, y);
              const waterEdge = (obsA === 'water' || obsB === 'water') ? 1.25 : 1.0;
              const wMax = Math.max(boostA, boostB);
              const wEdge = 0.42 * waterEdge * (1 + 1.6 * wMax);
              const kLim = Math.min(0.24, (1 - Math.exp(-wEdge * dt)) * 0.48);
              const q = kLim * (tb - ta) * Math.min(capA, capB);
              next[y][x] += q / capA;
              next[y][x + 1] -= q / capB;
            }
            // Down neighbor
            if (y + 1 < ROWS) {
              const tb = envTempGrid[y + 1][x];
              const capB = getTileThermalCap(x, y + 1);
              const boostB = (envWindBoost[y + 1] && envWindBoost[y + 1][x]) || 0;
              const obsB = getObstacle(x, y + 1);
              const waterEdge = (obsA === 'water' || obsB === 'water') ? 1.25 : 1.0;
              const wMax = Math.max(boostA, boostB);
              const wEdge = 0.42 * waterEdge * (1 + 1.6 * wMax);
              const kLim = Math.min(0.24, (1 - Math.exp(-wEdge * dt)) * 0.48);
              const q = kLim * (tb - ta) * Math.min(capA, capB);
              next[y][x] += q / capA;
              next[y + 1][x] -= q / capB;
            }
          }
        }
        // Directional wind advection along active intake blower plumes
        const advected = next.map(row => row.slice());
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const wd = envWindDir[y] ? envWindDir[y][x] : -1;
            const wb = envWindBoost[y] ? envWindBoost[y][x] : 0;
            if (wd >= 0 && wb > 0.05) {
              const nx = x + DX[wd], ny = y + DY[wd];
              if (inBounds(nx, ny)) {
                const capA = getTileThermalCap(x, y);
                const capB = getTileThermalCap(nx, ny);
                const adv = Math.min(0.45, (1 - Math.exp(-0.85 * wb * dt)) * 0.65);
                const q = adv * (next[y][x] - next[ny][nx]) * Math.min(capA, capB);
                advected[ny][nx] += q / capB;
                advected[y][x] -= q / capA;
              }
            }
          }
        }
        // Vertical atmospheric/ground dissipation (prevents infinite temperature buildup)
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const baseT = getTileBaseTemp(x, y);
            const obs = getObstacle(x, y);
            const wb = (envWindBoost[y] && envWindBoost[y][x]) || 0;
            const dissRate = obs === 'water' ? (0.08 * (1 + 1.2 * wb)) : (0.045 * (1 + 2.4 * wb + 0.35 * wb * wb));
            const tVal = baseT + (advected[y][x] - baseT) * Math.exp(-dissRate * dt);
            envTempGrid[y][x] = Math.max(-40, Math.min(1200, Math.abs(tVal - baseT) < 0.01 ? baseT : tVal));
            if (envWindBoost[y]) envWindBoost[y][x] *= Math.exp(-6.0 * dt);
            if (envWindBoost[y] && envWindBoost[y][x] < 0.02) {
              envWindBoost[y][x] = 0;
              if (envWindDir[y]) envWindDir[y][x] = -1;
            }
          }
        }
      }

      function storageItemKey(entry) {
        return typeof entry === 'string' ? entry : entry.type;
      }

      function storageItemTemp(entry) {
        return (typeof entry === 'object' && entry && typeof entry.temp === 'number') ? entry.temp : AMBIENT_TEMP;
      }

      function itemLabel(itemKey) {
        const def = ITEMS[itemKey];
        if (!def) return itemKey;
        return def.formula ? `${def.name}(${def.formula})` : def.name;
      }

      function getItemVolumeCm3(itemKey) {
        const def = ITEMS[itemKey];
        if (!def || !def.density) return 0;
        return def.massG / def.density;
      }

      function formatVolume(cm3) {
        const v = Math.max(0, Number(cm3) || 0);
        if (v >= 1000000) {
          const m3 = v / 1000000;
          return (m3 >= 100 ? m3.toFixed(0) : m3 >= 10 ? m3.toFixed(1) : m3.toFixed(2)).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1') + 'm³';
        }
        if (v >= 1000) {
          const l = v / 1000;
          return (l >= 100 ? l.toFixed(0) : l >= 10 ? l.toFixed(1) : l.toFixed(2)).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1') + 'L';
        }
        return (v >= 100 ? v.toFixed(0) : v.toFixed(1)).replace(/\.0$/, '') + 'cm³';
      }

      function getBeltItemMetrics(itemObj) {
        if (!itemObj || !ITEMS[itemObj.type]) return null;
        const def = ITEMS[itemObj.type];
        const amount = (typeof itemObj.amount === 'number' && itemObj.amount > 0) ? itemObj.amount : 1;
        const massG = (typeof itemObj.massG === 'number' && itemObj.massG > 0) ? itemObj.massG : (def.massG * amount);
        const volCm3 = def.density ? (massG / def.density) : 0;
        const temp = typeof itemObj.temp === 'number' ? itemObj.temp : AMBIENT_TEMP;
        const state = getMatterState(itemObj.type, temp);
        return { def, amount, massG, volCm3, density: def.density, temp, state };
      }

      function formatMass(grams) {
        const g = Math.max(0, Number(grams) || 0);
        if (g >= 1000000) {
          const t = g / 1000000;
          return (t >= 100 ? t.toFixed(0) : t >= 10 ? t.toFixed(1) : t.toFixed(2)).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1') + 't';
        }
        if (g >= 1000) {
          const kg = g / 1000;
          return (kg >= 100 ? kg.toFixed(0) : kg.toFixed(1)).replace(/\.0$/, '') + 'kg';
        }
        return Math.round(g) + 'g';
      }

      // Emergent Physics & Chemistry Rule Engine (strict molar stoichiometry for 500g coal & 1000g ore)
      const EMERGENT_RULES = [
        {
          id: 'water_vaporization',
          name: '水相变汽化',
          isPhysical: true,
          minTempC: 100,
          useBoilPoint: 'water',
          duration: 1.2,
          solidInputs: null,
          liquidInputs: { water: 0.5 },   // 500g H2O(l) = 27.75 mol
          gasInputs: null,
          primaryOutput: null,
          gasOutputs: { steam: 680 },     // 680 SL H2O(g) ≈ 500g (mass conserved)
          deltaTempC: -35,
          equation: 'H₂O(l) === H₂O(g)',
          condition: 'T ≥ 沸点(P) · 物理相变 · 吸热 -35°C',
          summary: '0.5L 水(500g) → 680SL 高温水蒸气（质量严格守恒）'
        },
        {
          id: 'iron_melting',
          name: '铁熔化',
          isPhysical: true,
          equation: 'Fe(s) === Fe(l)',
          condition: 'T ≥ 1538°C · 物理相变 · 吸热 -40°C',
          minTempC: 1538,
          duration: 1.4,
          solidInputs: { iron_ingot: 1 },
          liquidOutputs: { molten_iron: 1.0 },
          deltaTempC: -40,
          badgeText: '物理相变',
          badgeColor: '#fb7185',
          note: '电热腔设 1750°C 或「无上限」即可将铁锭熔为液态铁，经隔热管送入铸造机成型或与其他金属混成合金。'
        },
        {
          id: 'copper_melting',
          name: '铜熔化',
          isPhysical: true,
          equation: 'Cu(s) === Cu(l)',
          condition: 'T ≥ 1085°C · 物理相变 · 吸热 -30°C',
          minTempC: 1085,
          duration: 1.2,
          solidInputs: { copper_ingot: 1 },
          liquidOutputs: { molten_copper: 1.0 },
          deltaTempC: -30,
          badgeText: '物理相变',
          badgeColor: '#f97316',
          note: '电热腔设 1300°C 及以上即可熔化铜锭，可单独铸造铜齿轮或与液态铁混合铸造铁铜合金齿轮。'
        },
        {
          id: 'feo_melting',
          name: '氧化亚铁熔化',
          isPhysical: true,
          equation: 'FeO(s) === FeO(l)',
          condition: 'T ≥ 1377°C · 物理相变 · 吸热 -35°C',
          minTempC: 1377,
          duration: 1.3,
          solidInputs: { feo: 1 },
          liquidOutputs: { molten_feo: 1.0 },
          deltaTempC: -35,
          badgeText: '物理相变',
          badgeColor: '#a8a29e',
          note: '高温熔融氧化亚铁，可直接浇铸或与其他熔融介质混合。'
        },
        {
          id: 'galena_smelting',
          name: '方铅矿氧化炼铅',
          isPhysical: false,
          minTempC: 550,
          duration: 1.4,
          solidInputs: { galena_ore: 1 },
          liquidInputs: null,
          gasInputs: { o2: 240 },
          primaryOutput: 'lead_ingot',
          solidOutputs: ['lead_ingot'],
          gasOutputs: { so2: 240 },
          deltaTempC: 95,
          equation: 'PbS + O₂ === Pb + SO₂',
          condition: 'T ≥ 550°C · 氧化放热 +95°C · 副产 SO₂ 可制硫酸',
          summary: '方铅矿(1kg) + 240SL O₂ → 铅锭(866g) + 240SL SO₂'
        },
        {
          id: 'lead_dioxide_roasting',
          name: '铅锭氧化制二氧化铅',
          isPhysical: false,
          minTempC: 260,
          duration: 1.3,
          solidInputs: { lead_ingot: 1 },
          liquidInputs: null,
          gasInputs: { o2: 180 },
          primaryOutput: 'pbo2',
          solidOutputs: ['pbo2'],
          gasOutputs: null,
          deltaTempC: 35,
          equation: 'Pb + O₂ === PbO₂',
          condition: 'T ≥ 260°C · 需通 O₂ · 制备铅酸电池正极活性料',
          summary: '铅锭(866g) + 180SL O₂ → 二氧化铅(998g)'
        },
        {
          id: 'lead_melting',
          name: '铅熔化',
          isPhysical: true,
          equation: 'Pb(s) === Pb(l)',
          condition: 'T ≥ 328°C · 无氧熔化 · 吸热 -15°C',
          minTempC: 328,
          duration: 1.0,
          solidInputs: { lead_ingot: 1 },
          liquidOutputs: { molten_lead: 1.0 },
          deltaTempC: -15,
          badgeText: '物理相变',
          badgeColor: '#6366f1',
          note: '低熔点金属铅在 328°C 无氧环境下熔化为液态铅，可用于铸造铅合金齿轮。'
        },
        {
          id: 'iron_smelting',
          name: '赤铁矿一氧化碳还原',
          isPhysical: false,
          minTempC: 700,
          duration: 1.5,
          solidInputs: { iron_ore: 1 },
          liquidInputs: null,
          gasInputs: { co: 430 },         // 17.5 mol CO -> 650g Fe (11.64 mol)
          primaryOutput: 'iron_ingot',
          gasOutputs: { co2: 430 },
          deltaTempC: 25,
          equation: 'Fe₂O₃ + 3CO === 2Fe + 3CO₂',
          condition: 'T ≥ 700°C · 还原放热 +25°C',
          summary: '铁矿石(1kg) + 430SL CO → 铁锭(650g) + 430SL CO₂'
        },
        {
          id: 'iron_h2_reduction',
          name: '赤铁矿绿氢直接还原',
          isPhysical: false,
          minTempC: 650,
          duration: 1.5,
          solidInputs: { iron_ore: 1 },
          liquidInputs: null,
          gasInputs: { h2: 430 },
          primaryOutput: 'iron_ingot',
          gasOutputs: { steam: 430 },
          deltaTempC: -20,
          equation: 'Fe₂O₃ + 3H₂ === 2Fe + 3H₂O(g)',
          condition: 'T ≥ 650°C · 零碳还原 · 微吸热 -20°C',
          summary: '铁矿石(1kg) + 430SL H₂ → 铁锭(650g) + 430SL 水蒸气'
        },
        {
          id: 'copper_smelting',
          name: '黄铜矿氧化冶炼',
          isPhysical: false,
          minTempC: 600,
          duration: 1.5,
          solidInputs: { copper_ore: 1 },
          liquidInputs: null,
          gasInputs: { o2: 310 },         // 12.6 mol O2 -> 320g Cu + 360g FeO + 250SL SO2
          primaryOutput: 'copper_ingot',
          solidOutputs: ['copper_ingot', 'feo'],
          gasOutputs: { so2: 250 },
          deltaTempC: 120,
          equation: '2CuFeS₂ + 5O₂ === 2Cu + 2FeO + 4SO₂',
          condition: 'T ≥ 600°C · 氧化放热 +120°C · 需 2 个固出口 + 1 个气出口',
          summary: '铜矿石(1kg) + 310SL O₂ → 铜锭(320g) + 氧化亚铁(360g) + 250SL SO₂'
        },
        {
          id: 'feo_co_reduction',
          name: '氧化亚铁 CO 还原炼铁',
          isPhysical: false,
          minTempC: 650,
          duration: 1.4,
          solidInputs: { feo: 2 },
          liquidInputs: null,
          gasInputs: { co: 250 },
          primaryOutput: 'iron_ingot',
          solidOutputs: ['iron_ingot'],
          gasOutputs: { co2: 250 },
          deltaTempC: 15,
          equation: 'FeO + CO === Fe + CO₂',
          condition: 'T ≥ 650°C · 副产回收 · 微放热 +15°C',
          summary: '2×氧化亚铁(720g) + 250SL CO → 铁锭(650g) + 250SL CO₂'
        },
        {
          id: 'feo_h2_reduction',
          name: '氧化亚铁绿氢还原炼铁',
          isPhysical: false,
          minTempC: 600,
          duration: 1.4,
          solidInputs: { feo: 2 },
          liquidInputs: null,
          gasInputs: { h2: 250 },
          primaryOutput: 'iron_ingot',
          solidOutputs: ['iron_ingot'],
          gasOutputs: { steam: 250 },
          deltaTempC: -15,
          equation: 'FeO + H₂ === Fe + H₂O(g)',
          condition: 'T ≥ 600°C · 零碳副产回收 · 微吸热 -15°C',
          summary: '2×氧化亚铁(720g) + 250SL H₂ → 铁锭(650g) + 250SL 水蒸气'
        },
        {
          id: 'water_gas_reaction',
          name: '高温碳水煤气反应',
          isPhysical: false,
          minTempC: 800,
          duration: 1.5,
          solidInputs: { coal: 1 },       // 500g C = 41.6 mol -> 1020 SL gas
          liquidInputs: null,
          gasInputs: { steam: 1020 },
          primaryOutput: null,
          gasOutputs: { co: 1020, h2: 1020 },
          deltaTempC: -65,
          equation: 'C + H₂O(g) === CO + H₂',
          condition: 'T ≥ 800°C · 强吸热 -65°C',
          summary: '煤炭(500g) + 1020SL 水蒸气 → 1020SL CO + 1020SL H₂'
        },
        {
          id: 'boudouard_reaction',
          name: '布杜阿尔高温还原',
          isPhysical: false,
          minTempC: 850,
          duration: 1.5,
          solidInputs: { coal: 1 },
          liquidInputs: null,
          gasInputs: { co2: 1020 },
          primaryOutput: null,
          gasOutputs: { co: 2040 },
          deltaTempC: -75,
          equation: 'C + CO₂ === 2CO',
          condition: 'T ≥ 850°C · 强吸热 -75°C · CO倍增',
          summary: '煤炭(500g) + 1020SL CO₂ → 2040SL 纯 CO'
        },
        {
          id: 'coal_partial_combustion',
          name: '煤炭限氧不完全燃烧',
          isPhysical: false,
          minTempC: 550,
          duration: 1.4,
          solidInputs: { coal: 1 },
          liquidInputs: null,
          gasInputs: { o2: 510 },         // 510 SL O2 (1020 O-atoms) -> 1020 SL CO (strict O & C conservation)
          highCarbonOrLimitedO2: true,    // triggers if 510<=O2<1020 OR (coal>=2 && T>=650°C)
          primaryOutput: null,
          gasOutputs: { co: 1020 },
          deltaTempC: 85,
          equation: '2C + O₂ === 2CO',
          condition: 'T ≥ 550°C · 限氧(510~1020SL)或高碳氧比(≥2煤且≥650°C) · +85°C',
          summary: '煤炭(500g) + 510SL O₂ → 1020SL 纯 CO（可用管道阀节流或高碳量触发）'
        },
        {
          id: 'coal_complete_combustion',
          name: '煤炭富氧完全燃烧',
          isPhysical: false,
          minTempC: 450,
          duration: 1.4,
          solidInputs: { coal: 1 },
          liquidInputs: null,
          gasInputs: { o2: 1020 },
          primaryOutput: null,
          gasOutputs: { co2: 1020 },
          deltaTempC: 190,
          equation: 'C + O₂ === CO₂',
          condition: 'T ≥ 450°C · 富氧(O₂ ≥ 1020SL) · 强放热 +190°C',
          summary: '煤炭(500g) + 1020SL O₂ → 1020SL CO₂（高放热可自维持腔温）'
        },
        {
          id: 'h2_combustion',
          name: '氢气高温氧化燃烧',
          isPhysical: false,
          minTempC: 500,
          duration: 1.2,
          solidInputs: null,
          liquidInputs: null,
          gasInputs: { h2: 680, o2: 340 },
          primaryOutput: null,
          gasOutputs: { steam: 680 },
          deltaTempC: 220,
          equation: '2H₂ + O₂ === 2H₂O(g)',
          condition: 'T ≥ 500°C · 清洁强放热 +220°C',
          summary: '680SL H₂ + 340SL O₂ → 680SL 高温水蒸气'
        },
        {
          id: 'co2_h2_reduction',
          name: '逆水煤气变换（CO₂碳循环）',
          isPhysical: false,
          minTempC: 700,
          duration: 1.4,
          solidInputs: null,
          liquidInputs: null,
          gasInputs: { co2: 430, h2: 430 },
          primaryOutput: null,
          gasOutputs: { co: 430, steam: 430 },
          deltaTempC: -30,
          equation: 'CO₂ + H₂ === CO + H₂O(g)',
          condition: 'T ≥ 700°C · 吸热 -30°C · 废气再生',
          summary: '430SL CO₂ + 430SL H₂ → 430SL CO + 430SL 水蒸气'
        },
        {
          id: 'sulfuric_acid_synthesis',
          name: '接触法合成硫酸',
          isPhysical: false,
          minTempC: 20,
          duration: 2.0,
          solidInputs: null,
          liquidInputs: { water: 1.5 },
          gasInputs: { so2: 400, o2: 200 },
          primaryOutput: null,
          gasOutputs: null,
          liquidOutputs: { h2so4: 1.6 },
          deltaTempC: 35,
          equation: '2SO₂ + O₂ + 2H₂O === 2H₂SO₄',
          condition: 'T ≥ 20°C · 储罐多相合成（搅拌区加速）· 放热 +35°C',
          summary: '400SL SO₂ + 200SL O₂ + 1.5L 水 → 1.6L 硫酸'
        },
        {
          id: 'methanol_synthesis',
          name: '高压合成气制甲醇',
          isPhysical: false,
          minTempC: 240,
          minPressBar: 5,
          duration: 1.5,
          solidInputs: null,
          liquidInputs: null,
          gasInputs: { co: 300, h2: 600 },
          primaryOutput: null,
          gasOutputs: null,
          liquidOutputs: { ch3oh: 1.4 },
          deltaTempC: 45,
          equation: 'CO + 2H₂ === CH₃OH(l)',
          condition: 'T ≥ 240°C · P ≥ 5bar 加压催化合成（建议背压 8~15bar 并充足 CO/H₂）· 放热 +45°C',
          summary: '300SL CO + 600SL H₂ → 1.4L 液态甲醇'
        },
        {
          id: 'methanol_reforming',
          name: '甲醇水蒸气重整制氢',
          isPhysical: false,
          minTempC: 260,
          duration: 1.4,
          solidInputs: null,
          liquidInputs: { ch3oh: 1.0 },
          gasInputs: { steam: 450 },
          primaryOutput: null,
          gasOutputs: { co2: 260, h2: 780 },
          liquidOutputs: null,
          deltaTempC: -35,
          equation: 'CH₃OH + H₂O(g) === CO₂ + 3H₂',
          condition: 'T ≥ 260°C · 吸热 -35°C · 液态储氢按需重整',
          summary: '1.0L 甲醇 + 450SL 水蒸气 → 260SL CO₂ + 780SL H₂'
        }
      ];

      // Emergent Electrochemical Cell Systems (通用电化学槽涌现体系)
      const ELECTROCHEM_SYSTEMS = {
        h2_o2_fuel_cell: {
          id: 'h2_o2_fuel_cell',
          name: '氢氧燃料电池',
          equation: '2H₂ + O₂ → 2H₂O + 电能',
          voltageV: 1.23,
          maxKW: 160,
          desc: '负极通 H₂、正极通 O₂、槽内加硫酸(满功率)或水(65%功率)及任意电极载体，低温高效直流发电并副产纯水'
        },
        fe_cu_voltaic: {
          id: 'fe_cu_voltaic',
          name: '铁-铜伏打原电池',
          equation: 'Fe + H₂SO₄ → FeSO₄ + H₂↑ + 电能',
          voltageV: 0.78,
          maxKW: 95,
          desc: '负极装铁锭、正极装铜锭、注入硫酸电解液，消耗铁锭与硫酸稳定发电并持续副产氢气(H₂)'
        },
        lead_acid_battery: {
          id: 'lead_acid_battery',
          name: '铅酸蓄电池',
          equation: 'Pb + PbO₂ + 2H₂SO₄ ⇌ 2PbSO₄ + 2H₂O + 电能',
          voltageV: 2.05,
          maxKW: 140,
          desc: '负极装铅锭(Pb)、正极装二氧化铅(PbO₂)、注入硫酸电解液；电网缺电时放电生成硫酸铅与水，电网盈余时自动逆反应充电再生电极与硫酸'
        },
        dmfc_methanol: {
          id: 'dmfc_methanol',
          name: '直接甲醇燃料电池',
          equation: '2CH₃OH + 3O₂ → 2CO₂ + 4H₂O + 电能',
          voltageV: 1.21,
          maxKW: 185,
          desc: '槽内注入液态甲醇(CH₃OH)、通入氧气(O₂)、加硫酸(满功率185kW)或水(130kW)及任意电极载体，高能量密度液态燃料直流发电并排出 CO₂ 与水'
        }
      };

      const CHEMICAL_REACTIONS = {
        coal_combustion: {
          id: 'coal_combustion',
          name: '煤炭完全燃烧',
          machine: 'coal_gen',
          triggerInput: 'coal',
          primaryOutput: null,
          equation: 'C + O₂ === CO₂',
          condition: '点燃 · 发电 80kW'
        },
        water_electrolysis: {
          id: 'water_electrolysis',
          name: '水电解制氢氧',
          machine: 'electrolyzer',
          triggerInput: null,
          primaryOutput: null,
          equation: '2H₂O(l) === 2H₂↑ + O₂↑',
          condition: '通电 40kW · 2:1 摩尔比'
        }
      };
      for (const r of EMERGENT_RULES) {
        CHEMICAL_REACTIONS[r.id] = {
          ...r,
          machine: 'smelter',
          triggerInput: r.solidInputs ? Object.keys(r.solidInputs)[0] : null
        };
      }

      function getReactionByOutput(outputItem) {
        return EMERGENT_RULES.find(r => r.primaryOutput === outputItem) || null;
      }


      const ASSEMBLER_RECIPES = {
        circuit: { id: 'circuit', name: '电路板', inputs: { iron_ingot: 1, copper_ingot: 1 }, time: 2.0 },
        gear:    { id: 'gear',    name: '齿轮组', inputs: { iron_ingot: 2 }, time: 1.7 },
        core:    { id: 'core',    name: '智能核心', inputs: { circuit: 1, gear: 1 }, time: 2.6 }
      };

      const BASE_ORDERS = [
        { item: 'iron_ore',     target: 10, reward: 60 },
        { item: 'copper_ingot', target: 10, reward: 150 },
        { item: 'iron_ingot',   target: 10, reward: 240 },
        { item: 'gear',         target: 10, reward: 320 },
        { item: 'circuit',      target: 12, reward: 480 },
        { item: 'core',         target: 6,  reward: 950 }
      ];

      // Hub fluid delivery coin value (gas: per 1000 SL, liquid: per 10 L)
      const FLUID_HUB_VALUE = {
        h2: 18, co: 14, o2: 12, so2: 10, steam: 6, co2: 3,
        water: 2, h2so4: 28, ch3oh: 36, molten_iron: 22, molten_copper: 26, molten_feo: 14, molten_lead: 20
      };

      // 5-Stage Multi-Dimensional Main Progression (Step 1 v28)
