import { watershedProfile } from '@/world/watershed'
import { ground } from '@/world/space/geometry'
import type { GameState } from '@/core/types/game'
import type { BuildingId } from '@/data/buildings'
import { EMERGENT_RULES } from '@/data/reactions'
import { couples, splitPaths } from '@/data/electrochem'
import { PHASE_RULES } from '@/data/phase'
import { SOLUTIONS } from '@/data/solutions'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'

export interface Route {
  title: string
  from: string[]
  to: string[]
  tool: BuildingId
  hint: string
  catalyst?: string
  recipe?: string
}
const keys = (map?: Record<string, number> | null) => Object.keys(map ?? {})
// Stable, phase-specific transport keys. A mixed source is usable as a
// reagent, but cannot be sold or described as an isolated pure stream.
export function routes(
  g: GameState,
  rules: readonly import('@/data/reactions').ProcessRule[] = EMERGENT_RULES,
) {
  const list: Route[] = []
  const add = (
    title: string,
    from: string[],
    to: string[],
    tool: BuildingId,
    hint: string,
    recipe?: string,
    catalyst?: string,
  ) => {
    if (to.length) list.push({ title, from, to, tool, hint, recipe, catalyst })
  }
  for (const k of new Set(Object.values(ground(g.world).ores)))
    add('矿脉开采', [], [k], 'miner', '在对应矿脉上放置采矿机，正面接传送带。矿石和加工品分别交付。')
  const sources = new Set<string>()
  for (const b of g.world.space.hydrology?.boundaries ?? [])
    if (b.kind !== 'outflow') for (const k of keys(b.fractions)) if (b.fractions[k]! > 0) sources.add(k)
  if (!g.world.space.hydrology && Object.values(ground(g.world).obstacles).includes('water'))
    for (const key of keys(watershedProfile.fractions)) sources.add(key)
  for (const k of sources)
    add('水域取液', [], [k], 'pump', '在有液体的水域接泵，出口接低压管，供电后送至用料口。')
  const air = ground(g.world).atmosphere.map.base.fractions
  for (const k of keys(air))
    if (air[k]! > 0)
      add(
        '当地混合进气',
        [],
        [k],
        'intake',
        '随当地空气一同进入。需要富集时加压送膜，两侧分别接管，纯度取决于膜与分压。',
        'fluid_air',
      )
  for (const p of splitPaths)
    add(p.reaction.name, [p.feed], [p.cathode.key, p.anode.key], 'cell', p.reaction.condition, p.guideId)
  for (const r of rules) {
    const from = [...keys(r.solidInputs), ...keys(r.liquidInputs), ...keys(r.gasInputs)]
    if (r.contact && !from.includes(r.contact.medium)) from.push(r.contact.medium)
    if (r.spatial?.catalyst && !r.spatial.base) from.push(r.spatial.catalyst.item)
    const to = [
      ...(r.solidOutputs ?? (r.primaryOutput ? [r.primaryOutput] : [])),
      ...keys(r.liquidOutputs),
      ...keys(r.gasOutputs),
    ]
    const thermal = r.heatPerBatch < 0 ? '接热源与导热管' : '留出散热面'
    add(
      r.name,
      from,
      to,
      r.spatial ? 'heat_pipe' : 'smelter',
      r.condition +
        ' · ' +
        thermal +
        (r.spatial ? ' · 围仓，用穿板口进出料，产气另接出料口' : ' · 产物接管或传送带'),
      undefined,
      r.spatial?.catalyst?.item,
    )
  }
  for (const r of PHASE_RULES) {
    add('汽化', [r.liquid], [r.gas], 'heat_pipe', '预留气室，供热至当地沸点，顶部接出料口。')
    add('冷凝回收', [r.gas], [r.liquid], 'heat_exchanger', '冷壁带走潜热，液体从底部收集。')
  }
  for (const [k, s] of Object.entries(SOLUTIONS)) {
    if (s.precipitation && s.solute) {
      add('溶解', [s.solvent, 'crystal_' + k], [k], 'tank', '溶剂接触相应晶体，未饱和时溶解。')
      add('析晶', [k], ['crystal_' + k, s.solvent], 'tank', '降低溶解度后分离结晶。溶解态能穿过滤网。')
    }
    if (s.absorption) {
      add('气液吸收', [s.solvent, s.absorption.gas], [k], 'tank', '让气体与液面接触，提高气体分压。')
      add('解吸回收', [k], [s.solvent, s.absorption.gas], 'tank', '降低上方分压，分开接气液出口。')
    }
  }
  for (const r of Object.values(ASSEMBLER_RECIPES))
    add(r.name, Object.keys(r.inputs), [r.id], 'assembler', '用传送带提供各项原料并选择配方。', r.id)
  for (const c of couples) {
    const from = keys(c.change).filter((k) => c.change[k]! < 0),
      to = keys(c.change).filter((k) => c.change[k]! > 0)
    add(
      c.negative.label + ' / ' + c.positive.label + ' 放电',
      from,
      to,
      'cell',
      '接负载，检查电极和电解质。气体与液体产物各留出口。',
    )
  }
  return list
}
// Least fixed point: a cycle without a reachable seed contributes nothing.
export function reachable(list: Route[]) {
  const cost = new Map<string, number>()
  let changed = true
  while (changed) {
    changed = false
    for (const r of list) {
      const d = 1 + Math.max(0, ...r.from.map((k) => cost.get(k) ?? Infinity))
      for (const k of r.to)
        if (d < (cost.get(k) ?? Infinity)) {
          cost.set(k, d)
          changed = true
        }
    }
  }
  return cost
}
export const materialName = (key: string) =>
  key.startsWith('crystal_')
    ? '晶体 · ' + FLUIDS[key.slice(8)]?.name
    : (FLUIDS[key]?.name ?? ITEMS[key]?.name ?? key)
