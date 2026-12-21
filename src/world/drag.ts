import { isBelt, isPipe } from '@/buildings/guards'
import { isDragPipeTool } from '@/buildings/kinds'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Belt, Direction, Pipe, Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY } from '@/data/balance'
import { getPressureTier } from '@/simulation/fluid/properties'
import { getBuildingAt, inBounds } from './grid'
import { applyPlacement, finishPlacement } from './placement'

type PipeTool = Pipe['type'] | 'heat_pipe'
export type DragTool = Belt['type'] | PipeTool
export type Crossing = Position & { incoming: Direction }

/** 新管道先隔开平行的同压力管道，后续只打通沿拖动方向的接口。 */
function isolatePipe(game: GameState, x: number, y: number) {
  const pipe = getBuildingAt(game, x, y)
  if (!pipe) return
  let mask = 0
  const tier = getPressureTier(pipe.type)
  for (const d of DIRECTIONS) {
    const neighbor = getBuildingAt(game, x + DX[d], y + DY[d])
    if (
      pipe.type === 'heat_pipe'
        ? neighbor?.type === 'heat_pipe'
        : isPipe(neighbor) && getPressureTier(neighbor.type) === tier
    )
      mask |= 1 << d
  }
  pipe.closedMask = mask
}

function connect(game: GameState, from: Position, to: Position, dir: Direction) {
  const a = getBuildingAt(game, from.x, from.y)
  const b = getBuildingAt(game, to.x, to.y)
  if (a && isDragPipeTool(a.type)) a.closedMask = (a.closedMask ?? 0) & ~(1 << dir)
  if (b && isDragPipeTool(b.type)) b.closedMask = (b.closedMask ?? 0) & ~(1 << rotate(dir, 2))
}

/** 从上次指针位置沿 X 再沿 Y 补齐路径。停在交叉点时接入，继续直行才架桥。 */
export function extendPath(
  game: GameState,
  tool: DragTool,
  start: Position,
  end: Position,
  pending: Crossing | null,
  deferFinish = false,
): Crossing | null {
  if (!inBounds(start.x, start.y) || !inBounds(end.x, end.y)) return null
  const pipe = isDragPipeTool(tool)
  let placed = false
  const place = (at: Position, kind: DragTool | 'bridge', dir: Direction) => {
    if (!applyPlacement(game, at.x, at.y, kind, dir, true)) return
    if (isDragPipeTool(kind)) isolatePipe(game, at.x, at.y)
    placed = true
  }
  let current = start
  if (pipe && !getBuildingAt(game, current.x, current.y)) place(current, tool, 0)

  while (current.x !== end.x || current.y !== end.y) {
    const dir = current.x !== end.x ? (current.x < end.x ? 1 : 3) : current.y < end.y ? 2 : 0
    const next = { x: current.x + DX[dir], y: current.y + DY[dir] }
    if (!pipe) game.runtime.placeDir = dir
    const here = getBuildingAt(game, current.x, current.y)
    const crossing = pending?.x === current.x && pending.y === current.y
    if (
      pending &&
      crossing &&
      pending.incoming % 2 === dir % 2 &&
      here &&
      (pipe ? isDragPipeTool(here.type) : isBelt(here))
    ) {
      place(current, 'bridge', 0)
      if (pipe) {
        const incoming = pending.incoming
        const previous = { x: current.x - DX[incoming], y: current.y - DY[incoming] }
        connect(game, previous, current, incoming)
      }
    }
    if (!pipe) {
      const belt = getBuildingAt(game, current.x, current.y)
      if (!belt) place(current, tool, dir)
      else if (!crossing && belt.type === tool) belt.dir = dir
    }

    const existing = getBuildingAt(game, next.x, next.y)
    pending = null
    if (!existing) place(next, tool, pipe ? 0 : dir)
    else if (pipe) {
      if (isBelt(existing) || (isDragPipeTool(existing.type) && existing.type !== tool))
        place(next, 'bridge', 0)
      else if (existing.type === tool) pending = { ...next, incoming: dir }
    } else if (isDragPipeTool(existing.type)) {
      place(next, 'bridge', 0)
    } else if (isBelt(existing)) {
      if (existing.dir % 2 !== dir % 2) pending = { ...next, incoming: dir }
      else if (existing.type !== tool) place(next, tool, dir)
    }
    if (pipe) connect(game, current, next, dir)
    current = next
  }

  // 掩码与最后一次转向完成后再保存，避免刷新时恢复到半连接状态。
  if (deferFinish) return pending
  if (placed) finishPlacement(game)
  else game.emit({ type: 'save' })
  return pending
}
