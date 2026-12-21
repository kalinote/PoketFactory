import {
  BELT_SPEED,
  CELL_MAX_KW,
  CHAMBER_EXT_VOL_L,
  ELECTROLYZER_WATER_LS,
  FURNACE_BURN_TIME,
  GAS_SEP_RATE_SLS,
  HIGH_MAX_BAR,
  HYDRO_MAX_KW,
  INTAKE_MAX_RPM,
  INTAKE_MIN_RPM,
  LOW_MAX_BAR,
  MINER_TIME,
  PACKER_MAX_ITEMS,
  PIPE_CAP_L,
  PUMP_RATE_LS,
  REGULATOR_MAX_KW,
  STEAM_TRAP_RATE_LS,
  STORAGE_CAP,
  TANK_CAP_L,
  TANK_SOLID_CAP,
  TURBINE_MAX_KW,
  VENT_RATE_SLS,
} from '@/data/balance'
import { COSTS, POWER_DEMAND, RELAY_RANGE, SOLAR_OUTPUT, TERMINAL_SUPPLY_RADIUS } from '@/data/buildings'
import { FLUIDS } from '@/data/fluids'
import { bindGuideBlueprintCanvas, renderBlueprintContainer } from '@/ui/guide/blueprints'
import { formatPower } from '@/core/format'
import { ui } from '@/ui/state'

