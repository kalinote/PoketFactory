import type { Position } from '@/core/types/building'

export interface WallEdge extends Position {
  dir: 0 | 1 | 2 | 3
}

// Centres on a doubled grid give the same coordinate on both sides of
// a wall and put perpendicular edges sharing a vertex exactly (1, 1) apart.
function center(edge: WallEdge) {
  const { x, y, dir } = edge
  return { x: x * 2 + (dir === 1 ? 2 : dir === 3 ? 0 : 1), y: y * 2 + (dir === 2 ? 2 : dir === 0 ? 0 : 1) }
}
function same(a: WallEdge, b: WallEdge) {
  const u = center(a),
    v = center(b)
  return u.x === v.x && u.y === v.y
}

/** Follow the edges actually traced. Interpolate a skipped pointer sample
 * only on a straight line. Never guess a bend or finish an open perimeter. */
export function traceWall(previous: readonly WallEdge[], edge: WallEdge): readonly WallEdge[] {
  const last = previous.at(-1)
  if (!last) return [edge]
  const a = center(last),
    b = center(edge)
  const dx = b.x - a.x,
    dy = b.y - a.y
  if (!dx && !dy) return previous
  const corner = Math.abs(dx) === 1 && Math.abs(dy) === 1
  if (!corner && (last.dir % 2 ? dx : dy)) return previous
  const path = previous.slice()
  function visit(p: WallEdge) {
    const back = path.at(-2)
    if (back && same(back, p)) path.pop()
    else path.push(p)
  }
  const count = corner ? 1 : (Math.abs(dx) + Math.abs(dy)) / 2
  for (let i = 1; i < count; i++)
    visit({ x: last.x + i * Math.sign(dx), y: last.y + i * Math.sign(dy), dir: last.dir })
  visit(edge)
  return path
}
