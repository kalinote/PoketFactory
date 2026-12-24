import { test, expect, type Page } from '@playwright/test'
import { serializeGame } from '@/persistence/json/serialize'
import { at, build, lab } from '../../scripts/z-labs'
import { openEmptyFactory } from './game'
import { site } from './site'

async function snapshot(page: Page) {
  return page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('pocket_factory_v1')!)
    const s = raw.space
    return {
      coins: raw.coins,
      buildings: raw.buildings.length,
      posts: s.posts?.length ?? 0,
      joints: s.joints?.length ?? 0,
      under: s.levels.reduce((n: number, l: { buildings: unknown[] }) => n + l.buildings.length, 0),
    }
  })
}
for (const [width, height] of [
  [375, 667],
  [568, 320],
  [1280, 800],
] as const) {
  const touch = width < 1000
  test.describe('立体线路 ' + width + ' × ' + height, () => {
    test.use({
      viewport: { width, height },
      hasTouch: touch,
      isMobile: touch,
      deviceScaleFactor: touch ? 2 : 1,
    })
    test('预览切换、取消、联动撤销、重载、方格剖面', async ({ page }) => {
      const g = lab()
      build(
        g,
        [1, 2, 3, 4].flatMap((x) => [-1, -2].map((z) => ({ action: 'dig' as const, cell: at(x, 0, z) }))),
      )
      g.runtime.creativeMode = false
      g.economy.coins = 300
      await page.addInitScript(
        (d) => {
          const key = 'pocket_factory_v1'
          if (!localStorage.getItem(key)) localStorage.setItem(key, d)
        },
        JSON.stringify(serializeGame(g)),
      )
      const errors = await openEmptyFactory(page)
      const { pan, hit, mark, drag, menu } = site(page, touch)
      await pan(16, 20)
      await hit('#allTools')
      await hit('[data-cat=fluid]')
      await hit('[data-tool=pipe]:visible')
      const mode = page.locator('#routeMode')
      const summary = page.locator('#routeSummary')
      const before = await snapshot(page)
      await expect(mode).toHaveText('自动支架')
      await drag(-2, 0, 5, 0)
      const capture = async (name: string) => {
        if (process.env.ZR_RECORD) await page.screenshot({ path: '/tmp/zr-' + width + '-' + name + '.png' })
      }
      await capture('auto')
      await expect(summary).toContainText('6 格 · 新增 1 根支架')
      await hit('#routeMode')
      await expect(mode).toHaveText('贴底铺设')
      await expect(summary).toContainText('8 格 · 新增 0 根支架')
      await capture('bed')
      expect((await page.locator('#toolContext').boundingBox())!.y).toBeGreaterThan(height / 2)
      expect((await page.locator('#routeReview').boundingBox())!.y).toBeGreaterThan(height / 2)
      for (const sel of ['#routeMode', '#routeConfirm', '#routeCancel', '#btnQuickRotate']) {
        const rect = (await page.locator(sel).boundingBox())!
        expect(rect.x).toBeGreaterThanOrEqual(0)
        expect(rect.y).toBeGreaterThanOrEqual(0)
        expect(rect.x + rect.width).toBeLessThanOrEqual(width)
        expect(rect.y + rect.height).toBeLessThanOrEqual(height)
        if (touch) expect(rect.height).toBeGreaterThanOrEqual(44)
      }
      await hit('#routeCancel')
      expect(await snapshot(page)).toEqual(before)
      await drag(-2, 0, 5, 0)
      await hit('#routeMode')
      await hit('#routeConfirm')
      expect(await snapshot(page)).toMatchObject({ posts: 1, joints: 0, buildings: 6 })
      await hit('#undoRoute')
      expect(await snapshot(page)).toEqual(before)
      await hit('#routeMode')
      await drag(-2, 0, 5, 0)
      await hit('#routeConfirm')
      const saved = await snapshot(page)
      expect(saved).toMatchObject({ posts: 0, joints: 4, buildings: 2, under: 6 })
      expect(saved.coins).toBeLessThan(before.coins)
      await page.reload()
      await hit('#btnPause')
      await pan(16, 20)
      await hit('#allTools')
      await hit('[data-cat=fluid]')
      await hit('[data-tool=pipe]:visible')
      await expect(mode).toHaveText('贴底铺设')
      await hit('#toolContext [data-cat=pan]')
      await mark(0, 0)
      await menu('section')
      const slice = page.locator('#zSlice')
      await expect(slice).toBeVisible()
      const box = (await slice.boundingBox())!
      expect(box.width).toBeLessThanOrEqual(touch ? 344 : 384)
      const cols = Math.min(15, Math.floor((box.width - 42) / 18))
      const unit = box.width / (cols + 84 / 44)
      expect(Math.abs(box.height / 6 - unit)).toBeLessThanOrEqual(1)
      await capture('section')
      const target = { x: box.x + box.width - unit / 2, y: box.y + unit * 3.5 }
      if (touch) await page.touchscreen.tap(target.x, target.y)
      else await page.mouse.click(target.x, target.y)
      await expect(page.locator('#zHome')).toHaveAttribute('data-level', '-2')
      expect(await snapshot(page)).toEqual(saved)
      expect(errors).toEqual([])
    })
  })
}
