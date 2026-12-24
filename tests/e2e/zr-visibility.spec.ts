import { test, expect } from '@playwright/test'
import { serializeGame } from '@/persistence/json/serialize'
import { addLiquid } from '@/simulation/space/matter'
import { RoutePlan } from '@/world/plan'
import { siteOf, DOWN } from '@/world/space/geometry'
import { at, build, lab, place } from '../../scripts/z-labs'
import { openEmptyFactory } from './game'
import { site } from './site'

function crossing() {
  const g = lab()
  const river = [1, 2, 3, 4, 5].flatMap((x) => Array.from({ length: 7 }, (_, i) => at(x + 6, i - 5, -1)))
  build(
    g,
    river.map((cell) => ({ action: 'dig', cell })),
  )
  for (const y of [0, 2]) {
    const route = new RoutePlan(g, y === 2 ? 'insulated_belt' : 'pipe', 'bed')
    route.add(siteOf(at(5, y - 2)), siteOf(at(13, y - 2)))
    expect(route.commit(g)).toBe(true)
  }
  for (const x of [1, 2, 3]) place(g, x + 6, -4, -1, 'pipe')
  build(
    g,
    [0, 1, 2, 3, 4, 5, 6].map((x) => ({
      action: 'panel',
      cell: at(x + 6, -4),
      dir: DOWN,
      material: 'iron',
      fitting: 'wall',
    })),
  )
  for (const cell of river) addLiquid(g.world.space, cell, { water: 850 }, 20)
  return JSON.stringify(serializeGame(g))
}

for (const [width, height] of [
  [375, 667],
  [1280, 800],
] as const) {
  const touch = width < 1000
  test.describe('液面与遮挡 ' + width, () => {
    test.use({
      viewport: { width, height },
      hasTouch: touch,
      isMobile: touch,
      deviceScaleFactor: touch ? 2 : 1,
    })
    test('水下管道和隧道带透过水面可见，切层还原原色', async ({ page }) => {
      await page.addInitScript((raw) => localStorage.setItem('pocket_factory_v1', raw), crossing())
      const errors = await openEmptyFactory(page)
      const { pan, level, pos } = site(page, touch)
      await pan(23, 18)
      const sample = async (name: string) => {
        if (process.env.ZR_RECORD) await page.screenshot({ path: '/tmp/zvis-' + width + '-' + name + '.png' })
        return page.locator('#gameCanvas').evaluate(
          (node, points) => {
            const c = node as HTMLCanvasElement
            const ctx = c.getContext('2d')!
            const rect = c.getBoundingClientRect()
            return points.map(({ x, y }) => {
              const px = ((x - rect.left) * c.width) / rect.width
              const py = ((y - rect.top) * c.height) / rect.height
              const data = ctx.getImageData(px - 2, py - 2, 5, 5).data
              const avg = (k: number) => data.filter((_, i) => i % 4 === k).reduce((a, b) => a + b, 0) / 25
              return { r: avg(0), g: avg(1), b: avg(2) }
            })
          },
          [pos(0, 0), pos(0, -1), pos(0, 2.37), pos(-1, -2), pos(1, -2)],
        )
      }
      const surface = await sample('surface')
      await level(-1)
      const under = await sample('under')
      // Identical deck panels conceal a pipe on the left and only water on the right.
      expect(Math.abs(surface[3]!.g - surface[4]!.g)).toBeLessThan(8)
      expect(under[3]!.g).toBeLessThan(under[4]!.g - 30)
      expect(under[3]!.g).toBeCloseTo(under[0]!.g, 0)
      expect(surface[0]!.g).toBeLessThan(surface[1]!.g - 20)
      expect(surface[0]!.g).toBeGreaterThan(under[0]!.g + 10)
      expect(surface[2]!.r).toBeGreaterThan(surface[1]!.r + 30)
      expect(surface[2]!.r).toBeLessThan(under[2]!.r - 10)
      expect(errors).toEqual([])
    })
  })
}