function getGuideBuildings() {
  const BP = {
    mine_deliver: {
      title: '采矿直运交付',
      cols: 5,
      rows: 1,
      terrains: [{ c: 0, r: 0, kind: 'iron_ore' }],
      tiles: [
        { c: 0, r: 0, type: 'miner', dir: 1, name: '⛏️ 采矿机', state: '置于矿脉上 · 出口→右' },
        {
          c: 1,
          r: 0,
          type: 'belt',
          dir: 1,
          name: '➡️ 传送带',
          itemColor: '#60a5fa',
          state: '方向→右 · 运送铁矿石',
        },
        { c: 2, r: 0, type: 'storage', name: '📦 缓存箱', state: '左入 / 右出（可选缓冲）' },
        { c: 3, r: 0, type: 'belt', dir: 1, name: '➡️ 传送带', itemColor: '#60a5fa', state: '方向→右' },
        { c: 4, r: 0, type: 'hub', name: '🏛️ 交易中心 (HUB)', state: '自动收购货物并完成订单' },
      ],
      caption: '采矿机放于矿脉并保持在无线输电端覆盖范围内，用传送带直接连入交易中心即可稳定赚取启动资金。',
    },
    furnace_steam: {
      title: '火炉高压蒸汽发电（朗肯循环）',
      cols: 5,
      rows: 2,
      terrains: [
        { c: 0, r: 0, kind: 'coal' },
        { c: 1, r: 1, kind: 'water' },
      ],
      tiles: [
        { c: 0, r: 0, type: 'miner', dir: 1, name: '⛏️ 采矿机', state: '开采煤炭 · 出口→右' },
        {
          c: 1,
          r: 0,
          type: 'furnace',
          dir: 1,
          name: '🧱 火炉',
          state: '燃煤点火:开 · 背压:15bar · 下入水/左入煤',
        },
        {
          c: 2,
          r: 0,
          type: 'chamber_ext',
          modRole: 'insulate',
          gOut: 1,
          name: '🧩 扩展腔体模块',
          state: '保温增压区 · 流出→右（仅H₂O(g)）',
        },
        { c: 3, r: 0, type: 'turbine', dir: 1, name: '🌀 气轮发电机', state: '入口←左 · 15bar高压蒸汽发电' },
        { c: 4, r: 0, type: 'turbine', dir: 1, name: '🌀 气轮发电机', state: '串联二级膨胀 · 吃尽余热' },
        { c: 1, r: 1, type: 'pump', dir: 0, name: '💧 液体泵', state: '置于水域 · 出口↑上供水' },
      ],
      caption:
        '火炉无需通电即可燃煤烧水；拼接「保温增压」并将背压设为 15bar，可直接串联多台气轮发电机稳定发电。',
    },
    copper_ext: {
      title: '黄铜矿冶炼 + 扩腔分口',
      cols: 4,
      rows: 2,
      tiles: [
        { c: 0, r: 0, type: 'intake', dir: 1, name: '🌬️ 鼓风机', state: '鼓入空气 O₂ · 出口→右' },
        {
          c: 1,
          r: 0,
          type: 'smelter',
          sOut: 2,
          name: '🔥 电热反应腔',
          state: '温控 750°C · 固出↓下（仅铜锭）',
        },
        {
          c: 2,
          r: 0,
          type: 'chamber_ext',
          modRole: 'port',
          sOut: 2,
          gOut: 1,
          name: '🧩 扩展腔体模块',
          state: '接口扩容区 · 固出↓下（仅FeO）· 流出→右',
        },
        { c: 3, r: 0, type: 'vent', name: '💨 排气口', state: '排出反应废气 SO₂（或接储罐收集）' },
        { c: 1, r: 1, type: 'belt', dir: 2, itemColor: '#f59e0b', name: '➡️ 传送带', state: '运出 铜锭(Cu)' },
        {
          c: 2,
          r: 1,
          type: 'belt',
          dir: 2,
          itemColor: '#64748b',
          name: '➡️ 传送带',
          state: '运出 氧化亚铁(FeO) 去还原炼铁',
        },
      ],
      caption:
        '炼铜同时产出铜锭、FeO 与 SO₂，需拼 1 格扩展腔体提供第 2 个固出口，并按反应式产物分别筛选导出。',
    },
    iron_co: {
      title: '限氧制 CO + 还原炼铁',
      cols: 5,
      rows: 2,
      tiles: [
        { c: 0, r: 0, type: 'intake', dir: 1, name: '🌬️ 鼓风机', state: '鼓入空气 O₂' },
        {
          c: 1,
          r: 0,
          type: 'valve',
          dir: 1,
          fluidColor: '#22d3ee',
          name: '🎛️ 管道阀',
          state: '开启 · 开度 25%（限氧关键）',
        },
        { c: 2, r: 0, type: 'furnace', gOut: 1, name: '🧱 火炉（造气腔）', state: '燃煤+限氧 → 稳定制取 CO' },
        {
          c: 3,
          r: 0,
          type: 'smelter',
          sOut: 1,
          gOut: 2,
          name: '🔥 电热反应腔',
          state: '温控 750°C · 铁矿+CO→铁锭 · 固出→右 / 流出↓下',
        },
        { c: 4, r: 0, type: 'belt', dir: 1, itemColor: '#cbd5e1', name: '➡️ 传送带', state: '运出 铁锭(Fe)' },
        { c: 3, r: 1, type: 'vent', name: '💨 排气口', state: '排掉废气 CO₂ 防憋压' },
      ],
      caption: '用管道阀调至 25% 限氧送入燃煤火炉稳定产出 CO，再通入装有铁矿石的反应腔还原出铁锭并排掉 CO₂。',
    },
    electro_h2: {
      title: '电解制氢 + 零碳绿氢炼铁',
      cols: 4,
      rows: 2,
      terrains: [{ c: 0, r: 0, kind: 'water' }],
      tiles: [
        { c: 0, r: 0, type: 'pump', dir: 1, name: '💧 液体泵', state: '置于水域 · 向右供水' },
        { c: 1, r: 0, type: 'electrolyzer', dir: 1, name: '⚗️ 电解槽', state: '氢出→右(2H₂) · 氧出↓下(O₂)' },
        { c: 2, r: 0, type: 'smelter', sOut: 1, name: '🔥 电热反应腔', state: '温控 750°C · 铁矿+H₂→铁锭' },
        { c: 3, r: 0, type: 'belt', dir: 1, itemColor: '#cbd5e1', name: '➡️ 传送带', state: '运出 铁锭(Fe)' },
        {
          c: 1,
          r: 1,
          type: 'pipe',
          fluidColor: '#22d3ee',
          name: '🧪 低压管道',
          state: '引出副产纯净 O₂ 供给炼铜',
        },
      ],
      caption: '电解槽通水通电后分口输出纯净 H₂ 与 O₂：H₂ 送去还原铁矿，伴生 O₂ 可直接供给黄铜矿冶炼。',
    },
    gas_sep_loop: {
      title: '混合气提纯分流',
      cols: 4,
      rows: 2,
      tiles: [
        { c: 0, r: 0, type: 'furnace', gOut: 1, name: '🧱 火炉', state: '产出混合气（如 CO + H₂）' },
        {
          c: 1,
          r: 0,
          type: 'gas_sep',
          dir: 1,
          name: '🔬 气体分离阀',
          state: '目标纯气:CO · 纯气→右 / 余气↓下',
        },
        { c: 2, r: 0, type: 'pipe', fluidColor: '#a78bfa', name: '🧪 低压管道', state: '输送提纯后的 CO' },
        { c: 3, r: 0, type: 'tank', fluidColor: '#a78bfa', name: '🛢️ 普通储罐', state: '密闭储存纯气 CO' },
        { c: 1, r: 1, type: 'vent', name: '💨 排气口', state: '排出分离后的余气' },
      ],
      caption: '在气体分离阀详情页选定目标纯气，纯气出口送往产线或储罐，余气出口接排气口或下一级分离。',
    },
    assembler_line: {
      title: '双料合流自动组装',
      cols: 5,
      rows: 2,
      tiles: [
        { c: 0, r: 0, type: 'belt', dir: 1, itemColor: '#cbd5e1', name: '➡️ 传送带', state: '输入 铁锭' },
        { c: 0, r: 1, type: 'belt', dir: 1, itemColor: '#f59e0b', name: '➡️ 传送带', state: '输入 铜锭' },
        { c: 1, r: 0, type: 'merger', dir: 1, name: '🔗 合流器', state: '模式:交替合流 · 出口→右' },
        { c: 2, r: 0, type: 'belt', dir: 1, name: '➡️ 传送带', state: '双料送入组装机' },
        { c: 3, r: 0, type: 'assembler', dir: 1, name: '⚙️ 组装机', state: '配方:电路板 · 出口→右' },
        { c: 4, r: 0, type: 'hub', name: '🏛️ 交易中心 (HUB)', state: '交付高价成品' },
      ],
      caption:
        '组装机除输出口外其余三面均可直接进料，也可先经合流器整理双料，点击组装机可切换齿轮/电路板/核心。',
    },
    split_merge: {
      title: '分流器均分 + 缓存缓冲',
      cols: 4,
      rows: 2,
      tiles: [
        { c: 0, r: 0, type: 'belt', dir: 1, itemColor: '#cbd5e1', name: '➡️ 传送带', state: '主干供料带' },
        { c: 1, r: 0, type: 'splitter', dir: 1, name: '🔀 分流器', state: '前/左/右 3路自动均分' },
        { c: 2, r: 0, type: 'storage', name: '📦 缓存箱', state: '左入 / 右出 · 24格缓冲' },
        { c: 3, r: 0, type: 'assembler', dir: 1, name: '⚙️ 组装机', state: '支路 1 下游设备' },
        { c: 1, r: 1, type: 'smelter', sOut: 2, name: '🔥 电热反应腔', state: '支路 2 下游设备' },
      ],
      caption: '分流器、合流器和缓存箱均可直接覆盖现有传送带建造，轻松实现一拖多供料与峰值缓冲。',
    },
    bridge_cross: {
      title: '通用运输桥十字跨越',
      cols: 3,
      rows: 3,
      tiles: [
        {
          c: 1,
          r: 0,
          type: 'belt',
          dir: 2,
          itemColor: '#cbd5e1',
          name: '➡️ 传送带',
          state: '南北轴：方向↓下',
        },
        {
          c: 0,
          r: 1,
          type: 'hp_pipe',
          fluidColor: '#f59e0b',
          name: '🟨 高压管道',
          state: '东西轴：高压介质',
        },
        {
          c: 1,
          r: 1,
          type: 'bridge',
          name: '🌉 通用运输桥',
          state: '南北:传送带 · 东西:高压管道（独立通行）',
        },
        {
          c: 2,
          r: 1,
          type: 'hp_pipe',
          fluidColor: '#f59e0b',
          name: '🟨 高压管道',
          state: '东西轴：同种高压管道自动直通',
        },
        {
          c: 1,
          r: 2,
          type: 'belt',
          dir: 2,
          itemColor: '#cbd5e1',
          name: '➡️ 传送带',
          state: '南北轴：接收跨桥货物',
        },
      ],
      caption:
        '可直接覆盖在现有传送带或管道上建造！南北与东西双轴完全独立，只要每轴两端为同种传输方式即自动直通。',
    },
    tank_reactor: {
      title: '多相储罐反应 + 顶底分层排料',
      cols: 4,
      rows: 2,
      tiles: [
        { c: 0, r: 0, type: 'pipe', fluidColor: '#a78bfa', name: '🧪 低压管道', state: '通入高温 CO 气体' },
        {
          c: 1,
          r: 0,
          type: 'tank',
          fluidColor: '#a78bfa',
          topPortMask: 1,
          name: '🛢️ 普通储罐',
          state: '下底出铁锭 · 上顶排气 · 罐内还原 FeO+CO→Fe',
        },
        {
          c: 2,
          r: 0,
          type: 'tank_ext',
          modRole: 'stir',
          topPortMask: 2,
          name: '🧱 储罐扩展模块',
          state: '搅拌反应区(+35%速率) · 右顶进FeO',
        },
        {
          c: 3,
          r: 0,
          type: 'belt',
          dir: 3,
          itemColor: '#64748b',
          name: '➡️ 传送带',
          state: '方向←左 · 送入 氧化亚铁(FeO)',
        },
        {
          c: 1,
          r: 1,
          type: 'belt',
          dir: 2,
          itemColor: '#cbd5e1',
          name: '➡️ 传送带',
          state: '方向↓下 · 底部口稳定输出铁锭',
        },
      ],
      caption:
        '固体进料口可设「顶」、出固体/重液口设「底」；点「➕ 扩展储罐」拼搅拌/扩容模块，点「🔬 观察」看实时分层。',
    },
    hp_liquefy: {
      title: '高压储罐压缩与冷却液化',
      cols: 5,
      rows: 2,
      tiles: [
        { c: 0, r: 0, type: 'pipe', fluidColor: '#94a3b8', name: '🧪 低压管道', state: '输入低压 CO₂ 气体' },
        { c: 1, r: 0, type: 'compressor', dir: 1, name: '🗜️ 压缩机', state: '30kW · 低压→高压升压' },
        {
          c: 2,
          r: 0,
          type: 'hp_pipe',
          fluidColor: '#94a3b8',
          name: '🟨 高压管道',
          state: '耐压 80bar · 经下方换热器降温',
        },
        {
          c: 3,
          r: 0,
          type: 'hp_tank',
          fluidColor: '#38bdf8',
          name: '🔋 高压储罐',
          state: '≤31°C 且 >64.3bar 时 CO₂ 自动液化',
        },
        { c: 4, r: 0, type: 'regulator', dir: 1, name: '🌀 减压阀', state: '高压→低压并回收膨胀电能' },
        { c: 2, r: 1, type: 'heat_exchanger', name: '🌡️ 换热器', state: '紧贴高压管自然散热降温' },
      ],
      caption:
        '压缩机将低压气送入高压管网，配合换热器冷却至 31°C 以下且压强超 64.3bar 时，CO₂ 在高压罐内自动液化储存。',
    },
    steam_trap_hx: {
      title: '换热器余热汽化 + 疏水阀防液封',
      cols: 4,
      rows: 2,
      terrains: [{ c: 0, r: 0, kind: 'water' }],
      tiles: [
        { c: 0, r: 0, type: 'pump', dir: 1, name: '💧 液体泵', state: '抽水送入受热管道' },
        {
          c: 1,
          r: 0,
          type: 'pipe',
          fluidColor: '#38bdf8',
          name: '🧪 低压管道',
          state: '受热达沸点触发管内自发汽化',
        },
        { c: 2, r: 0, type: 'pipe', fluidColor: '#e2e8f0', name: '🧪 低压管道', state: '输送蒸汽至下游' },
        { c: 3, r: 0, type: 'turbine', dir: 1, name: '🌀 气轮发电机', state: '蒸汽驱动发电' },
        { c: 0, r: 1, type: 'furnace', name: '🧱 高温火炉', state: '提供余热热源' },
        { c: 1, r: 1, type: 'heat_exchanger', name: '🌡️ 换热器', state: '将火炉热能传导给上方水管' },
        {
          c: 2,
          r: 1,
          type: 'steam_trap',
          dir: 2,
          name: '🚰 疏水阀',
          state: '自动排掉上方管道冷凝水，防液封',
        },
      ],
      caption:
        '换热器可把高温腔余热导给水管实现零燃料汽化；蒸汽管道旁贴一颗疏水阀可自动排掉冷凝水，防止管路液封。',
    },
    electrochem_cell: {
      title: '电化学槽多相供料与并网结构',
      cols: 5,
      rows: 3,
      tiles: [
        {
          c: 0,
          r: 0,
          type: 'tank',
          fluidColor: '#facc15',
          name: '🛢️ 普通储罐 (制酸)',
          state: '通入 SO₂+O₂+水合成硫酸(H₂SO₄)，底口供液',
        },
        {
          c: 1,
          r: 0,
          type: 'pipe',
          fluidColor: '#facc15',
          name: '🧪 低压管道 (电解液)',
          state: '输送硫酸(H₂SO₄)或纯水/甲醇至电化学槽',
        },
        {
          c: 2,
          r: 0,
          type: 'pipe',
          fluidColor: '#facc15',
          name: '🧪 低压管道 (电解液)',
          state: '从非输出面自动注入槽内电解液腔(上限20L)',
        },
        {
          c: 4,
          r: 0,
          type: 'terminal',
          name: '⚡ 无线输电端',
          state: '6.5格内自动并网供电；铅酸模式下自动双向调峰充放电',
        },
        {
          c: 0,
          r: 1,
          type: 'belt',
          dir: 1,
          itemColor: '#94a3b8',
          name: '➡️ 传送带 (电极供料)',
          state: '方向→右 · 送入负极(Pb/Fe)或电极载体',
        },
        {
          c: 1,
          r: 1,
          type: 'belt',
          dir: 1,
          itemColor: '#a78bfa',
          name: '➡️ 传送带 (电极合流)',
          state: '方向→右 · 送入正/负极固体（如 Pb+PbO₂ 或 Fe+Cu）',
        },
        {
          c: 2,
          r: 1,
          type: 'cell',
          dir: 1,
          fluidColor: '#a3e635',
          name: '🔋 电化学槽',
          state: '方向→右 · 按装填自动涌现铅酸/甲醇/氢氧/铁铜 4 种体系',
        },
        {
          c: 3,
          r: 1,
          type: 'pipe',
          fluidColor: '#38bdf8',
          name: '🧪 低压管道 (副产物)',
          state: '承接前向箭头面排出的副产物（纯水 / H₂ / CO₂）',
        },
        {
          c: 4,
          r: 1,
          type: 'vent',
          name: '💨 排气口',
          state: '排走多余尾气防憋压（如需回收 H₂/纯水可改接储罐）',
        },
        {
          c: 1,
          r: 2,
          type: 'intake',
          dir: 1,
          name: '🌬️ 鼓风机 (O₂)',
          state: '方向→右 · 为氢氧/直接甲醇燃料电池供应氧气(O₂)',
        },
        {
          c: 2,
          r: 2,
          type: 'pipe',
          fluidColor: '#22d3ee',
          name: '🧪 低压管道 (气体口)',
          state: '燃料电池模式下从下方通入 O₂ 或 H₂（上限1600SL）',
        },
      ],
      caption:
        '前向箭头面为副产物(水/H₂/CO₂)排出口，其余三面可自由接传送带与管道：装 Pb+PbO₂+硫酸涌现可逆铅酸蓄电池，通 CH₃OH/H₂+O₂+酸/水(+电极载体)涌现高功率燃料电池，配无线输电端即可并网。',
    },
    hydro_power: {
      title: '高压水力发电闭环',
      cols: 4,
      rows: 1,
      terrains: [
        { c: 0, r: 0, kind: 'water' },
        { c: 3, r: 0, kind: 'water' },
      ],
      tiles: [
        { c: 0, r: 0, type: 'pump', dir: 1, name: '💧 液体泵', state: '置于水域 · 建立 2.8bar 水头' },
        { c: 1, r: 0, type: 'pipe', fluidColor: '#38bdf8', name: '🧪 低压管道', state: '输送高压水流' },
        {
          c: 2,
          r: 0,
          type: 'hydro_turbine',
          dir: 1,
          name: '🌊 水轮发电机',
          state: '利用压差 ΔP≥0.25bar 稳定发电',
        },
        {
          c: 3,
          r: 0,
          type: 'pipe',
          fluidColor: '#0284c7',
          name: '💧 低压回水/直排水域',
          state: '前方直排水域或接低压管回流',
        },
      ],
      caption: '水轮发电机后方接入高水压管道或满液储罐底口，前方直排水域或接低压管，利用水压差稳定输出电能。',
    },
    power_grid: {
      title: '无线电网骨干覆盖',
      cols: 5,
      rows: 1,
      wires: [
        { x1: 0, y1: 0, x2: 2, y2: 0 },
        { x1: 2, y1: 0, x2: 4, y2: 0 },
      ],
      tiles: [
        { c: 0, r: 0, type: 'solar', name: '☀️ 太阳能发电机', state: '+25kW · 需在6.5~8格内联网' },
        { c: 2, r: 0, type: 'relay', name: '📡 无线中继器', state: '远距离桥接（半径 8 格）· 不直接供电' },
        { c: 4, r: 0, type: 'terminal', name: '⚡ 无线输电端', state: '向周边 3.5 格圆形范围机器无线供电' },
      ],
      caption:
        '发电设施先并入中继器或输电端，远距离用中继器（8格）接力，最后由无线输电端（3.5格范围）向机器供电。',
    },
  }

  return [
    {
      k: 'miner',
      cat: 'prod',
      catName: '生产',
      icon: '⛏️',
      name: '采矿机',
      pwr: `-${formatPower(POWER_DEMAND.miner)}`,
      spec: `${MINER_TIME}s/次 · 仅放矿脉`,
      desc: '放置于铁矿、铜矿、煤矿或方铅矿脉上，通电后持续开采原矿并向箭头方向输出。',
      tip: '可直接把输出箭头对准传送带、缓存箱或火炉/反应腔入口实现零距离供料。',
      bp: BP.mine_deliver,
    },
    {
      k: 'pump',
      cat: 'prod',
      catName: '生产',
      icon: '💧',
      name: '液体泵',
      pwr: `-${formatPower(POWER_DEMAND.pump)}`,
      spec: `${PUMP_RATE_LS}L/s · 扬程 2.8bar`,
      desc: `仅可放置在水域上，抽取 ${FLUIDS.water.defaultTemp}°C 液态水并向低压管网或设备供水。`,
      tip: '一台水泵足以同时供给多座火炉或电解槽；串联压缩机可提供高压给水。',
      bp: BP.furnace_steam,
    },
    {
      k: 'intake',
      cat: 'prod',
      catName: '生产',
      icon: '🌬️',
      name: '鼓风机',
      pwr: `-${formatPower(POWER_DEMAND.intake)}`,
      spec: `转速 ${INTAKE_MIN_RPM}~${INTAKE_MAX_RPM} RPM · 供氧/吹风`,
      desc: '支持无级调节目标转速（RPM）的工业鼓风机，吸入环境氧气（O₂）向管道/反应腔供氧，也可切换或自动向地面环境吹风加速局部对流散热。',
      tip: '调低转速或串接管道阀可精准限氧制 CO；对着热区或水边高转速吹风可形成强对流散热风道。',
      bp: BP.iron_co,
    },
    {
      k: 'furnace',
      cat: 'craft',
      catName: '制造',
      icon: '🧱',
      name: '火炉',
      pwr: '0kW (燃煤)',
      spec: `燃煤 ${FURNACE_BURN_TIME}s/煤 · 最高 980°C · 无级背压`,
      desc: '零耗电燃煤热化学反应腔，加煤点火升温至 980°C，支持全部涌现反应、出气背压滑块无级调节与拼接扩展腔体。',
      tip: '不加水干烧可作高温过热器；加水 + 拼「保温增压」+ 调高背压至 15bar 即可作高压蒸汽锅炉。',
      bp: BP.furnace_steam,
    },
    {
      k: 'smelter',
      cat: 'craft',
      catName: '制造',
      icon: '🔥',
      name: '电热反应腔',
      pwr: `-${formatPower(POWER_DEMAND.smelter)}`,
      spec: `无级温控(至1800°C/无上限) · 无级背压`,
      desc: '电控恒温热化学腔室，支持目标温度与背压滑块无级调节，依据实时腔温、腔压与腔内原料自动触发相变与化学反应（含高温冶金、方铅矿炼铅、高压合成气制甲醇与甲醇重整制氢）。',
      tip: '合成甲醇需 T≥240°C 且腔压 P≥5bar（调背压 8~15bar + 充足 CO/H₂）；多产物反应报接口不足时点「➕ 扩展腔体」即可。',
      bp: BP.copper_ext,
    },
    {
      k: 'chamber_ext',
      cat: 'craft',
      catName: '制造',
      icon: '🧩',
      name: '扩展腔体模块',
      pwr: '0kW (无源)',
      spec: `+${CHAMBER_EXT_VOL_L}L/格 · 3种模式`,
      desc: '从火炉或电热腔详情页紧贴拼接，不额外耗电。可切换：接口扩容区、催化加速区（-80°C活化温/+35%速率）、保温增压区（散热减半/+5bar耐压）。',
      tip: '所有扩展格与主腔共享物料，外部面可自由配置固出/流出与按产物筛选。',
      bp: BP.copper_ext,
    },
    {
      k: 'electrolyzer',
      cat: 'craft',
      catName: '制造',
      icon: '⚗️',
      name: '电解槽',
      pwr: `-${formatPower(POWER_DEMAND.electrolyzer)}`,
      spec: `${ELECTROLYZER_WATER_LS}L/s 水 → 2H₂ + O₂`,
      desc: '通电将液态水按 2:1 摩尔比电解为高纯氢气（H₂）与氧气（O₂），四向端口可自由指定氢出/氧出/入/关。',
      tip: '绿氢炼铁无需烧煤制 CO，且伴生氧气可直接拿去冶炼黄铜矿。',
      bp: BP.electro_h2,
    },
    {
      k: 'gas_sep',
      cat: 'craft',
      catName: '制造',
      icon: '🔬',
      name: '气体分离阀',
      pwr: `-${formatPower(POWER_DEMAND.gas_sep)}`,
      spec: `${GAS_SEP_RATE_SLS}SL/s · 端口按气种筛选`,
      desc: '物理膜分离设备，四向端口可自由配置输出方向并在「端口」页为各出口勾选目标纯气（CO/CO₂/O₂/H₂/蒸汽/SO₂），未勾选的气体自动从余气口排出。',
      tip: '支持在端口页为不同出口同时分选多种目标气，一机完成多气路拆分。',
      bp: BP.gas_sep_loop,
    },
    {
      k: 'caster',
      cat: 'craft',
      catName: '制造',
      icon: '🏗️',
      name: '铸造机',
      pwr: `-${formatPower(POWER_DEMAND.caster)}`,
      spec: '统一物质成型 · 任意可液化材质',
      desc: '不限预设材质，可将任意单种或混合液态物质（2.0L/件）按模具冷却凝固成型（如铁、铜、铅、合金、水甚至液态 SO₂），产物熔点、强度、导电率等物理属性由实时成分动态计算。',
      tip: '高温金属经隔热管道送入铸造；低温易熔铸件（如冰或固态 SO₂ 齿轮）建议出料后立即接入「隧道传送带」防止常温融化。',
      bp: {
        title: '熔融金属/合金铸造齿轮',
        cols: 5,
        rows: 2,
        tiles: [
          {
            c: 0,
            r: 0,
            type: 'belt',
            dir: 1,
            itemColor: '#cbd5e1',
            name: '➡️ 传送带',
            state: '送入铁锭/铜锭（可混入多金属）',
          },
          {
            c: 1,
            r: 0,
            type: 'smelter',
            gOut: 1,
            name: '🔥 电热反应腔',
            state: '设 1750°C 或「🔥无上限」熔化金属',
          },
          {
            c: 2,
            r: 0,
            type: 'pipe',
            fluidColor: '#fb7185',
            name: '🧱 隔热管道',
            state: '保温输送高温液态铁/液态铜',
          },
          {
            c: 3,
            r: 0,
            type: 'assembler',
            dir: 1,
            name: '🏗️ 铸造机',
            state: '齿轮模具 · 2.0L 任意液态材质冷却成型',
          },
          {
            c: 4,
            r: 0,
            type: 'hub',
            name: '🏛️ 交易中心 (HUB)',
            state: '按熔点/强度/导电率等物理属性验收交付',
          },
        ],
        caption:
          '任意在实时温压下处于液态的物质（金属、合金、水、液态 SO₂ 等）均可送入铸造机凝固成型，并按实时物性指标验收；易熔成品请用隧道传送带隔热输送。',
      },
    },
    {
      k: 'assembler',
      cat: 'craft',
      catName: '制造',
      icon: '⚙️',
      name: '组装机',
      pwr: `-${formatPower(POWER_DEMAND.assembler)}`,
      spec: '电路板 / 智能核心',
      desc: '将固态金属锭与铸造齿轮等中间件合成为电路板或智能核心（齿轮已改为铸造工艺）。',
      tip: '除输出箭头一面外，其余三面都可直接接传送带同时送入不同原料。',
      bp: BP.assembler_line,
    },
    {
      k: 'belt',
      cat: 'logi',
      catName: '物流',
      icon: '➡️',
      name: '传送带',
      pwr: '0kW',
      spec: `${BELT_SPEED} 格/秒 · 暴露换热`,
      desc: '运送各类固态矿石、金属锭与成品，暴露在空气中会与环境温度实时换热；低温铸件在常温下会吸热融化。',
      tip: '选中后单指滑动可连续铺设并自动拐弯；分流器、合流器、缓存箱、隧道传送带、运输桥均可直接原位覆盖。',
      bp: BP.mine_deliver,
    },
    {
      k: 'insulated_belt',
      cat: 'logi',
      catName: '物流',
      icon: '🚇',
      name: '隧道传送带',
      pwr: '0kW',
      spec: `${BELT_SPEED} 格/秒 · 完全隔热`,
      desc: '加装陶瓷保温罩的封闭隧道传送带，彻底隔绝带上物品与环境空气及周边建筑的热交换，避免低温铸件融化或高温坯料失温。',
      tip: '可直接覆盖在普通传送带上升级（自动保留货物与材质），输送冰、固态 SO₂ 等低温物品穿行常温/热区时必备。',
      bp: BP.mine_deliver,
    },
    {
      k: 'splitter',
      cat: 'logi',
      catName: '物流',
      icon: '🔀',
      name: '分流器',
      pwr: '0kW',
      spec: '前/左/右 3 路均衡分流',
      desc: '将输入的固体货物按轮询方式均匀分配至前、左、右三个方向的出口。',
      tip: '可直接覆盖在现有传送带上并自动继承方向。',
      bp: BP.split_merge,
    },
    {
      k: 'merger',
      cat: 'logi',
      catName: '物流',
      icon: '🔗',
      name: '合流器',
      pwr: '0kW',
      spec: '6 种合流调度模式',
      desc: '将多路传送带合并为一路输出，支持轮流合流、同步、左/中/右优先及随机 6 种模式。',
      tip: '组装机双料入料或合并多台矿机产出时非常实用。',
      bp: BP.assembler_line,
    },
    {
      k: 'storage',
      cat: 'logi',
      catName: '物流',
      icon: '📦',
      name: '缓存箱',
      pwr: '0kW',
      spec: `容量 ${STORAGE_CAP} 件 · 四向端口`,
      desc: '固态物料缓冲仓库，四向均可独立设为输入、输出或关闭，支持暂停输出与按项清理。',
      tip: '放在产线拐角可吸收原料波动，也可用作单口进、多口出的分发箱。',
      bp: BP.split_merge,
    },
    {
      k: 'packer',
      cat: 'logi',
      catName: '物流',
      icon: '🎁',
      name: '打包机',
      pwr: '0kW',
      spec: `最多 ${PACKER_MAX_ITEMS} 件/包 · 定时/定量 · 可切换解包`,
      desc: '将最多 16 个固体物品压缩打包成 1 个货包上带运输，大幅提升单条传送带运力；支持「定量发包」与「定时发包」（满载堵塞等定时、无货不发包），并可一键切换为「解包模式」拆包还原。',
      tip: '货包可直接送入交易中心自动拆分结算，或配合灌装机将 16 个流体罐打包成 1 包高速运输。',
      bp: BP.split_merge,
    },
    {
      k: 'bottler',
      cat: 'logi',
      catName: '物流',
      icon: '🧴',
      name: '灌装机',
      pwr: '0kW',
      spec: `10L液 / 100SL气 · 可切换卸罐`,
      desc: '将低压管道中的任意液体或气体（含混合流体）灌装成密封流体罐送上传送带运输；一键切换为「卸罐模式」即可将传送带送来的流体罐排回前方管道。',
      tip: '流体罐既可经传送带直交交易中心，也可进一步送入打包机 16 罐合 1 包长距离运送。',
      bp: BP.split_merge,
    },
    {
      k: 'bridge',
      cat: 'logi',
      catName: '物流',
      icon: '🌉',
      name: '通用运输桥',
      pwr: '0kW',
      spec: '十字立交 · 固/低压/高压通用',
      desc: '南北与东西双轴完全独立跨越，同一轴两端只要属于同种传输方式（传送带、低压管或高压管）即自动直通。',
      tip: '支持直接覆盖在现有传送带、低压管或高压管上建造并自动退还差价，支持多桥连跨。',
      bp: BP.bridge_cross,
    },
    {
      k: 'pipe',
      cat: 'logi',
      catName: '物流',
      icon: '🧪',
      name: '低压管道',
      pwr: '0kW',
      spec: `${PIPE_CAP_L}L · 耐压 ${LOW_MAX_BAR}bar`,
      desc: '输运低压液体或气体（单管内气液互斥），支持管内水↔水蒸气零质量损失渐进相变。',
      tip: '不可直接连接高压管道/高压储罐；高温熔融金属建议改用隔热管道。',
      bp: BP.steam_trap_hx,
    },
    {
      k: 'insulated_pipe',
      cat: 'logi',
      catName: '物流',
      icon: '🧱',
      name: '隔热管道',
      pwr: '0kW',
      spec: `${PIPE_CAP_L}L · 散热降为 1/18`,
      desc: '陶瓷保温夹套管道，大幅降低输送过程中的热散失，可与普通低压管、电热腔、储罐与铸造机直接互通。',
      tip: '长距离输送 1538°C 液态铁、1085°C 液态铜或高温过热蒸汽时必备。',
      bp: BP.steam_trap_hx,
    },
    {
      k: 'hp_pipe',
      cat: 'logi',
      catName: '物流',
      icon: '🟨',
      name: '高压管道',
      pwr: '0kW',
      spec: `${PIPE_CAP_L}L · 耐压 ${HIGH_MAX_BAR}bar`,
      desc: '高强度耐压管路，输运高达 80bar 的高压流体与压缩气体，适合高压给水与高压蒸汽传输。',
      tip: '需通过压缩机从低压管网升压进入，或由设了高背压的锅炉直接排出。',
      bp: BP.hp_liquefy,
    },
    {
      k: 'valve',
      cat: 'logi',
      catName: '物流',
      icon: '🎛️',
      name: '管道阀',
      pwr: '0kW',
      spec: '开关 + 25%/50%/100% 节流',
      desc: '单向可控低压阀门，支持一键截断或按 25%/50%/100% 开度精准限流。',
      tip: '直接覆盖在低压管道上即可建造，是稳定控制限氧制 CO 的关键元件。',
      bp: BP.iron_co,
    },
    {
      k: 'steam_trap',
      cat: 'logi',
      catName: '物流',
      icon: '🚰',
      name: '疏水阀',
      pwr: '0kW',
      spec: `${STEAM_TRAP_RATE_LS}L/s 自动疏水`,
      desc: '紧贴低压管道放置，自动抽取并排出管内冷凝形成的液态水，保持蒸汽管路畅通。',
      tip: '长距离蒸汽管道降温冷凝时必备，彻底杜绝液封堵塞。',
      bp: BP.steam_trap_hx,
    },
    {
      k: 'tank',
      cat: 'logi',
      catName: '物流',
      icon: '🛢️',
      name: '普通储罐',
      pwr: '0kW',
      spec: `${TANK_CAP_L}L · 固${TANK_SOLID_CAP}格 · ${LOW_MAX_BAR}bar`,
      desc: '多相缓冲与反应储罐：支持多种固/液/气共存、密度分层浮沉与常温多相反应（如通入 SO₂+O₂+水合成硫酸 H₂SO₄），带「泄压」与四向顶/底/关管口。',
      tip: '点详情页「🔬 观察」可看实时分层剖面动画；拼「搅拌加速」扩展模块可显著加快硫酸合成速率。',
      bp: BP.tank_reactor,
    },
    {
      k: 'hp_tank',
      cat: 'logi',
      catName: '物流',
      icon: '🔋',
      name: '高压储罐',
      pwr: '0kW',
      spec: `${TANK_CAP_L}L · 固${TANK_SOLID_CAP}格 · ${HIGH_MAX_BAR}bar`,
      desc: '高压多相储罐与高压釜，支持 CO₂（>64.3bar）与 SO₂（>3.9bar）常温液化储存、高压反应、泄压开盖与四向顶/底/关管口。',
      tip: '液化 SO₂（1.37 g/cm³）会沉在水底，液化 CO₂（0.77 g/cm³）会浮在水面之上，可用顶/底管口分层抽取。',
      bp: BP.hp_liquefy,
    },
    {
      k: 'tank_ext',
      cat: 'logi',
      catName: '物流',
      icon: '🧱',
      name: '储罐扩展模块',
      pwr: '0kW (无源)',
      spec: '扩容 / 承压 / 搅拌 3 模式',
      desc: '从普通储罐或高压储罐详情页紧贴拼接，自动继承主罐低压/高压属性，可切换扩容增容(+2000L/+12固)、保温承压(+5/+20bar)或搅拌加速(+35%反应速率)。',
      tip: '所有外露面均可独立设置顶/底/关管口，点击「观察」页按总容积实时绘图。',
      bp: BP.tank_reactor,
    },
    {
      k: 'compressor',
      cat: 'logi',
      catName: '物流',
      icon: '🗜️',
      name: '压缩机',
      pwr: `-${formatPower(POWER_DEMAND.compressor)}`,
      spec: '液40L/s · 气520SL/s',
      desc: '将低压管网流体加压送入高压管网；泵送不可压缩液态水高效快速，压缩气体遵循绝热升温且严格遵守能量守恒。',
      tip: '适合用作朗肯循环的高压给水泵，或将 CO₂ 压至 >64bar 送入高压罐液化。',
      bp: BP.hp_liquefy,
    },
    {
      k: 'regulator',
      cat: 'logi',
      catName: '物流',
      icon: '🌀',
      name: '减压阀',
      pwr: `最高 +${formatPower(REGULATOR_MAX_KW)}`,
      spec: '高压→低压 · 膨胀回收发电',
      desc: '将高压管网流体平稳降压释放回低压管网，同时通过绝热膨胀降温并回收部分电能。',
      tip: '后接高压管、前接低压管；降压降温特性也可辅助气体冷却。',
      bp: BP.hp_liquefy,
    },
    {
      k: 'heat_pipe',
      cat: 'logi',
      catName: '物流',
      icon: '🔥',
      name: '导热管',
      pwr: '0kW',
      spec: '高效导热 · 不可运料 · 随距热损',
      desc: '专用高效热传导管道，不运输任何固体或流体，不区分输入输出；连接到的机器接口固定为「导热」，热量始终从高温区向低温区高效传导，并随传导距离产生一定热量损失。',
      tip: '适合把火炉/电热腔的余热远距离引到锅炉、储罐或末端换热器散热；路径越短热损越低，支持跨运输桥铺设。',
      bp: BP.steam_trap_hx,
    },
    {
      k: 'heat_exchanger',
      cat: 'logi',
      catName: '物流',
      icon: '🌡️',
      name: '换热器',
      pwr: '0kW',
      spec: '3态端口(导热通流/仅导热/关) · 气液换热',
      desc: '兼顾固体导热与低压气/液通流的双向换热核心，四面端口可独立切换「🔥导热·通流」「🔥仅导热」「✕已断开」，内部流体与外界空气及周边水域/风道高速双向换热。',
      tip: '让热蒸汽或高温流体直接穿流换热器即可强力散热冷凝；设某面为「仅导热」可在不串流的情况下给相邻腔体或管道传热。',
      bp: BP.steam_trap_hx,
    },
    {
      k: 'vent',
      cat: 'logi',
      catName: '物流',
      icon: '💨',
      name: '排气口',
      pwr: '0kW',
      spec: `${VENT_RATE_SLS}SL/s 自动排气`,
      desc: '将相邻管道、反应腔气口或气分阀余气口的多余气体排入大气，防止憋压停机。',
      tip: '炼铁产生不需要的 CO₂ 或电解槽富余氧气时，末端接一个排气口即可防堵。',
      bp: BP.iron_co,
    },
    {
      k: 'solar',
      cat: 'power',
      catName: '电力',
      icon: '☀️',
      name: '太阳能发电机',
      pwr: `+${formatPower(SOLAR_OUTPUT)}`,
      spec: '零消耗基础电源',
      desc: '无需任何燃料即可全天候稳定输出基础电力，适合前期启动采矿机与水泵。',
      tip: '需放在无线输电端（6.5格内）或无线中继器（8格内）连线范围内才能并网。',
      bp: BP.power_grid,
    },
    {
      k: 'cell',
      cat: 'power',
      catName: '电力',
      icon: '🔋',
      name: '电化学槽',
      pwr: `最高 +${formatPower(CELL_MAX_KW)}`,
      spec: '自由装填电极 + 电解液/燃料',
      desc: '通用电池外壳，按内部装填自动涌现 4 种电化学体系：① 铅(Pb)+二氧化铅(PbO₂)+硫酸 → 可逆铅酸蓄电池(2.05V，+140/-120kW，支持自动调峰/强放/强充)；② 液态甲醇+O₂+硫酸/水 → 直接甲醇燃料电池(最高+185kW，排CO₂与水)；③ H₂+O₂+硫酸/水 → 氢氧燃料电池(最高+160kW)；④ 铁+铜+硫酸 → 铁-铜原电池(+95kW，副产H₂)。',
      tip: '前向箭头面为副产物(H₂/CO₂/水)排出口，其余三面自由接传送带与管道；铅酸模式下电网余电会自动把 PbSO₄ 与水反向充电还原为 Pb + PbO₂ + 硫酸。',
      bp: BP.electrochem_cell,
    },
    {
      k: 'turbine',
      cat: 'power',
      catName: '电力',
      icon: '🌀',
      name: '气轮发电机',
      pwr: `最高 +${formatPower(TURBINE_MAX_KW)}`,
      spec: 'T≥110°C 或 P≥0.4bar',
      desc: '通入高温或高压气体膨胀做功发电，自带转子惯性防抖；支持多台串联梯级利用，纯蒸汽降温后自动冷凝回水。',
      tip: '配合设了「背压:15bar」的火炉锅炉 + 干烧过热器可轻松逼近满载。',
      bp: BP.furnace_steam,
    },
    {
      k: 'hydro_turbine',
      cat: 'power',
      catName: '电力',
      icon: '🌊',
      name: '水轮发电机',
      pwr: `最高 +${formatPower(HYDRO_MAX_KW)}`,
      spec: '液态水 ΔP≥0.25bar',
      desc: '利用液态水流压强差驱动水轮发电，自带转子惯性，前方可直排水域或接低压管回流。',
      tip: '后接高压水管或满液储罐底口，前接水域或低压管道即可稳定输出。',
      bp: BP.hydro_power,
    },
    {
      k: 'relay',
      cat: 'power',
      catName: '电力',
      icon: '📡',
      name: '无线中继器',
      pwr: '0kW',
      spec: `联网半径 ${RELAY_RANGE} 格`,
      desc: '远距离无线电力骨干节点，用于把偏远发电站与主厂区电网连通。',
      tip: '中继器只负责联网不直接向机器供电，末端仍需配合无线输电端覆盖机器。',
      bp: BP.power_grid,
    },
    {
      k: 'terminal',
      cat: 'power',
      catName: '电力',
      icon: '⚡',
      name: '无线输电端',
      pwr: '0kW',
      spec: `供电半径 ${TERMINAL_SUPPLY_RADIUS} 格`,
      desc: '向周围 3.5 格圆形范围内的所有用电机器无线供电，并自动连接 6.5 格内的发电端与中继器。',
      tip: '点顶部 ⚡ 按钮可随时开关电网覆盖范围与连接线可视化。',
      bp: BP.power_grid,
    },
  ]
}

