// Keep the return leg on the far wall of a one-tile gully, apart
// from the straight riser. The preview and built section share this path.
export function profileSegment(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  endX: number,
  endY: number,
  step: number,
) {
  if (x !== endX && Math.abs(endY - y) > 1.5 * step) {
    const up = endY < y
    const wall = up ? x + (endX - x) * 0.35 : endX + (x - endX) * 0.35
    ctx.lineTo(wall, up ? y : y + 0.65 * step)
    ctx.lineTo(wall, up ? endY + 0.65 * step : endY)
  }
  ctx.lineTo(endX, endY)
}

// Label the two ends and one point on each summit / valley. A riser may
// contain six pipe cells in one map tile and should never paint six labels.
export function profileLabels(points: readonly { x: number; y: number; z: number }[]) {
  const marks = new Set<number>()
  if (!points.length) return marks
  marks.add(0)
  for (let start = 0; start < points.length;) {
    const z = points[start]!.z
    let end = start
    while (points[end + 1]?.z === z) end++
    const left = points[start - 1],
      right = points[end + 1]
    if (left && right && (left.z - z) * (right.z - z) > 0) {
      const i = Math.floor((start + end) / 2),
        j = Math.ceil((start + end) / 2)
      const u = points[i]!,
        v = points[j]!
      marks.add(u.y < v.y || (u.y === v.y && u.x <= v.x) ? i : j)
    }
    start = end + 1
  }
  marks.add(points.length - 1)
  return marks
}
