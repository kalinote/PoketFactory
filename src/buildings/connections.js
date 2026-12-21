import { DX, DY } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import {
  canHeatConductTarget,
  isBeltType,
  isFluidContainer,
  isThermalChamber,
  isThermalConduit,
} from '@/buildings/kinds'
import { getEffectiveStorageOutMask } from '@/buildings/routing'
import { getTankHost, isTank } from '@/buildings/tanks'
import { inBounds, isHub } from '@/world/grid'
import { isChamberDirSolidOut } from '@/buildings/chambers'
import { isPortClosed } from '@/buildings/ports'

export function isHeatPortLockedDir(game, x, y, d) {
  const selfB = inBounds(x, y) ? game.world.grid[y][x] : null
  if (!selfB || !canHeatConductTarget(selfB.type)) return false
  const sx = x + DX[d],
    sy = y + DY[d]
  if (!inBounds(sx, sy)) return false
  const res = resolveThroughBridge(game, sx, sy, d)
  const nb = res ? res.b : null
  if (!nb) return false
  const opp = (d + 2) % 4
  if (nb.type === 'heat_exchanger') return !isPortClosed(nb, opp)
  if (nb.type === 'heat_pipe') return !isPortClosed(nb, opp)
  return false
}

export function getHeatPortLockedMask(game, x, y) {
  let mask = 0
  for (let d = 0; d < 4; d++) {
    if (isHeatPortLockedDir(game, x, y, d)) mask |= 1 << d
  }
  return mask
}

export function resolveThroughBridge(game, nx, ny, dir) {
  let cx = nx,
    cy = ny
  const bridges = []
  for (let hop = 0; hop < 8; hop++) {
    if (!inBounds(cx, cy)) return { x: cx, y: cy, b: null, bridges }
    const cell = game.world.grid[cy][cx]
    if (!cell || cell.type !== 'bridge') return { x: cx, y: cy, b: cell, bridges }
    bridges.push(cell)
    cx += DX[dir]
    cy += DY[dir]
  }
  return { x: cx, y: cy, b: null, bridges }
}

// Unified Phase 4 Port & Bridge Resolver: resolves fluid/gas source across any bridge(s) and tank_ext while respecting closedMask!
export function resolveFluidSourceAcrossBridge(game, x, y, dir) {
  const startX = x + DX[dir],
    startY = y + DY[dir]
  if (!inBounds(startX, startY)) return null
  const res = resolveThroughBridge(game, startX, startY, dir)
  if (!res.b || !inBounds(res.x, res.y)) return null
  const farFace = (dir + 2) % 4
  if (isPortClosed(res.b, farFace)) return null
  if (res.b.type === 'tank_ext') {
    const th = getTankHost(game, res.x, res.y)
    if (!th) return null
    return { x: th.x, y: th.y, b: th.b, portObj: res.b, bridges: res.bridges }
  }
  return { x: res.x, y: res.y, b: res.b, portObj: res.b, bridges: res.bridges }
}

export function isIncomingBeltAt(game, nx, ny, pushDir) {
  if (!inBounds(nx, ny)) return false
  const nb = game.world.grid[ny][nx]
  return !!(nb && isBeltType(nb.type) && nb.dir === (pushDir + 2) % 4)
}

// Single source of truth: whether building `src` at (sx, sy) outputs solids toward `outDir`
// Shared by UI belt connection rendering (getBeltInputs) and simulation (getConnectedMergerSides)
export function canBuildingOutputSolidToDir(game, sx, sy, src, outDir) {
  if (!src) return false
  if (isPortClosed(src, outDir)) return false
  if (
    isBeltType(src.type) ||
    src.type === 'miner' ||
    src.type === 'assembler' ||
    src.type === 'merger' ||
    src.type === 'caster' ||
    src.type === 'packer' ||
    (src.type === 'bottler' && src.mode !== 'empty')
  ) {
    return src.dir === outDir
  }
  if (isThermalChamber(src.type) || src.type === 'chamber_ext') {
    return isChamberDirSolidOut(src, outDir)
  }
  if (src.type === 'storage') {
    return (getEffectiveStorageOutMask(game, sx, sy, src) & (1 << outDir)) !== 0
  }
  if (src.type === 'splitter') {
    return outDir === src.dir || outDir === (src.dir + 1) % 4 || outDir === (src.dir + 3) % 4
  }
  return false
}

