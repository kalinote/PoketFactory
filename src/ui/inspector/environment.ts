import type { GameState } from '@/core/types/game'
import type { Building } from '@/core/types/building'
import { COLS, DX, DY } from '@/data/balance'
import { cellId, intakePoint } from '@/world/space/geometry'
import { externalIntake, sampleLiquid } from '@/simulation/space/matter'
import { getObstacle, inBounds } from '@/world/grid'
import { game } from '@/app/session'
import { FLUIDS } from '@/data/fluids'
import { portLayer, sampleAir } from '@/simulation/environment/air'
import { sampleMedium } from '@/simulation/environment/media'

export function mediumText(x: number, y: number, water = false) {
  if (water && (game.world.space.hydrology || getObstacle(game, x, y) !== 'water')) {
    const { cell: id, height } = intakePoint(game.world, cellId(x, y, game.world.level))
    const l = sampleLiquid(game.world.space, id, height)
    if (!l && externalIntake(game.world.space, cellId(x, y, game.world.level))) return '旧厂取液口 · 计量供水'
    if (!l) return game.world.space.deposits.has(id) ? '取液口被固体封堵' : '取液口缺液'
    return (
      Object.entries(l.fluids)
        .map(([k, v]) => FLUIDS[k]!.name + ' ' + Number(((100 * v) / l.liters).toFixed(2)) + '%')
        .join(' · ') +
      ' · ' +
      l.temp.toFixed(1) +
      ' °C'
    )
  }
  const level = portLayer(game, x, y)
  const air = sampleAir(game, x, y, level)
  const { fractions, temp } = water ? sampleMedium(game, x, y, true) : air
  const other = Object.entries(fractions)
    .filter(([key, v]) => v >= 0.0005 && (water ? key !== 'water' : key !== 'o2' && key !== 'n2'))
    .sort((a, b) => b[1] - a[1])[0]
  const parts = [(water ? '水温 ' : '空气 ') + temp.toFixed(1) + '°C']
  if (level && !water) parts.push('上层')
  if (!water) parts.push('O₂ ' + ((fractions.o2 ?? 0) * 100).toFixed(1) + '%')
  if (other) parts.push((FLUIDS[other[0]]?.formula ?? other[0]) + ' ' + (other[1] * 100).toFixed(1) + '%')
  if (water && temp > 22) parts.push('取水口宜远离热排水')
  else if (!water) {
    if (air.pressure >= 2.45) parts.push('排气背压高')
    else if (air.pressure < 0.6) parts.push('气量不足')
    else if ((fractions.o2 ?? 0) < (air.space.fractions.o2 ?? 0) - 0.01) parts.push('注意废气回流')
  }
  return parts.join(' · ')
}

export function intakeWarning(g: GameState, b: Building<'intake' | 'vent'>, x: number, y: number) {
  const air = sampleAir(g, x, y, portLayer(g, x, y))
  const field = g.world.atmosphere
  if (b.type === 'vent')
    return field.events.get(air.id)?.action === '排气受阻' || air.pressure >= 2.49
      ? '排气背压高，检查通风或移走排气口'
      : ''
  if (!b.powered || b.powerRatio <= 0 || b.blowMode === 'env') return ''
  if (air.pressure < 0.6) return '本地气量不足，降低取气转速或补气'
  if ((air.fractions.o2 ?? 0) < (air.space.fractions.o2 ?? 0) - 0.01) {
    const from = field.flows.get(air.id)?.from
    if (from !== undefined) {
      const dx = DX[from] ?? 0,
        dy = DY[from] ?? 0
      const event = field.events.get(air.id + dy * COLS + dx)
      if (inBounds(x + dx, y + dy) && event?.action === '排气' && event.amount > 0)
        return '进气氧含量下降，' + ['北', '东', '南', '西'][from] + '侧排气格有气流进入'
    }
    return '进气氧含量下降，检查回流和附近耗氧设备'
  }
  return ''
}
