import { game } from '@/app/session'
import { FLUIDS } from '@/data/fluids'
import { sampleMedium } from '@/simulation/environment/media'

export function mediumText(x: number, y: number, water = false) {
  const { fractions, temp } = sampleMedium(game, x, y, water)
  const other = Object.entries(fractions)
    .filter(([key, v]) => v >= 0.0005 && (water ? key !== 'water' : key !== 'o2' && key !== 'n2'))
    .sort((a, b) => b[1] - a[1])[0]
  const parts = [(water ? '水温 ' : '空气 ') + temp.toFixed(1) + '°C']
  if (!water) parts.push('O₂ ' + ((fractions.o2 ?? 0) * 100).toFixed(1) + '%')
  if (other) parts.push((FLUIDS[other[0]]?.formula ?? other[0]) + ' ' + (other[1] * 100).toFixed(1) + '%')
  if (water && temp > 22) parts.push('取水口宜远离热排水')
  else if (!water && (fractions.o2 ?? 0) < 0.2) parts.push('注意废气回流')
  return parts.join(' · ')
}
