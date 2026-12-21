import type { Box, Direction } from '@/core/types/building'
import type { BuildingId } from '@/data/buildings'
export interface BlueprintTile {
  c: number
  r: number
  type: BuildingId | 'hub'
  name: string
  state?: string
  dir?: Direction
  itemColor?: string
  fluidColor?: string
  modRole?: string
  gOut?: Direction
  sOut?: Direction
  topPortMask?: number
}
export interface Blueprint {
  title: string
  cols: number
  rows: number
  caption: string
  wires?: Box[]
  terrains?: { c: number; r: number; kind: 'water' | 'iron_ore' | 'coal' | 'galena_ore' | 'copper_ore' }[]
  tiles: BlueprintTile[]
}
export const BLUEPRINTS = {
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
    caption: '炼铜同时产出铜锭、FeO 与 SO₂，需拼 1 格扩展腔体提供第 2 个固出口，并按反应式产物分别筛选导出。',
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
} satisfies Record<string, Blueprint>
