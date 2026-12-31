import type { Building, Located } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DIRECTIONS } from '@/core/directions'
import { getChamberHost, getChamberStats } from '@/buildings/chambers'
import { getTankHost, getTankExtensions } from '@/buildings/tanks'
import { resolveThroughBridge } from '@/buildings/connections'
import { isChamber, isTankBuilding } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { DX, DY } from '@/data/balance'
import { BUILDING_NAMES, isBuildable } from '@/data/buildings'
import { getBuildingAt, isHub } from '@/world/grid'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { serializeGame } from './json/serialize'
import { SAVE_KEY } from './version'
import { saveGame } from './local'

export const BACKUP_KEY = SAVE_KEY + '_before_retrofit'

// Extensions are part of one vessel. Never change a second vessel or
// silently expand a retired one-tile machine over a neighbour.
function group(game: GameState, point: Located): Located[] {
  const { b, x, y } = point
  const host =
    (b.type === 'chamber_ext'
      ? getChamberHost(game, x, y)
      : b.type === 'tank_ext'
        ? getTankHost(game, x, y)
        : null) ?? point
  if (isChamber(host.b)) return [host, ...getChamberStats(game, host.x, host.y).exts]
  if (isTankBuilding(host.b)) return [host, ...getTankExtensions(game, host.x, host.y)]
  return [point]
}

export function retrofitPlan(game: GameState, point: Located) {
  const tiles = group(game, point)
  const members = new Set(tiles.map((t) => t.b))
  const links = new Set<string>()
  for (const { x, y, b } of tiles)
    for (const d of DIRECTIONS) {
      if (isPortClosed(b, d)) continue
      const target = resolveThroughBridge(game, x + DX[d], y + DY[d], d)
      if (target.b && members.has(target.b)) continue
      const label = target.b
        ? BUILDING_NAMES[target.b.type]
        : isHub(game, target.x, target.y)
          ? '交易中心'
          : ''
      if (label)
        links.add(
          ['北', '东', '南', '西'][d] +
            (target.bridges.length ? '经桥接' : '接') +
            label +
            ' (' +
            (target.x + 1) +
            ',' +
            (target.y + 1) +
            ')',
        )
    }
  return { tiles, links: [...links], convertible: isBuildable(point.b.type) }
}

function upgrade(b: Building) {
  delete b.legacy
  if (b.type === 'intake' && b.blowMode !== 'env') b.blowMode = 'mixed'
  if (b.type === 'regulator') {
    b.throttle = true
    b.genKW = 0
    b.stream = undefined
    b.energy = undefined
  }
  if (b.type === 'cell') {
    b.circuit = b.circuit === 'open' ? 'open' : 'grid'
    b.divided = true
    b.genKW = b.chargeKW = 0
    b.energy = undefined
  }
}

export function retrofit(game: GameState, point: Located) {
  if (!point.b.legacy || getBuildingAt(game, point.x, point.y) !== point.b) return '设备已变化，请重新选择'
  if (!game.storage || game.runtime.saveStatus === 'protected') return '无法写入本地备份，已保留原设备'
  const { tiles, convertible } = retrofitPlan(game, point)
  try {
    game.storage.setItem(BACKUP_KEY, JSON.stringify(serializeGame(game)))
  } catch {
    return '本地备份失败，已保留原设备'
  }
  if (!convertible) return '已备份。旧设备继续运行，可另建替代管线'
  const changes = tiles.filter((t) => t.b.legacy).map(({ b }) => ({ b, previous: { ...b } }))
  for (const { b } of changes) upgrade(b)
  recomputePowerGrid(game)
  if (!saveGame(game, false, true)) {
    for (const { b, previous } of changes) {
      for (const key of Object.keys(b)) if (!(key in previous)) Reflect.deleteProperty(b, key)
      Object.assign(b, previous)
    }
    recomputePowerGrid(game)
    return '保存失败，已恢复原设备'
  }
  return '改造完成。可在存档面板找回上一次改造前的工厂'
}
