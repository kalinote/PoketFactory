import { blocksPlanar } from '@/world/space/geometry'
import { isChamberDirSolidOut } from '@/buildings/chambers'
import { isBelt, isChamber, isConduit, isContainer, isTankBuilding } from '@/buildings/guards'
import { canHeatConductTarget } from '@/buildings/kinds'
import { isPortClosed } from '@/buildings/masks'
import { getEffectiveStorageOutMask } from '@/buildings/storage'
import { getTankHost } from '@/buildings/tanks'
import { direction, DIRECTIONS, isDirection } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY, MAX_PIPE_BRIDGES } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { getBuildingAt, inBounds, isHub } from '@/world/grid'

export function isHeatPortLockedDir(game: GameState, x: number, y: number, d: number) {
  if (!isDirection(d)) return false
  const selfB = inBounds(x, y) ? getBuildingAt(game, x, y) : null
  if (!selfB || !canHeatConductTarget(selfB.type)) return false
  const sx = x + DX[d],
    sy = y + DY[d]
  if (!inBounds(sx, sy)) return false
  const res = resolveThroughBridge(game, sx, sy, d)
  const nb = res ? res.b : null
  if (!nb) return false
  const opp = (d + 2) % 4
  if (nb.type === 'heat_exchanger') return !nb.isolated && !isPortClosed(nb, opp)
  if (nb.type === 'heat_pipe') return !isPortClosed(nb, opp)
  return false
}

export function getHeatPortLockedMask(game: GameState, x: number, y: number) {
  let mask = 0
  for (const d of DIRECTIONS) {
    if (isHeatPortLockedDir(game, x, y, d)) mask |= 1 << d
  }
  return mask
}

export function resolveThroughBridge(game: GameState, nx: number, ny: number, dir: number) {
  let cx = nx,
    cy = ny
  const bridges: Building<'bridge'>[] = []
  for (let hop = 0; hop <= MAX_PIPE_BRIDGES; hop++) {
    if (!inBounds(cx, cy)) return { x: cx, y: cy, b: null, bridges }
    if (blocksPlanar(game.world, cx, cy, dir)) return { x: -1, y: -1, b: null, bridges }
    const cell = getBuildingAt(game, cx, cy)
    if (!cell || cell.type !== 'bridge') return { x: cx, y: cy, b: cell, bridges }
    bridges.push(cell)
    cx += DX[direction(dir)]
    cy += DY[direction(dir)]
  }
  return { x: cx, y: cy, b: null, bridges }
}

// Unified Phase 4 Port & Bridge Resolver: resolves fluid/gas source across any bridge(s) and tank_ext while respecting closedMask!
export function resolveFluidSourceAcrossBridge(
  game: GameState,
  x: number,
  y: number,
  dir: number,
  bidirectional = false,
) {
  const startX = x + DX[direction(dir)],
    startY = y + DY[direction(dir)]
  if (!inBounds(startX, startY)) return null
  const res = resolveThroughBridge(game, startX, startY, dir)
  if (!res.b || !inBounds(res.x, res.y)) return null
  const farFace = (dir + 2) % 4
  if (isPortClosed(res.b, farFace)) return null
  if (res.b.type === 'valve' && (!res.b.open || (!bidirectional && res.b.dir !== farFace))) return null
  if (res.b.type === 'tank_ext') {
    const th = getTankHost(game, res.x, res.y)
    if (!th) return null
    return { x: th.x, y: th.y, b: th.b, portObj: res.b, bridges: res.bridges }
  }
  return { x: res.x, y: res.y, b: res.b, portObj: res.b, bridges: res.bridges }
}

export function isIncomingBeltAt(game: GameState, nx: number, ny: number, pushDir: number) {
  if (!inBounds(nx, ny)) return false
  const nb = getBuildingAt(game, nx, ny)
  return !!(nb && isBelt(nb) && nb.dir === (pushDir + 2) % 4)
}

