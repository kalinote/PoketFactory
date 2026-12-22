import { isBuildingId, type BuildingId } from './buildings'
export type Tool = BuildingId | 'pan' | 'demolish'
export function isTool(value: string): value is Tool {
  return value === 'pan' || value === 'demolish' || isBuildingId(value)
}
export const categories: Record<string, { label: string; items: BuildingId[] }> = {
  prod: { label: '采集', items: ['miner', 'pump', 'intake'] },
  craft: {
    label: '加工',
    items: ['furnace', 'smelter', 'chamber_ext', 'assembler', 'caster', 'electrolyzer', 'gas_sep'],
  },
  logistics: { label: '固体', items: ['belt', 'insulated_belt', 'splitter', 'merger', 'bridge'] },
  fluid: {
    label: '流体',
    items: ['pipe', 'hp_pipe', 'insulated_pipe', 'valve', 'compressor', 'regulator', 'vent'],
  },
  storage: { label: '仓储', items: ['storage', 'packer', 'bottler', 'tank', 'hp_tank', 'tank_ext'] },
  heat: { label: '热力', items: ['heat_pipe', 'heat_exchanger', 'steam_trap'] },
  power: {
    label: '电力',
    items: ['solar', 'terminal', 'relay', 'coal_gen', 'turbine', 'hydro_turbine', 'cell'],
  },
}
export const favorites: BuildingId[] = ['miner', 'belt', 'terminal', 'solar']
export const shortNames: Partial<Record<BuildingId, string>> = {
  solar: '太阳能',
  terminal: '输电端',
  relay: '中继器',
  chamber_ext: '扩展腔体',
  tank_ext: '储罐扩展',
  insulated_belt: '隧道带',
  bridge: '运输桥',
}
export const hints: Partial<Record<BuildingId, string>> = {
  miner: '放在矿脉上',
  pump: '放在水面上',
  belt: '拖动铺设 · 点带转向',
  insulated_belt: '拖动铺设 · 隔热运输',
  pipe: '拖动铺设 · 低压',
  hp_pipe: '拖动铺设 · 高压',
  insulated_pipe: '拖动铺设 · 隔热',
  heat_pipe: '拖动连接热源',
  terminal: '覆盖用电设备',
  relay: '连接两端电网',
  solar: '接入输电端或中继器',
  coal_gen: '送煤发电，可接导热管回收余热',
  cell: '送入电极和介质，箭头朝向产物出口',
  chamber_ext: '紧贴反应腔',
  tank_ext: '紧贴储罐',
  assembler: '放置后选配方',
  splitter: '可覆盖传送带',
  valve: '可覆盖低压管',
}
