import { isChamber } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import type { Chamber, ChamberTile, Located } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { chambers } from '@/data/vessels'
import { DX, DY } from '@/data/balance'
import { hasPerk } from '@/progression/contracts'
import { getBuildingAt, inBounds, keyOf } from '@/world/grid'

export function hasAdjacentChamber(game: GameState, x: number, y: number) {
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = getBuildingAt(game, nx, ny)
    if (nb && (isChamber(nb) || nb.type === 'chamber_ext')) return true
  }
  return false
}

export function getAdjacentChamberHosts(game: GameState, x: number, y: number, onlyViaExt = false) {
  const hosts = new Set<string>()
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = getBuildingAt(game, nx, ny)
    if (!nb) continue
    if (onlyViaExt && nb.type !== 'chamber_ext') continue
    if (isChamber(nb)) {
      hosts.add(keyOf(nx, ny))
    } else if (nb.type === 'chamber_ext') {
      const h = getChamberHost(game, nx, ny)
      if (h) hosts.add(keyOf(h.x, h.y))
    }
  }
  return hosts
}

function getChamberExtensions(game: GameState, sx: number, sy: number) {
  const exts = []
  const visited = new Set([keyOf(sx, sy)])
  const q = [{ x: sx, y: sy }]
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
      if (nb && nb.type === 'chamber_ext') {
        visited.add(k)
        exts.push({ x: nx, y: ny, b: nb })
        q.push({ x: nx, y: ny })
      }
    }
  }
  return exts
}

export function getChamberHost(game: GameState, startX: number, startY: number): Located<Chamber> | null {
  if (!inBounds(startX, startY)) return null
  const startB = getBuildingAt(game, startX, startY)
  if (!startB) return null
  if (isChamber(startB)) return { x: startX, y: startY, b: startB }
  if (startB.type !== 'chamber_ext') return null
  const visited = new Set([keyOf(startX, startY)])
  const q = [{ x: startX, y: startY }]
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
      if (!nb) continue
      if (isChamber(nb)) return { x: nx, y: ny, b: nb }
      if (nb.type === 'chamber_ext') {
        visited.add(k)
        q.push({ x: nx, y: ny })
      }
    }
  }
  return null
}

/** A shared wall is internal only when both tiles belong to this vessel. */
export function internalChamberWall(game: GameState, host: ChamberTile, x: number, y: number) {
  const neighbor = getBuildingAt(game, x, y)
  return neighbor === host || (neighbor?.type === 'chamber_ext' && getChamberHost(game, x, y)?.b === host)
}

export function getChamberStats(game: GameState, sx: number, sy: number) {
  const exts = getChamberExtensions(game, sx, sy)
  let portCnt = 0,
    catCnt = 0,
    insCnt = 0
  for (const e of exts) {
    if (e.b.modRole === 'catalyst') catCnt++
    else if (e.b.modRole === 'insulate') insCnt++
    else portCnt++
  }
  const host = game.world.grid[sy]?.[sx]
  const spec = isChamber(host) ? chambers[host.type] : chambers.smelter
  const geoVolL = spec.capacityL + exts.length * spec.extensionL
  const maxBar = spec.maxBar + insCnt * 5 + (hasPerk(game, 'hp_casing') ? 5 : 0)
  return {
    exts,
    extCount: exts.length,
    spec,
    liquidInCap: spec.liquidInL + exts.length * spec.extraLiquidL,
    liquidOutCap: spec.liquidOutL + exts.length * spec.extraOutL,
    outputSlots: spec.solidCapacity + exts.length * spec.extraSolids,
    solidCap: spec.solidCapacity + exts.length * spec.extraSolids + portCnt * 2,
    gasInCap: spec.gasInSL + exts.length * spec.extraGasSL,
    // Scale gas buffer ceiling with real Ideal Gas Law capacity at maxBar so pressurized boilers can reach 15bar+ without false '气口堵塞'
    gasOutBlock: Math.round(geoVolL * (maxBar + 1) * spec.gasOutFraction),
    geoVolL,
    maxBar,
    tempReduction: Math.min(200, catCnt * 80),
    catalystMult: 1 + Math.min(1.5, catCnt * 0.35),
    speedMult: hasPerk(game, 'catalyst_bed') ? 1.3 : 1.0,
    coolMult: Math.pow(0.5, insCnt),
  }
}

export function getChamberSolidOutMask(b: ChamberTile) {
  if (!b) return 0
  if (typeof b.solidOutMask === 'number') return b.solidOutMask & 15
  const sd = isChamber(b)
    ? typeof b.solidOutDir === 'number'
      ? b.solidOutDir
      : b.dir
    : typeof b.solidOutDir === 'number'
      ? b.solidOutDir
      : -1
  return sd >= 0 && sd < 4 ? 1 << sd : 0
}

export function getChamberGasOutMask(b: ChamberTile) {
  if (!b) return 0
  if (typeof b.gasOutMask === 'number') return b.gasOutMask & 15
  const gd = isChamber(b)
    ? typeof b.gasOutDir === 'number'
      ? b.gasOutDir
      : (b.dir + 1) % 4
    : typeof b.gasOutDir === 'number'
      ? b.gasOutDir
      : -1
  return gd >= 0 && gd < 4 ? 1 << gd : 0
}

export function getChamberFuelInMask(b: ChamberTile) {
  if (!b) return 0
  if (typeof b.fuelInMask === 'number') return b.fuelInMask & 15
  const fd = typeof b.fuelInDir === 'number' ? b.fuelInDir : -1
  return fd >= 0 && fd < 4 ? 1 << fd : 0
}

export function syncLegacyChamberDirs(b: ChamberTile) {
  if (!b) return
  const sm = getChamberSolidOutMask(b)
  const gm = getChamberGasOutMask(b)
  const fm = getChamberFuelInMask(b)
  b.solidOutMask = sm
  b.gasOutMask = gm
  b.fuelInMask = fm
  let sd = -1,
    gd = -1,
    fd = -1
  for (const d of DIRECTIONS) {
    if (sd < 0 && sm & (1 << d)) sd = d
    if (gd < 0 && gm & (1 << d)) gd = d
    if (fd < 0 && fm & (1 << d)) fd = d
  }
  b.solidOutDir = sd
  b.gasOutDir = gd
  b.fuelInDir = fd
}

export function isChamberDirSolidOut(b: ChamberTile, d: number) {
  return !!b && d >= 0 && d < 4 && !isPortClosed(b, d) && (getChamberSolidOutMask(b) & (1 << d)) !== 0
}

export function isChamberDirGasOut(b: ChamberTile, d: number) {
  return !!b && d >= 0 && d < 4 && !isPortClosed(b, d) && (getChamberGasOutMask(b) & (1 << d)) !== 0
}

export function isChamberDirFuelIn(b: ChamberTile, d: number) {
  return !!b && d >= 0 && d < 4 && !isPortClosed(b, d) && (getChamberFuelInMask(b) & (1 << d)) !== 0
}
