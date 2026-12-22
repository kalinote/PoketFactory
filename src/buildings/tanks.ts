import { isTankBuilding } from '@/buildings/guards'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import type { Located, Tank } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { vesselSpec, vessels } from '@/data/vessels'
import { DX, DY } from '@/data/balance'
import { hasPerk } from '@/progression/contracts'
import { getBuildingAt, inBounds, keyOf } from '@/world/grid'

export function isTank(type: string) {
  return vesselSpec(type)?.geometry === 'reservoir'
}

export function hasAdjacentTank(game: GameState, x: number, y: number) {
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = getBuildingAt(game, nx, ny)
    if (nb && (isTankBuilding(nb) || nb.type === 'tank_ext')) return true
  }
  return false
}

export function getTankHost(game: GameState, startX: number, startY: number): Located<Tank> | null {
  const visited = new Set([keyOf(startX, startY)])
  const q = [{ x: startX, y: startY }]
  let head = 0
  while (head < q.length) {
    const cur = requiredAt(q, head++)
    const cb = getBuildingAt(game, cur.x, cur.y)
    if (cb && isTankBuilding(cb)) return { x: cur.x, y: cur.y, b: cb }
    for (const d of DIRECTIONS) {
      const nx = cur.x + DX[d],
        ny = cur.y + DY[d]
      if (!inBounds(nx, ny)) continue
      const k = keyOf(nx, ny)
      if (visited.has(k)) continue
      const nb = getBuildingAt(game, nx, ny)
      if (nb && (isTankBuilding(nb) || nb.type === 'tank_ext')) {
        visited.add(k)
        q.push({ x: nx, y: ny })
      }
    }
  }
  return null
}

export function getAdjacentTankHosts(game: GameState, x: number, y: number, onlyViaExt = false) {
  const hosts = new Set<string>()
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = getBuildingAt(game, nx, ny)
    if (!nb) continue
    if (!onlyViaExt && isTankBuilding(nb)) {
      hosts.add(keyOf(nx, ny))
    } else if (nb.type === 'tank_ext') {
      const h = getTankHost(game, nx, ny)
      if (h) hosts.add(keyOf(h.x, h.y))
    }
  }
  return hosts
}

export function getTankExtensions(game: GameState, hx: number, hy: number) {
  const exts = []
  const visited = new Set([keyOf(hx, hy)])
  const q = [{ x: hx, y: hy }]
  let head = 0
  while (head < q.length) {
    const cur = requiredAt(q, head++)
    for (const d of DIRECTIONS) {
      const nx = cur.x + DX[d],
        ny = cur.y + DY[d]
      if (!inBounds(nx, ny)) continue
      const k = keyOf(nx, ny)
      if (visited.has(k)) continue
      const nb = getBuildingAt(game, nx, ny)
      if (nb && nb.type === 'tank_ext') {
        visited.add(k)
        exts.push({ x: nx, y: ny, b: nb })
        q.push({ x: nx, y: ny })
      }
    }
  }
  return exts
}

export type TankStats = ReturnType<typeof getTankStats>

export function getTankStats(game: GameState, hx: number, hy: number) {
  const host = game.world.grid[hy]?.[hx]
  const hardware = isTankBuilding(host) ? vessels[host.type] : vessels.tank
  const isHP = hardware.tier === 'high'
  const exts = getTankExtensions(game, hx, hy)
  let capCnt = 0,
    insCnt = 0,
    stirCnt = 0
  for (const e of exts) {
    if (e.b.modRole === 'insulate') insCnt++
    else if (e.b.modRole === 'stir') stirCnt++
    else capCnt++
  }
  const capL = hardware.capacityL + capCnt * 2000 + (insCnt + stirCnt) * 1000
  const solidCap = hardware.solidCapacity + capCnt * 12 + (insCnt + stirCnt) * 6
  const maxBar = hardware.maxBar + insCnt * (isHP ? 20 : 5) + (hasPerk(game, 'hp_casing') ? 5 : 0)
  const speedMult = (1 + Math.min(2.1, stirCnt * 0.35)) * (hasPerk(game, 'catalyst_bed') ? 1.3 : 1.0)
  const coolMult = Math.pow(0.5, insCnt)
  const mixMult = 1 + stirCnt * 1.5
  return { exts, extCount: exts.length, capL, solidCap, maxBar, speedMult, coolMult, mixMult }
}

/** 仅模拟在计算压力或向储罐送入流体时更新缓存，面板查询不改变设备。 */
export function refreshTankLimits(game: GameState, x: number, y: number, tank: Tank) {
  const stats = getTankStats(game, x, y)
  tank._capL = stats.capL
  tank._maxBar = stats.maxBar
  return stats
}
