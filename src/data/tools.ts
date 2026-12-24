import { isBuildable, type BuildingId } from './buildings'
export type Tool = BuildingId | 'pan' | 'demolish'
export function isTool(value: string): value is Tool {
  return value === 'pan' || value === 'demolish' || isBuildable(value)
}
export const categories: Record<string, { label: string; items: BuildingId[] }> = {
  prod: { label: '采集', items: ['miner', 'pump', 'intake'] },
  craft: {
    label: '加工',
    items: ['furnace', 'smelter', 'chamber_ext', 'assembler', 'caster', 'membrane'],
  },
  logistics: { label: '固体', items: ['belt', 'insulated_belt', 'splitter', 'merger', 'bridge'] },
  fluid: {
    label: '流体',
    items: ['pipe', 'hp_pipe', 'insulated_pipe', 'valve', 'compressor', 'regulator', 'vent', 'steam_trap'],
  },
  storage: { label: '仓储', items: ['storage', 'packer', 'bottler', 'tank', 'hp_tank', 'tank_ext'] },
  heat: { label: '热力', items: ['heat_pipe', 'heat_exchanger'] },
  power: {
    label: '电力',
    items: ['solar', 'terminal', 'relay', 'turbine', 'hydro_turbine', 'cell'],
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
  membrane: '后接气源 · 前出渗透气 · 右出尾气',
  intake: '抽取当地混合气，可切换为环境鼓风',
  regulator: '高压进、低压出 · 节流不发电',
  turbine: '蒸汽做功，或换用膨胀叶轮制冷',
  cell: '接电网和介质，设置放电、充电或电解',
  chamber_ext: '紧贴反应腔',
  tank_ext: '紧贴储罐',
  assembler: '放置后选配方',
  splitter: '可覆盖传送带',
  valve: '可覆盖低压管',
  vent: '只排气体',
  steam_trap: '接低压管 · 箭头朝水池或储罐',
}
