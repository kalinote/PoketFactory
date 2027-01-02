import { test, expect, type Page } from '@playwright/test'
import { serializeGame } from '@/persistence/json/serialize'
import { addLiquid } from '@/simulation/space/matter'
import { injectLiquid } from '@/simulation/space/liquid'
import { at, build, lab, place } from '../../scripts/z-labs'
import { committed, openEmptyFactory } from './game'
import { site } from './site'

async function snapshot(page: Page) {
  return committed(page).evaluate(() => {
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
      test.setTimeout(70000)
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
      const { pan, hit, mark, drag } = site(page, touch)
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
      await expect(page.locator('#btnQuickRotate')).toBeHidden()
      for (const sel of ['#routeMode', '#routeConfirm', '#routeCancel']) {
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
      await expect(page.locator('#inspName')).toContainText('低压管道')
      await expect(page.locator('#zHome')).toHaveAttribute('data-level', '-2')
      await hit('#deviceSite')
      await expect(page.locator('#zConfirm')).toHaveText('看剖面')
      await hit('#zConfirm')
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
    test('贴底预览和施工在同一层跨过两条短沟', async ({ page }) => {
      test.setTimeout(70000)
      const g = lab()
      const trench = [1, 2, 1, 3, 1].flatMap((depth, i) =>
        Array.from({ length: depth }, (_, j) => at(i + 1, 0, -1 - j)),
      )
      build(
        g,
        trench.map((cell) => ({ action: 'dig' as const, cell })),
      )
      for (const cell of trench) addLiquid(g.world.space, cell, { water: 1000 }, 20)
      g.runtime.creativeMode = false
      g.economy.coins = 300
      await page.addInitScript(
        (raw) => localStorage.setItem('pocket_factory_v1', raw),
        JSON.stringify(serializeGame(g)),
      )
      const errors = await openEmptyFactory(page)
      const { pan, hit, drag, mark } = site(page, touch)
      await pan(17, 20)
      await hit('#allTools')
      await hit('[data-cat=fluid]')
      await hit('[data-tool=pipe]:visible')
      await hit('#routeMode')
      await drag(-4, 0, 8, 0)
      await expect(page.locator('#routeSummary')).toContainText('Z0 → Z0 · 9 格 · 新增 0 根支架')
      await expect(page.locator('#routeConfirm')).toHaveText('铺设 $36')
      if (process.env.ZR_RECORD) await page.screenshot({ path: '/tmp/zr-' + width + '-terrace.png' })
      await hit('#routeConfirm')
      expect(await snapshot(page)).toMatchObject({ coins: 264, posts: 0, joints: 2, under: 5, buildings: 4 })
      await hit('#toolContext [data-cat=pan]')
      await mark()
      await expect(page.locator('#inspName')).toContainText('低压管道')
      await expect(page.locator('#zHome')).toHaveAttribute('data-level', '-1')
      await hit('#deviceSite')
      await expect(page.locator('#zConfirm')).toHaveText('看剖面')
      await hit('#zConfirm')
      await expect(page.locator('#zSlice')).toBeVisible()
      if (process.env.ZR_RECORD) await page.screenshot({ path: '/tmp/zr-' + width + '-terrace-built.png' })
      expect(errors).toEqual([])
    })
    test('水中手动立柱、切换终点层、余压与水下管壁读数', async ({ page }) => {
      test.setTimeout(70000)
      const g = lab()
      build(g, [
        { action: 'dig', cell: at(-1, 0, -1) },
        ...[1, 2, 3, 4].flatMap((x) => [-1, -2].map((z) => ({ action: 'dig' as const, cell: at(x, 0, z) }))),
      ])
      injectLiquid(g, at(-1, 0, -1), { water: 900 }, 30, 10)
      // Start at equilibrium. A pulse in the middle two cells can briefly
      // expose the pipe before the browser pauses the simulation.
      for (const x of [1, 2, 3, 4]) injectLiquid(g, at(x, 0, -2), { water: 300 }, 17, 10)
      place(g, -1, 0, 0, 'pump', 1)
      place(g, -1, 1, 0, 'terminal')
      place(g, -2, 1, 0, 'solar')
      place(g, 3, 0, -2, 'pipe')
      g.runtime.creativeMode = false
      g.economy.coins = 300
      await page.addInitScript(
        (d) => localStorage.setItem('pocket_factory_v1', d),
        JSON.stringify(serializeGame(g)),
      )
      const errors = await openEmptyFactory(page)
      const { pan, hit, mark, drag, equip, pos, close, level } = site(page, touch)
      await pan(16, 20)
      await equip('post')
      const client = await page.context().newCDPSession(page)
      if (touch) await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pos()] })
      else {
        await page.mouse.move(pos().x, pos().y)
        await page.mouse.down()
      }
      await expect(page.locator('#zDetail')).toContainText('柱脚 Z-2')
      await expect(page.locator('#zConfirm')).toContainText('$7')
      if (touch) await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      else await page.mouse.up()
      await client.detach()
      await expect(page.locator('#zLocation')).toHaveText('支架')
      await close()
      const saved = await snapshot(page)
      expect(saved).toMatchObject({ posts: 1, coins: 293 })
      await hit('#allTools')
      await hit('[data-cat=fluid]')
      await hit('[data-tool=pipe]:visible')
      await drag(-2, 0, 5, 0)
      // Reuse the hand-built post. A level route needs no second confirmation.
      expect(await snapshot(page)).toMatchObject({ posts: 1, buildings: 9, coins: 269 })
      await hit('#undoRoute')
      expect(await snapshot(page)).toEqual(saved)
      await hit('#routeMode')
      await drag(-2, 0, 5, 0)
      await expect(page.locator('#routeConfirm')).toBeDisabled()
      await hit('#routeMode')
      await expect(page.locator('#routeSummary')).toContainText('预计余压')
      await level(1)
      await expect(page.locator('#routeSummary')).toContainText('Z0 → Z+1')
      await expect(page.locator('#routeConfirm')).toBeEnabled()
      if (process.env.ZR_RECORD) await page.screenshot({ path: '/tmp/zr-' + width + '-pressure.png' })
      await hit('#routeCancel')
      expect(await snapshot(page)).toEqual(saved)
      await hit('#toolContext [data-cat=pan]')
      await level(-2)
      await mark(1, 0)
      await hit('#params')
      const reading = page.locator('#wallReading')
      await expect(reading).toBeVisible()
      await expect(reading).toContainText('浸没 100%')
      await expect(reading).toContainText('kW')
      if (process.env.ZR_RECORD) await page.screenshot({ path: '/tmp/zr-' + width + '-info.png' })
      expect(errors).toEqual([])
    })
  })
}
