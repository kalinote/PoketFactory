import { DX, DY } from '@/data/balance'
import { canBuildingOutputSolidToDir, resolveThroughBridge } from '@/buildings/connections'
import { inBounds } from '@/world/grid'
import { isBeltType } from '@/buildings/kinds'

export function rotateMaskCW(mask) {
  let out = 0
  for (let d = 0; d < 4; d++) {
    if (mask & (1 << d)) out |= 1 << ((d + 1) % 4)
  }
  return out
}

export function getStorageForcedInputMask(game, x, y) {
  let forced = 0
  for (let d = 0; d < 4; d++) {
    const nx = x + DX[d]
    const ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = game.world.grid[ny][nx]
    if (nb && isBeltType(nb.type) && nb.dir === (d + 2) % 4) {
      forced |= 1 << d
    }
  }
  return forced
}

export function getEffectiveStorageOutMask(game, x, y, b) {
  const base = typeof b.outMask === 'number' ? b.outMask : 1 << (b.dir & 3)
  return base & ~getStorageForcedInputMask(game, x, y) & ~(b.closedMask || 0)
}

export function getMergerSide(mergerDir, fromDir) {
  if (fromDir === (mergerDir + 3) % 4) return 'L'
  if (fromDir === (mergerDir + 2) % 4) return 'C'
  if (fromDir === (mergerDir + 1) % 4) return 'R'
  return null
}

export function getConnectedMergerSides(game, x, y, mergerDir) {
  const sides = [
    { side: 'L', d: (mergerDir + 3) % 4 },
    { side: 'C', d: (mergerDir + 2) % 4 },
    { side: 'R', d: (mergerDir + 1) % 4 },
  ]
  const feedsInto = (sx, sy, src, intoMe) => canBuildingOutputSolidToDir(game, sx, sy, src, intoMe)
  const connected = []
  for (const { side, d } of sides) {
    const nx = x + DX[d]
    const ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = game.world.grid[ny][nx]
    if (!nb) continue
    const intoMe = (d + 2) % 4
    if (nb.type === 'bridge') {
      const back = resolveThroughBridge(game, nx, ny, d)
      if (back && feedsInto(back.x, back.y, back.b, intoMe, d)) {
        connected.push(side)
      }
    } else if (feedsInto(nx, ny, nb, intoMe, d)) {
      connected.push(side)
    }
  }
  return connected
}

export function getBeltInputs(game, x, y) {
  const inputs = []
  for (let d = 0; d < 4; d++) {
    const nx = x + DX[d]
    const ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const nb = game.world.grid[ny][nx]
    if (!nb) continue
    const intoMe = (d + 2) % 4
    if (nb.type === 'bridge') {
      const back = resolveThroughBridge(game, nx, ny, d)
      if (back.b && canBuildingOutputSolidToDir(game, back.x, back.y, back.b, intoMe)) {
        inputs.push(d)
      }
    } else if (canBuildingOutputSolidToDir(game, nx, ny, nb, intoMe)) {
      inputs.push(d)
    }
  }
  return inputs
}
