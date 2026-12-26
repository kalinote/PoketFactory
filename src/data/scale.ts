import type { Face } from '@/core/types/space'

/** Persistence identity, not a user-tunable multiplier. Historical worlds
 * use unit grid steps and obtain their capacity from the saved atmosphere. */
export const METRIC = 'metric-1.5x1.5x1'
export type WorldScale = 'legacy' | typeof METRIC
type Context = { scale: WorldScale }

export const TILE_M = 1.5
export const LEVEL_M = 1
export const L_PER_M3 = 1000
export const FLOOR_M2 = TILE_M * TILE_M
export const SIDE_M2 = TILE_M * LEVEL_M
export const CELL_L = FLOOR_M2 * LEVEL_M * L_PER_M3
export const SLOPE_M = Math.hypot(TILE_M, LEVEL_M)
export const SLOPE_DEG = (Math.atan2(LEVEL_M, TILE_M) * 180) / Math.PI
export const MAX_BELT_ANGLE = 45
export const MAX_BELT_RISE = Math.floor(
  (TILE_M * Math.tan((MAX_BELT_ANGLE * Math.PI) / 180)) / LEVEL_M + 1e-9,
)

/** Origin is the lower north-west corner of Z0. Grid indices and offsets
 * remain integral/fractional world coordinates until this boundary. */
export function cellCenterM({ x, y, z }: { x: number; y: number; z: number }) {
  return { x: (x + 0.5) * TILE_M, y: (y + 0.5) * TILE_M, z: (z + 0.5) * LEVEL_M }
}

export function stepLength(s: Context) {
  return s.scale === METRIC ? TILE_M : 1
}

export function faceAreaM2(dir: Face) {
  return dir < 4 ? SIDE_M2 : FLOOR_M2
}

// Per unit area, calibrated to one full side face. Original plates were
// orientation independent even on maps with a custom litres override.
export function areaFactor(s: Context, dir: Face) {
  return s.scale === METRIC ? faceAreaM2(dir) / SIDE_M2 : 1
}

export function shoulderLength(s: Context) {
  return s.scale === METRIC ? SLOPE_M : Math.SQRT2
}

// Consecutive pipe nodes can have a vertical return and a single sloped
// shoulder. Extra horizontal hops are pass-through bridge tiles only.
export function segmentLength(s: Context, dir: Face, dz: number, bridges = 0) {
  if (dir >= 4) return LEVEL_M
  const length = dz === 0 ? stepLength(s) : shoulderLength(s) + (Math.abs(dz) - 1) * LEVEL_M
  return length + bridges * stepLength(s)
}

/** Friction and thermal resistance are calibrated per horizontal span. */
export function resistanceLength(s: Context, dir: Face, dz: number, bridges = 0) {
  return segmentLength(s, dir, dz, bridges) / stepLength(s)
}

/** Level and body positions use metres vertically, including old saves. */
export function depthM(liters: number, capacityL: number) {
  return (liters / capacityL) * LEVEL_M
}

export function litersAtDepth(depth: number, capacityL: number) {
  return (depth * capacityL) / LEVEL_M
}

/** Actual normal velocity, separate from visual clamping of tiny ripples. */
export function faceSpeedMS(flowLS: number, dir: Face, wetHeights: number) {
  return wetHeights > 0 ? flowLS / (L_PER_M3 * faceAreaM2(dir) * wetHeights) : 0
}