export function getEndpointTransportKinds(game, tx, ty, intoBridgeDir) {
  const kinds = new Set()
  if (!inBounds(tx, ty)) return kinds
  if (isHub(game, tx, ty)) {
    kinds.add('belt')
    return kinds
  }
  const nb = game.world.grid[ty][tx]
  if (!nb) return kinds
  if (isPortClosed(nb, intoBridgeDir)) return kinds
  // Solid / belt-compatible endpoints
  if (
    isBeltType(nb.type) ||
    nb.type === 'splitter' ||
    nb.type === 'merger' ||
    nb.type === 'miner' ||
    nb.type === 'assembler' ||
    nb.type === 'caster' ||
    nb.type === 'storage' ||
    nb.type === 'packer' ||
    nb.type === 'bottler' ||
    nb.type === 'coal_gen' ||
    isThermalChamber(nb.type) ||
    nb.type === 'chamber_ext' ||
    isTank(nb.type)
  ) {
    kinds.add('belt')
  }
  // Low-pressure fluid endpoints
  if (
    nb.type === 'pipe' ||
    nb.type === 'insulated_pipe' ||
    nb.type === 'valve' ||
    nb.type === 'tank' ||
    nb.type === 'pump' ||
    nb.type === 'caster' ||
    nb.type === 'bottler' ||
    nb.type === 'intake' ||
    nb.type === 'gas_sep' ||
    nb.type === 'electrolyzer' ||
    nb.type === 'steam_trap' ||
    nb.type === 'vent' ||
    isThermalChamber(nb.type) ||
    nb.type === 'chamber_ext' ||
    nb.type === 'compressor' ||
    nb.type === 'regulator' ||
    nb.type === 'turbine' ||
    nb.type === 'hydro_turbine' ||
    nb.type === 'cell' ||
    nb.type === 'heat_exchanger'
  ) {
    kinds.add('low')
  }
  // High-pressure fluid endpoints
  if (
    nb.type === 'hp_pipe' ||
    nb.type === 'hp_tank' ||
    nb.type === 'compressor' ||
    nb.type === 'regulator' ||
    nb.type === 'turbine' ||
    nb.type === 'hydro_turbine' ||
    nb.type === 'vent'
  ) {
    kinds.add('high')
  }
  // Thermal conduction endpoints (heat_pipe & heat_exchanger, plus thermal facilities when paired with a thermal conduit)
  if (canHeatConductTarget(nb.type)) {
    kinds.add('heat')
    if (isThermalConduit(nb.type)) kinds.add('heat_conduit')
  }
  return kinds
}

export function getBridgeAxisInfo(game, x, y, axis) {
  // axis 0: N(0) <-> S(2); axis 1: E(1) <-> W(3)
  const dA = axis === 0 ? 0 : 1
  const dB = axis === 0 ? 2 : 3
  const rA = resolveThroughBridge(game, x + DX[dA], y + DY[dA], dA)
  const rB = resolveThroughBridge(game, x + DX[dB], y + DY[dB], dB)
  const kA = getEndpointTransportKinds(game, rA.x, rA.y, dB)
  const kB = getEndpointTransportKinds(game, rB.x, rB.y, dA)
  if (kA.size === 0 && kB.size === 0) return { mode: 'empty', color: '#334155', label: '空置' }
  if (kA.size === 0 || kB.size === 0) return { mode: 'open', color: '#475569', label: '仅接一端' }
  const fluidColor = (obj) =>
    obj && obj.fluidType && FLUIDS[obj.fluidType] ? FLUIDS[obj.fluidType].color : null
  if (kA.has('high') && kB.has('high')) {
    return { mode: 'high', color: fluidColor(rA.b) || fluidColor(rB.b) || '#f59e0b', label: '高压管道' }
  }
  if (kA.has('low') && kB.has('low')) {
    return { mode: 'low', color: fluidColor(rA.b) || fluidColor(rB.b) || '#38bdf8', label: '低压管道' }
  }
  if (kA.has('belt') && kB.has('belt')) {
    return { mode: 'belt', color: '#60a5fa', label: '传送带' }
  }
  if (kA.has('heat') && kB.has('heat') && (kA.has('heat_conduit') || kB.has('heat_conduit'))) {
    return { mode: 'heat', color: '#f97316', label: '导热管' }
  }
  return { mode: 'mismatch', color: '#ef4444', label: '类型不匹配' }
}

export function inferPipeDir(game, x, y) {
  const hasL =
    inBounds(x - 1, y) &&
    game.world.grid[y][x - 1] &&
    (isFluidContainer(game.world.grid[y][x - 1].type) || game.world.grid[y][x - 1].type === 'pump')
  const hasR =
    inBounds(x + 1, y) &&
    game.world.grid[y][x + 1] &&
    (isFluidContainer(game.world.grid[y][x + 1].type) || game.world.grid[y][x + 1].type === 'pump')
  const hasT =
    inBounds(x, y - 1) &&
    game.world.grid[y - 1][x] &&
    (isFluidContainer(game.world.grid[y - 1][x].type) || game.world.grid[y - 1][x].type === 'pump')
  const hasB =
    inBounds(x, y + 1) &&
    game.world.grid[y + 1][x] &&
    (isFluidContainer(game.world.grid[y + 1][x].type) || game.world.grid[y + 1][x].type === 'pump')
  if (hasL && !hasT && !hasB) return 1
  if (hasR && !hasL && !hasT && !hasB) return 3
  if (hasT && !hasL && !hasR) return 2
  if (hasB && !hasT && !hasL && !hasR) return 0
  return game.runtime.placeDir
}
