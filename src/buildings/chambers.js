import { CHAMBER_BASE_VOL_L, CHAMBER_EXT_VOL_L, DX, DY } from '@/data/balance'
import { hasPerk } from '@/progression/contracts'
import { inBounds, keyOf } from '@/world/grid'
import { isPortClosed } from '@/buildings/ports'
import { isThermalChamber } from '@/buildings/kinds'

export function hasAdjacentChamber(game, x, y) {
  for (let d = 0; d < 4; d++) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = game.world.grid[ny][nx]
    if (nb && (isThermalChamber(nb.type) || nb.type === 'chamber_ext')) return true
  }
  return false
}

export function getAdjacentChamberHosts(game, x, y, onlyViaExt = false) {
  const hosts = new Set()
  for (let d = 0; d < 4; d++) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = game.world.grid[ny][nx]
    if (!nb) continue
    if (onlyViaExt && nb.type !== 'chamber_ext') continue
    if (isThermalChamber(nb.type)) {
      hosts.add(keyOf(nx, ny))
    } else if (nb.type === 'chamber_ext') {
      const h = getChamberHost(game, nx, ny)
      if (h) hosts.add(keyOf(h.x, h.y))
    }
  }
  return hosts
}

function getChamberExtensions(game, sx, sy) {
  const exts = []
  const visited = new Set([keyOf(sx, sy)])
  const q = [{ x: sx, y: sy }]
  let head = 0
  while (head < q.length) {
    const cur = q[head++]
    for (let d = 0; d < 4; d++) {
      const nx = cur.x + DX[d],
        ny = cur.y + DY[d]
      if (!inBounds(nx, ny)) continue
      const k = keyOf(nx, ny)
      if (visited.has(k)) continue
      const nb = game.world.grid[ny][nx]
      if (nb && nb.type === 'chamber_ext') {
        visited.add(k)
        exts.push({ x: nx, y: ny, b: nb })
        q.push({ x: nx, y: ny })
      }
    }
  }
  return exts
}

export function getChamberHost(game, startX, startY) {
  if (!inBounds(startX, startY)) return null
  const startB = game.world.grid[startY][startX]
  if (!startB) return null
  if (isThermalChamber(startB.type)) return { x: startX, y: startY, b: startB }
  if (startB.type !== 'chamber_ext') return null
  const visited = new Set([keyOf(startX, startY)])
  const q = [{ x: startX, y: startY }]
  let head = 0
  while (head < q.length) {
    const cur = q[head++]
    for (let d = 0; d < 4; d++) {
      const nx = cur.x + DX[d],
        ny = cur.y + DY[d]
      if (!inBounds(nx, ny)) continue
      const k = keyOf(nx, ny)
      if (visited.has(k)) continue
      const nb = game.world.grid[ny][nx]
      if (!nb) continue
      if (isThermalChamber(nb.type)) return { x: nx, y: ny, b: nb }
      if (nb.type === 'chamber_ext') {
        visited.add(k)
        q.push({ x: nx, y: ny })
      }
    }
  }
  return null
}

export function getChamberStats(game, sx, sy) {
  const exts = getChamberExtensions(game, sx, sy)
  let portCnt = 0,
    catCnt = 0,
    insCnt = 0
  for (const e of exts) {
    if (e.b.modRole === 'catalyst') catCnt++
    else if (e.b.modRole === 'insulate') insCnt++
    else portCnt++
  }
  const geoVolL = CHAMBER_BASE_VOL_L + exts.length * CHAMBER_EXT_VOL_L
  const maxBar = 10 + insCnt * 5 + (hasPerk(game, 'hp_casing') ? 5 : 0)
  return {
    exts,
    extCount: exts.length,
    solidCap: 4 + exts.length * 2 + portCnt * 2,
    gasInCap: 2400 + exts.length * 1200,
    // Scale gas buffer ceiling with real Ideal Gas Law capacity at maxBar so pressurized boilers can reach 15bar+ without false '气口堵塞'
    gasOutBlock: Math.round(geoVolL * (maxBar + 1) * 0.85),
    geoVolL,
    maxBar,
    tempReduction: Math.min(200, catCnt * 80),
    speedMult: (1 + Math.min(1.5, catCnt * 0.35)) * (hasPerk(game, 'catalyst_bed') ? 1.3 : 1.0),
    coolMult: Math.pow(0.5, insCnt),
  }
}

export function getChamberSolidOutMask(b) {
  if (!b) return 0
  if (typeof b.solidOutMask === 'number') return b.solidOutMask & 15
  const sd = isThermalChamber(b.type)
    ? typeof b.solidOutDir === 'number'
      ? b.solidOutDir
      : b.dir
    : typeof b.solidOutDir === 'number'
      ? b.solidOutDir
      : -1
  return sd >= 0 && sd < 4 ? 1 << sd : 0
}

export function getChamberGasOutMask(b) {
  if (!b) return 0
  if (typeof b.gasOutMask === 'number') return b.gasOutMask & 15
  const gd = isThermalChamber(b.type)
    ? typeof b.gasOutDir === 'number'
      ? b.gasOutDir
      : (b.dir + 1) % 4
    : typeof b.gasOutDir === 'number'
      ? b.gasOutDir
      : -1
  return gd >= 0 && gd < 4 ? 1 << gd : 0
}

export function getChamberFuelInMask(b) {
  if (!b) return 0
  if (typeof b.fuelInMask === 'number') return b.fuelInMask & 15
  const fd = typeof b.fuelInDir === 'number' ? b.fuelInDir : -1
  return fd >= 0 && fd < 4 ? 1 << fd : 0
}

export function syncLegacyChamberDirs(b) {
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
  for (let d = 0; d < 4; d++) {
    if (sd < 0 && sm & (1 << d)) sd = d
    if (gd < 0 && gm & (1 << d)) gd = d
    if (fd < 0 && fm & (1 << d)) fd = d
  }
  b.solidOutDir = sd
  b.gasOutDir = gd
  b.fuelInDir = fd
}

export function isChamberDirSolidOut(b, d) {
  return !!b && d >= 0 && d < 4 && !isPortClosed(b, d) && (getChamberSolidOutMask(b) & (1 << d)) !== 0
}

export function isChamberDirGasOut(b, d) {
  return !!b && d >= 0 && d < 4 && !isPortClosed(b, d) && (getChamberGasOutMask(b) & (1 << d)) !== 0
}

export function isChamberDirFuelIn(b, d) {
  return !!b && d >= 0 && d < 4 && !isPortClosed(b, d) && (getChamberFuelInMask(b) & (1 << d)) !== 0
}
