import { game } from '@/app/session'
import { isBelt } from '@/buildings/guards'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Direction } from '@/core/types/building'
import { DX, DY } from '@/data/balance'
import type { BuildingId } from '@/data/buildings'
import { getBuildingAt, inBounds, isHub } from '@/world/grid'

export function getMachineForcedInMask(x: number, y: number, includePipeIn = false) {
  let forced = 0
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = getBuildingAt(game, nx, ny)
    if (!nb) continue
    const intoMe = rotate(d, 2)
    if (isBelt(nb) && nb.dir === intoMe) forced |= 1 << d
    if (includePipeIn && nb.type === 'valve' && nb.dir === intoMe) forced |= 1 << d
  }
  return forced
}

export const PORT_MACHINE_META: Partial<Record<BuildingId, { icon: string; name: string; sub: string }>> = {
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
}

export const PORT_NB_SHORT: Partial<Record<BuildingId, string>> = {
  belt: '传送带',
  miner: '采矿机',
  intake: '鼓风机',
  smelter: '反应腔',
  furnace: '火炉',
  chamber_ext: '扩展腔',
  assembler: '组装机',
  splitter: '分流器',
  merger: '合流器',
  storage: '缓存箱',
  pump: '液体泵',
  pipe: '低压管',
  hp_pipe: '高压管',
  insulated_pipe: '隔热管',
  valve: '管道阀',
  steam_trap: '疏水阀',
  tank: '储罐',
  hp_tank: '高压罐',
  tank_ext: '罐扩展',
  compressor: '压缩机',
  regulator: '减压阀',
  gas_sep: '分离阀',
  electrolyzer: '电解槽',
  vent: '排气口',
  heat_pipe: '导热管',
  heat_exchanger: '换热器',
  turbine: '气轮机',
  hydro_turbine: '水轮机',
  cell: '电化学槽',
  bridge: '运输桥',
  caster: '铸造机',
  solar: '太阳能',
  coal_gen: '煤电厂',
  relay: '中继器',
  terminal: '终端',
}

export function getNeighborPortTag(x: number, y: number, d: Direction) {
  const nx = x + DX[d],
    ny = y + DY[d]
  if (!inBounds(nx, ny)) return '边界'
  if (isHub(game, nx, ny)) return '接 交易中心'
  const nb = getBuildingAt(game, nx, ny)
  if (!nb) return '空'
  return '接 ' + (PORT_NB_SHORT[nb.type] || nb.type)
}

// 方向箭头: mode = 'in' | 'out' | 'bi' | 'closed'
export function getPortDirArrow(d: Direction, mode: 'closed' | 'bi' | 'out' | 'in') {
  if (mode === 'closed') return '✕'
  if (mode === 'bi') return d === 0 || d === 2 ? '⇅' : '⇄'
  const outArrows = ['↑', '→', '↓', '←'] as const
  const inArrows = ['↓', '←', '↑', '→'] as const
  return mode === 'out' ? outArrows[d] : inArrows[d]
}
