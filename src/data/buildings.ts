export const COSTS = {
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
  membrane: 55,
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
  solar: 60,
  placeholder: 0,
  turbine: 85,
  hydro_turbine: 70,
  cell: 65,
  regulator: 65,
  relay: 25,
  terminal: 40,
}

export type BuildingId = keyof typeof COSTS
// Only a player-funded machine carries a refundable purchase price.
export function refundFor(b: { type: BuildingId; relic?: string }) {
  return b.relic ? 0 : COSTS[b.type]
}
export function isBuildingId(type: string): type is BuildingId {
  return Object.hasOwn(COSTS, type)
}

export function isBuildable(type: string): type is BuildingId {
  return isBuildingId(type) && type !== 'placeholder' && type !== 'gas_sep' && type !== 'electrolyzer'
}

export const MERGER_MODES = [
  { id: 'alternate', name: '合流输入', short: '合流', desc: '多路阻塞时交替轮流输出' },
  { id: 'sync', name: '同步输入', short: '同步', desc: '需所有已接入方向都有物品才放行' },
  { id: 'prio_left', name: '左侧优先', short: '左优先', desc: '优先输出左侧来料' },
  { id: 'prio_center', name: '中侧优先', short: '中优先', desc: '优先输出正后方来料' },
  { id: 'prio_right', name: '右侧优先', short: '右优先', desc: '优先输出右侧来料' },
  { id: 'random', name: '随机输入', short: '随机', desc: '多路阻塞时随机选择输出' },
]

const baseDemand = {
  miner: 10,
  intake: 10,
  pump: 15,
  gas_sep: 15,
  smelter: 20,
  compressor: 30,
  assembler: 35,
  electrolyzer: 40,
  caster: 25,
} satisfies Partial<Record<BuildingId, number>>
export const POWER_DEMAND: typeof baseDemand & Partial<Record<BuildingId, number>> = baseDemand

export const SOLAR_OUTPUT = 25

export const RELAY_RANGE = 8.0

export const TERMINAL_LINK_RANGE = 6.5

export const TERMINAL_SUPPLY_RADIUS = 3.5

export const BUILDING_NAMES: Record<BuildingId, string> = {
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
  steam_trap: '排液口',
  tank: '普通储罐',
  hp_tank: '高压储罐',
  compressor: '压缩机',
  regulator: '减压阀',
  gas_sep: '气体分离阀（旧）',
  membrane: '膜分离器',
  electrolyzer: '电解槽（旧）',
  vent: '排气口',
  heat_pipe: '导热管',
  heat_exchanger: '换热器',
  solar: '太阳能发电机',
  placeholder: '占位方块',
  turbine: '气轮发电机',
  hydro_turbine: '水轮发电机',
  bridge: '通用运输桥',
  tank_ext: '储罐扩展模块',
  insulated_pipe: '隔热管道',
  caster: '铸造机',
  cell: '电化学槽',
  relay: '无线输电中继器',
  terminal: '无线输电终端',
}
