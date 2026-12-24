import { canRotate, rotateBuilding } from '@/buildings/rotation'
import type { Building, Direction } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { opposite } from './geometry'
import { unsupported } from './support'

// Rotating a support or separating two parallel runs can cut the only
// load path. A rejected operation never reaches the renderer or save file.
export function turnBuilding(game: GameState, b: Building) {
  if (!canRotate(b)) return false
  const s = game.world.space
  const before = { ...b }
  rotateBuilding(b)
  if (s.enabled && unsupported(game.world) !== null) {
    Object.assign(b, before)
    game.emit({ type: 'toast', message: '旋转会使线路失去支撑，请先补架' })
    return false
  }
  s.revision++
  return true
}
export function switchJointPort(
  game: GameState,
  b: Building,
  d: Direction,
  peer: Building | null,
  open: boolean,
) {
  const left = b.closedMask,
    right = peer?.closedMask
  const s = game.world.space
  if (open) {
    b.closedMask = (left ?? 0) & ~(1 << d)
    if (peer) peer.closedMask = (right ?? 0) & ~(1 << opposite[d])
  } else b.closedMask = (left ?? 0) | (1 << d)
  if (s.enabled && unsupported(game.world) !== null) {
    b.closedMask = left
    if (peer) peer.closedMask = right
    game.emit({ type: 'toast', message: '此接口影响悬挑跨度，请先补架' })
    return false
  }
  s.revision++
  return true
}
