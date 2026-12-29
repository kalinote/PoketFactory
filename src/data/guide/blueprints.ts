import type { Box, Direction } from '@/core/types/building'
import { BUILDING_NAMES, type BuildingId } from '@/data/buildings'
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
  heatPortMask?: number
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
      { c: 0, r: 0, type: 'miner', dir: 1, name: '采矿机', state: '置于矿脉上 · 出口→右' },
      {
        c: 1,
        r: 0,
        type: 'belt',
        dir: 1,
        name: '传送带',
        itemColor: '#60a5fa',
        state: '方向→右 · 运送铁矿石',
      },
      { c: 2, r: 0, type: 'storage', name: '缓存箱', state: '左入 / 右出（可选缓冲）' },
      { c: 3, r: 0, type: 'belt', dir: 1, name: '传送带', itemColor: '#60a5fa', state: '方向→右' },
      { c: 4, r: 0, type: 'hub', name: '交易中心 (HUB)', state: '自动收购货物并完成订单' },
    ],
    caption: '采矿机放于矿脉并保持在无线输电端覆盖范围内，用传送带直接连入交易中心即可稳定赚取启动资金。',
  },
  furnace_steam: {
    title: '从煤和水搭出蒸汽电站',
    cols: 4,
    rows: 2,
    tiles: [
      { c: 0, r: 0, type: 'miner', dir: 1, name: '采矿机', state: '采煤送往右侧独立燃料口' },
      {
        c: 1,
        r: 0,
        type: 'furnace',
        dir: 1,
        name: '火炉',
        state: '左燃料、下进水、右流出，背压 5 bar',
        gOut: 1,
      },
      { c: 2, r: 0, type: 'turbine', dir: 1, name: '气轮发电机', state: '热力叶轮，蒸汽从左侧进入' },
      { c: 3, r: 0, type: 'vent', name: '排气口', state: '排走尾汽，防止背压升高' },
      { c: 1, r: 1, type: 'pump', dir: 0, name: '液体泵', state: '从水域供水' },
      { c: 2, r: 1, type: 'terminal', name: '输电端', state: '覆盖矿机、水泵和发电机' },
      { c: 3, r: 1, type: 'solar', name: '太阳能', state: '提供启动电力' },
    ],
    terrains: [
      { c: 0, r: 0, kind: 'coal' },
      { c: 1, r: 1, kind: 'water' },
    ],
    caption:
      '先接太阳能和输电端，启动采矿机与水泵。火炉左面设独立燃料口，下方进水，右侧流出，背压 5 bar。蒸汽做功后必须排气。并联两套机组可冲击 150 kW 持续 15 秒。',
  },
  copper_ext: {
    title: '黄铜矿冶炼 + 扩腔分口',
    cols: 4,
    rows: 2,
    tiles: [
      { c: 0, r: 0, type: 'intake', dir: 1, name: '鼓风机', state: '抽取当地混合气 · 出口→右' },
      {
        c: 1,
        r: 0,
        type: 'smelter',
        sOut: 2,
        name: '电热反应腔',
        state: '温控 750°C · 固出↓下（仅铜锭）',
      },
      {
        c: 2,
        r: 0,
        type: 'chamber_ext',
        modRole: 'port',
        sOut: 2,
        gOut: 1,
        name: '扩展腔体模块',
        state: '接口扩容区 · 固出↓下（仅FeO）· 流出→右',
      },
      { c: 3, r: 0, type: 'vent', name: '排气口', state: '排出氮气、SO₂ 等尾气' },
      { c: 1, r: 1, type: 'belt', dir: 2, itemColor: '#f59e0b', name: '传送带', state: '运出 铜锭(Cu)' },
      {
        c: 2,
        r: 1,
        type: 'belt',
        dir: 2,
        itemColor: '#64748b',
        name: '传送带',
        state: '运出 氧化亚铁(FeO) 去还原炼铁',
      },
    ],
    caption:
      '上方接铜矿，左侧鼓风机约 2000 RPM，热腔设 750°C。铜锭和 FeO 可由同一固口排出。图中增加扩展口分送两种固体，右侧排出混合尾气。',
  },
  syngas: {
    title: '加热煤和水制合成气',
    cols: 3,
    rows: 2,
    tiles: [
      { c: 0, r: 1, type: 'belt', dir: 1, name: '传送带', state: '从煤矿引入固体原料' },
      {
        c: 1,
        r: 1,
        type: 'smelter',
        dir: 1,
        name: '电热反应腔',
        state: '温度 1050°C，背压 9 bar，右侧流出',
        gOut: 1,
      },
      { c: 1, r: 0, type: 'valve', dir: 2, name: '管道阀', state: '上游接水泵，供水阀开度 15%' },
      {
        c: 2,
        r: 1,
        type: 'insulated_pipe',
        dir: 1,
        name: '隔热管道',
        state: '尾气与产物混出，尽量缩短输送距离',
      },
    ],
    terrains: [],
    caption:
      '煤进普通原料口，接入少量水，热腔设 1050°C、背压 9 bar。管线直通交易中心可按组分交付 CO 和 H₂。合成气在热腔内停留还可能继续反应生成甲醇。',
  },
  electro_h2: {
    title: '分极电解水与氢气炼铁',
    cols: 4,
    rows: 3,
    tiles: [
      { c: 0, r: 1, type: 'pump', dir: 1, name: '液体泵', state: '供水' },
      { c: 1, r: 1, type: 'cell', dir: 1, name: '电化学槽', state: '阴极气向东，阳极气向南', gOut: 2 },
      {
        c: 2,
        r: 1,
        type: 'smelter',
        dir: 1,
        name: '电热反应腔',
        state: '750°C 还原铁矿，蒸汽从上方流出',
        sOut: 1,
        gOut: 0,
      },
      { c: 3, r: 1, type: 'belt', dir: 1, name: '传送带', state: '向右运出铁锭' },
      { c: 2, r: 0, type: 'vent', name: '排气口', state: '排出未反应的气体与蒸汽' },
      { c: 1, r: 2, type: 'pipe', dir: 2, name: '低压管道', state: '氧气送往用气端或排气口' },
      { c: 2, r: 2, type: 'belt', dir: 0, name: '传送带', state: '输入铁矿石' },
    ],
    terrains: [{ c: 0, r: 1, kind: 'water' }],
    caption:
      '电化学槽接水和电网，选择外加电解，设 1.8 V 与分极集气。正面氢气进热腔，右侧氧气接管。接通两路后再启动。共室集气会将两者混合。',
  },
  membrane: {
    title: '用膜和压差富集氧气',
    cols: 6,
    rows: 2,
    tiles: [
      { c: 0, r: 0, type: 'intake', dir: 1, name: '鼓风机', state: '按当地组分取气' },
      { c: 1, r: 0, type: 'pipe', dir: 1, name: '低压管道', state: '通往压缩机' },
      { c: 2, r: 0, type: 'compressor', dir: 1, name: '压缩机', state: '耗电增压，注意压缩温升' },
      { c: 3, r: 0, type: 'hp_pipe', dir: 1, name: '高压管道', state: '提高进料侧分压' },
      {
        c: 4,
        r: 0,
        type: 'membrane',
        dir: 1,
        name: '膜分离器',
        state: '聚合物膜，向右出渗透气，向下出滞留气',
        gOut: 2,
      },
      { c: 5, r: 0, type: 'pipe', dir: 1, name: '低压管道', state: '接用气端，观察氧气比例' },
      { c: 4, r: 1, type: 'vent', name: '排气口', state: '为滞留气提供出口' },
    ],
    terrains: [],
    caption:
      '先抽取当地混合气，经压缩机提高压力。膜背面进气，正面接低压管，右侧给滞留气留出路。对比聚合物膜与等渗透膜，观察两边的组分。',
  },
  assembler_line: {
    title: '双料合流自动组装',
    cols: 5,
    rows: 2,
    tiles: [
      { c: 0, r: 0, type: 'belt', dir: 1, itemColor: '#cbd5e1', name: '传送带', state: '输入 铁锭' },
      { c: 0, r: 1, type: 'belt', dir: 1, itemColor: '#f59e0b', name: '传送带', state: '输入 铜锭' },
      { c: 1, r: 0, type: 'merger', dir: 1, name: '合流器', state: '模式:交替合流 · 出口→右' },
      { c: 2, r: 0, type: 'belt', dir: 1, name: '传送带', state: '双料送入组装机' },
      { c: 3, r: 0, type: 'assembler', dir: 1, name: '组装机', state: '配方:电路板 · 出口→右' },
      { c: 4, r: 0, type: 'hub', name: '交易中心 (HUB)', state: '交付高价成品' },
    ],
    caption:
      '组装机除输出口外其余三面均可直接进料，也可先经合流器整理双料，点击组装机可切换齿轮/电路板/核心。',
  },
  split_merge: {
    title: '分流器均分 + 缓存缓冲',
    cols: 4,
    rows: 2,
    tiles: [
      { c: 0, r: 0, type: 'belt', dir: 1, itemColor: '#cbd5e1', name: '传送带', state: '主干供料带' },
      { c: 1, r: 0, type: 'splitter', dir: 1, name: '分流器', state: '前/左/右 3路自动均分' },
      { c: 2, r: 0, type: 'storage', name: '缓存箱', state: '左入 / 右出 · 24格缓冲' },
      { c: 3, r: 0, type: 'assembler', dir: 1, name: '组装机', state: '支路 1 下游设备' },
      { c: 1, r: 1, type: 'smelter', sOut: 2, name: '电热反应腔', state: '支路 2 下游设备' },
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
        name: '传送带',
        state: '南北轴：方向↓下',
      },
      {
        c: 0,
        r: 1,
        type: 'hp_pipe',
        fluidColor: '#f59e0b',
        name: '高压管道',
        state: '东西轴：高压介质',
      },
      {
        c: 1,
        r: 1,
        type: 'bridge',
        name: '通用运输桥',
        state: '南北:传送带 · 东西:高压管道（独立通行）',
      },
      {
        c: 2,
        r: 1,
        type: 'hp_pipe',
        fluidColor: '#f59e0b',
        name: '高压管道',
        state: '东西轴：同种高压管道自动直通',
      },
      {
        c: 1,
        r: 2,
        type: 'belt',
        dir: 2,
        itemColor: '#cbd5e1',
        name: '传送带',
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
      { c: 0, r: 0, type: 'pipe', fluidColor: '#a78bfa', name: '低压管道', state: '通入高温 CO 气体' },
      {
        c: 1,
        r: 0,
        type: 'tank',
        fluidColor: '#a78bfa',
        topPortMask: 1,
        name: '普通储罐',
        state: '下底出铁锭 · 上顶排气 · 罐内还原 FeO+CO→Fe',
      },
      {
        c: 2,
        r: 0,
        type: 'tank_ext',
        modRole: 'stir',
        topPortMask: 2,
        name: '储罐扩展模块',
        state: '搅拌反应区(+35%速率) · 右顶进FeO',
      },
      {
        c: 3,
        r: 0,
        type: 'belt',
        dir: 3,
        itemColor: '#64748b',
        name: '传送带',
        state: '方向←左 · 送入 氧化亚铁(FeO)',
      },
      {
        c: 1,
        r: 1,
        type: 'belt',
        dir: 2,
        itemColor: '#cbd5e1',
        name: '传送带',
        state: '方向↓下 · 底部口稳定输出铁锭',
      },
    ],
    caption:
      '固体进料口可设「顶」、出固体/重液口设「底」；点「+ 扩展储罐」拼搅拌/扩容模块，点「观察」看实时分层。',
  },
  hp_liquefy: {
    title: '高压储罐压缩与冷却液化',
    cols: 5,
    rows: 2,
    tiles: [
      { c: 0, r: 0, type: 'pipe', fluidColor: '#94a3b8', name: '低压管道', state: '输入低压 CO₂ 气体' },
      { c: 1, r: 0, type: 'compressor', dir: 1, name: '压缩机', state: '30kW · 低压→高压升压' },
      {
        c: 2,
        r: 0,
        type: 'hp_pipe',
        fluidColor: '#94a3b8',
        name: '高压管道',
        state: '耐压 80bar · 经下方换热器降温',
      },
      {
        c: 3,
        r: 0,
        type: 'hp_tank',
        fluidColor: '#38bdf8',
        name: '高压储罐',
        state: '≤31°C 且 >64.3bar 时 CO₂ 自动液化',
      },
      { c: 4, r: 0, type: 'regulator', dir: 1, name: '减压阀', state: '节流降压，不发电' },
      { c: 2, r: 1, type: 'heat_exchanger', name: '换热器', state: '紧贴高压管自然散热降温' },
    ],
    caption:
      '压缩机将低压气送入高压管网，配合换热器冷却至 31°C 以下且压强超 64.3bar 时，CO₂ 在高压罐内自动液化储存。',
  },
  steam_trap_hx: {
    title: '回收余热制蒸汽，用排液口防止积液',
    cols: 5,
    rows: 3,
    terrains: [{ c: 0, r: 0, kind: 'water' }],
    tiles: [
      { c: 0, r: 0, type: 'pump', dir: 1, name: '液体泵', state: '抽水送入受热管道' },
      {
        c: 1,
        r: 0,
        type: 'pipe',
        fluidColor: '#38bdf8',
        name: '低压管道',
        state: '受热达沸点触发管内自发汽化',
      },
      { c: 2, r: 0, type: 'pipe', fluidColor: '#e2e8f0', name: '低压管道', state: '输送蒸汽至下游' },
      { c: 3, r: 0, type: 'turbine', dir: 1, name: '气轮发电机', state: '蒸汽驱动发电' },
      { c: 0, r: 1, type: 'furnace', name: '高温火炉', state: '提供余热热源' },
      { c: 1, r: 1, type: 'heat_exchanger', name: '换热器', state: '将火炉热能传导给上方水管' },
      {
        c: 2,
        r: 1,
        type: 'steam_trap',
        dir: 2,
        name: BUILDING_NAMES.steam_trap,
        state: '将冷凝水送入下方储罐，防止液封',
      },
      { c: 2, r: 2, type: 'tank', name: '储罐', state: '接收冷凝水，满罐时及时排空或接回水管' },
      { c: 4, r: 0, type: 'vent', name: '排气口', state: '为轮机排汽保留出口' },
    ],
    caption: '用换热器把高温腔的余热导给水管。把排液口接在蒸汽管旁，箭头朝向储罐。积液时检查储罐余量与背压。',
  },
  hydro_power: {
    title: '泵送回路与水轮取功',
    cols: 4,
    rows: 1,
    terrains: [
      { c: 0, r: 0, kind: 'water' },
      { c: 3, r: 0, kind: 'water' },
    ],
    tiles: [
      { c: 0, r: 0, type: 'pump', dir: 1, name: '液体泵', state: '置于水域 · 消耗电力增压' },
      { c: 1, r: 0, type: 'pipe', fluidColor: '#38bdf8', name: '低压管道', state: '输送有压液体' },
      {
        c: 2,
        r: 0,
        type: 'hydro_turbine',
        dir: 1,
        name: '水轮发电机',
        state: '液体实际流过后回收部分能量',
      },
      {
        c: 3,
        r: 0,
        type: 'pipe',
        fluidColor: '#0284c7',
        name: '低压回水/直排水域',
        state: '前方直排水域或接低压管回流',
      },
    ],
    caption:
      '这个回路用来比较泵耗和发电量。若要用落差供电，改从高池的低位双向液口供液，出口通向低池。详见「结构建议 → 小水电」。',
  },
  waste_distillation: {
    title: '用蒸汽尾热分离水和甲醇',
    cols: 6,
    rows: 3,
    tiles: [
      {
        c: 0,
        r: 1,
        type: 'furnace',
        dir: 1,
        name: '火炉',
        state: '左面独立进煤，下方进水，右侧出蒸汽，背压 5 bar',
        gOut: 1,
      },
      { c: 0, r: 2, type: 'tank', name: '普通储罐', state: '装水 60 L 供给火炉' },
      { c: 1, r: 1, type: 'turbine', dir: 1, name: '气轮发电机', state: '热力叶轮做功，向右排汽' },
      { c: 2, r: 1, type: 'insulated_pipe', dir: 1, name: '隔热管道', state: '尾汽向上排出，向右供热' },
      { c: 2, r: 0, type: 'vent', name: '排气口', state: '疏通排汽' },
      { c: 3, r: 1, type: 'heat_pipe', name: '导热管', state: '向原液罐传热' },
      {
        c: 4,
        r: 1,
        type: 'tank',
        dir: 1,
        name: '原液罐',
        state: '水和甲醇各 20 L，右侧设顶口',
        topPortMask: 2,
        fluidColor: '#b87331',
      },
      {
        c: 5,
        r: 1,
        type: 'tank',
        dir: 1,
        name: '冷凝罐',
        state: '左侧设顶口，接收混合蒸气并冷凝',
        topPortMask: 8,
      },
      {
        c: 5,
        r: 0,
        type: 'heat_exchanger',
        dir: 1,
        name: '换热器',
        state: '下侧仅导热，向环境散热',
        heatPortMask: 4,
      },
      {
        c: 5,
        r: 2,
        type: 'heat_exchanger',
        dir: 1,
        name: '换热器',
        state: '上侧仅导热，向环境散热',
        heatPortMask: 1,
      },
    ],
    terrains: [],
    caption:
      '独立燃料口进煤，火炉下方供水。气轮机做功后，尾汽走隔热管向上排气，余热经导热管送入原液罐。两罐相邻面都用顶口（蓝点）。冷凝罐上下仅导热（橙条），关闭朝交易中心的出口。比较两罐甲醇占比，再断开导热管。',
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
      { c: 0, r: 0, type: 'solar', name: '太阳能发电机', state: '+25kW · 需在6.5~8格内联网' },
      { c: 2, r: 0, type: 'relay', name: '无线中继器', state: '远距离桥接（半径 8 格）· 不直接供电' },
      { c: 4, r: 0, type: 'terminal', name: '无线输电端', state: '向周边 3.5 格圆形范围机器无线供电' },
    ],
    caption:
      '发电设施先并入中继器或输电端，远距离用中继器（8格）接力，最后由无线输电端（3.5格范围）向机器供电。',
  },
} satisfies Record<string, Blueprint>
