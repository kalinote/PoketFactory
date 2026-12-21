// Bake facets and seams once per seed. Keep decoration independent of simulation RNG.
export const veinColors: Record<string, string> = {
  iron_ore: '#64afff',
  copper_ore: '#ff9c4e',
  galena_ore: '#b293ff',
  coal: '#8296aa',
}
export function drawDeposit(c: CanvasRenderingContext2D, x: number, y: number, ore: string, size: number) {
  const tint = veinColors[ore] ?? '#96cacd'
  const variant = (x * 37 + y * 13 + x * y) % 5
  c.save()
  c.translate(x * size, y * size)
  c.scale(size / 48, size / 48)
  const facet = (fill: string, ...xy: number[]) => {
    c.fillStyle = fill
    c.beginPath()
    for (let i = 0; i < xy.length; i += 2) c.lineTo(xy[i]!, xy[i + 1]!)
    c.closePath()
    c.fill()
  }
  c.fillStyle = tint + '1d'
  c.fillRect(1, 1, 46, 46)
  c.translate(24, 24)
  c.rotate(variant * 1.24)
  const shard = (dx: number, dy: number, r: number) => {
    c.save()
    c.translate(dx, dy)
    c.scale(r, r)
    facet('#080f19ba', -11, 0, -5, -9, 4, -11, 11, -4, 10, 8, 0, 12, -9, 9)
    facet(tint, -10, -1, -4, -9, 4, -10, 10, -4, 8, 6, 0, 9, -8, 6)
    facet(ore === 'coal' ? '#222a36' : '#05152770', -10, -1, -3, -3, 5, 0, 0, 9, -8, 6)
    facet(ore === 'coal' ? '#111823' : '#08111c9e', 5, 0, 10, -4, 8, 6, 0, 9)
    facet('#fff6dc75', -10, -1, -4, -9, 4, -10, -3, -3)
    facet('#fff9e343', -3, -3, 4, -10, 10, -4, 5, 0)
    c.restore()
  }
  shard(-10, -9, 0.72)
  shard(10, -7, 0.87)
  shard(-4, 7, 1 + variant * 0.048)
  shard(12, 10, 0.42)
  c.restore()
}