export function renderGuideTab() {
  const listEl = document.getElementById('dynamicGuideList')
  if (!listEl) return
  const all = getGuideBuildings()
  const q = ui.guideQuery.trim().toLowerCase()
  const filtered = all.filter((it) => {
    if (ui.guideFilter !== 'all' && it.cat !== ui.guideFilter) return false
    if (!q) return true
    return `${it.name} ${it.catName} ${it.spec} ${it.desc} ${it.tip} ${it.bp?.title || ''} ${it.k}`
      .toLowerCase()
      .includes(q)
  })

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="guide-block" style="text-align:center;color:#93a4c3;">未找到匹配的建筑指南</div>`
    return
  }

  let openItem = null
  listEl.innerHTML = filtered
    .map((it) => {
      const isOpen = ui.expandedGuideId === it.k
      if (isOpen) openItem = it
      const cost = COSTS[it.k] ?? 0
      const badgeColor = it.pwr.includes('+') ? '#34d399' : it.pwr.includes('-') ? '#fbbf24' : '#94a3b8'
      const detailHtml = isOpen
        ? `
            <div class="recipe-chain">
              <div class="wiki-props">
                <div class="wiki-prop"><span class="wiki-prop-k">建造成本</span><span class="wiki-prop-v" style="color:#fbbf24;">$${cost}</span></div>
                <div class="wiki-prop"><span class="wiki-prop-k">电力属性</span><span class="wiki-prop-v">${it.pwr}</span></div>
                <div class="wiki-prop"><span class="wiki-prop-k">所属分类</span><span class="wiki-prop-v" style="font-family:inherit;">${it.catName}</span></div>
                <div class="wiki-prop"><span class="wiki-prop-k">核心规格</span><span class="wiki-prop-v" style="font-family:inherit;">${it.spec}</span></div>
              </div>
              <div class="chain-row"><span class="chain-label">功能说明:</span><span>${it.desc}</span></div>
              <div class="chain-row"><span class="chain-label">实用技巧:</span><span>${it.tip}</span></div>
              ${renderBlueprintContainer(it.bp)}
            </div>
          `
        : ''
      return `
            <div class="recipe-card ${isOpen ? 'expanded' : ''}" data-gid="${it.k}">
              <div class="recipe-head">
                <div class="recipe-name">
                  <span style="font-size:11px;color:#93a4c3;font-weight:600;">[${it.catName}]</span>
                  <span>${it.icon} ${it.name}</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <div class="recipe-val" style="color:${badgeColor};font-size:11px;white-space:nowrap;">$${cost} · ${it.pwr}</div>
                  <span class="recipe-chevron">▾</span>
                </div>
              </div>
              <div class="recipe-eq" style="color:#93a4c3;font-size:11px;">${it.spec}</div>
              ${detailHtml}
            </div>
          `
    })
    .join('')

  listEl.querySelectorAll('.recipe-card').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.dataset.gid
      ui.expandedGuideId = ui.expandedGuideId === id ? null : id
      renderGuideTab()
    })
  })

  if (openItem && openItem.bp) {
    bindGuideBlueprintCanvas(openItem.bp)
  }
}
export function bindUiGuideBuildings() {
  document.getElementById('guideSearchInput')?.addEventListener('input', (e) => {
    ui.guideQuery = e.target.value || ''
    renderGuideTab()
  })

  document.getElementById('guideFilters')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.filter-pill')
    if (!btn) return
    ui.guideFilter = btn.dataset.gcat || 'all'
    document
      .querySelectorAll('#guideFilters .filter-pill')
      .forEach((b) => b.classList.toggle('active', b === btn))
    renderGuideTab()
  })
}