// Single source of truth: whether building `src` at (sx, sy) outputs solids toward `outDir`
// Shared by UI belt connection rendering (getBeltInputs) and simulation (getConnectedMergerSides)
export function canBuildingOutputSolidToDir(
  game: GameState,
  sx: number,
  sy: number,
  src: Building | null,
  outDir: number,
) {
  if (!src) return false
  if (isPortClosed(src, outDir)) return false
  if (
    isBelt(src) ||
    src.type === 'miner' ||
    src.type === 'assembler' ||
    src.type === 'merger' ||
    src.type === 'caster' ||
    src.type === 'packer' ||
    (src.type === 'bottler' && src.mode !== 'empty')
  ) {
    return src.dir === outDir
  }
  if (isChamber(src) || src.type === 'chamber_ext') {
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

export function getEndpointTransportKinds(game: GameState, tx: number, ty: number, intoBridgeDir: number) {
  const kinds = new Set<string>()
  if (!inBounds(tx, ty)) return kinds
  if (isHub(game, tx, ty)) {
    kinds.add('belt')
    return kinds
  }
  const nb = getBuildingAt(game, tx, ty)
  if (!nb) return kinds
  if (isPortClosed(nb, intoBridgeDir)) return kinds
  if (nb.type === 'heat_exchanger' && nb.isolated && nb.fluidClosedMask & (1 << intoBridgeDir)) return kinds
  // Solid / belt-compatible endpoints
  if (
    isBelt(nb) ||
    nb.type === 'splitter' ||
    nb.type === 'merger' ||
    nb.type === 'miner' ||
    nb.type === 'assembler' ||
    nb.type === 'caster' ||
    nb.type === 'storage' ||
    nb.type === 'packer' ||
    nb.type === 'bottler' ||
    isChamber(nb) ||
    nb.type === 'chamber_ext' ||
    isTankBuilding(nb)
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
    isChamber(nb) ||
    nb.type === 'chamber_ext' ||
    nb.type === 'compressor' ||
    nb.type === 'membrane' ||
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
    (nb.type === 'heat_exchanger' && nb.isolated) ||
    nb.type === 'hp_pipe' ||
    nb.type === 'hp_tank' ||
    nb.type === 'compressor' ||
    nb.type === 'membrane' ||
    nb.type === 'regulator' ||
    nb.type === 'turbine' ||
    nb.type === 'hydro_turbine' ||
    nb.type === 'vent'
  ) {
    kinds.add('high')
  }
  // Thermal conduction endpoints (heat_pipe & heat_exchanger, plus thermal facilities when paired with a thermal conduit)
  if (canHeatConductTarget(nb.type) && !(nb.type === 'heat_exchanger' && nb.isolated)) {
    kinds.add('heat')
    if (isConduit(nb)) kinds.add('heat_conduit')
  }
  return kinds
}

export function getBridgeAxisInfo(game: GameState, x: number, y: number, axis: number) {
  // axis 0: N(0) <-> S(2); axis 1: E(1) <-> W(3)
  const dA = axis === 0 ? 0 : 1
  const dB = axis === 0 ? 2 : 3
  const rA = resolveThroughBridge(game, x + DX[dA], y + DY[dA], dA)
  const rB = resolveThroughBridge(game, x + DX[dB], y + DY[dB], dB)
  const kA = getEndpointTransportKinds(game, rA.x, rA.y, dB)
  const kB = getEndpointTransportKinds(game, rB.x, rB.y, dA)
  if (kA.size === 0 && kB.size === 0) return { mode: 'empty', color: '#334155', label: '空置' }
  if (kA.size === 0 || kB.size === 0) return { mode: 'open', color: '#475569', label: '仅接一端' }
  const fluidColor = (obj: Building | null) =>
    obj && 'fluidType' in obj && obj.fluidType ? FLUIDS[obj.fluidType]?.color : null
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

export function inferPipeDir(game: GameState, x: number, y: number) {
  const connectsAt = (cx: number, cy: number) => {
    const b = game.world.grid[cy]?.[cx]
    return isContainer(b) || b?.type === 'pump'
  }
  const hasL = connectsAt(x - 1, y)
  const hasR = connectsAt(x + 1, y)
  const hasT = connectsAt(x, y - 1)
  const hasB = connectsAt(x, y + 1)
  if (hasL && !hasT && !hasB) return 1
  if (hasR && !hasL && !hasT && !hasB) return 3
  if (hasT && !hasL && !hasR) return 2
  if (hasB && !hasT && !hasL && !hasR) return 0
  return game.runtime.placeDir
}
