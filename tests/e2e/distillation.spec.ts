import { test, expect, type Locator } from '@playwright/test'
import { locateTiles, openEmptyFactory, readFactory } from './game'

for (const mobile of [true, false]) {
  test.describe(mobile ? '触屏' : '鼠标', () => {
    test.use({
      viewport: mobile ? { width: 375, height: 667 } : { width: 1280, height: 800 },
      hasTouch: mobile,
      isMobile: mobile,
    })
    test('从空地搭建十件设备，配置蒸馏顶口和仅导热面，断开再恢复热路', async ({ page }) => {
      test.setTimeout(90000)
      const errors = await openEmptyFactory(page, false, 500)
      const press = (el: Locator) => (mobile ? el.tap() : el.click())
      const button = (selector: string) => press(page.locator(selector))
      const at = async (x: number, y = 20) => {
        const point = (await locateTiles(page))(x - 22.5, y - 23.5)
        if (mobile) await page.touchscreen.tap(point.x, point.y)
        else await page.mouse.click(point.x, point.y)
      }
      async function tool(category: string, device: string) {
        await button('#allTools')
        await button(`[data-cat="${category}"]`)
        await button(`[data-tool="${device}"]`)
      }
      await tool('craft', 'furnace')
      await at(20)
      await tool('power', 'turbine')
      await at(21)
      await tool('fluid', 'insulated_pipe')
      await at(22)
      await tool('fluid', 'vent')
      await at(22, 19)
      await tool('heat', 'heat_pipe')
      await at(23)
      await tool('storage', 'tank')
      await at(20, 21)
      await at(24)
      await at(25)
      await tool('heat', 'heat_exchanger')
      await at(25, 19)
      await at(25, 21)
      await button('[data-cat="pan"]')
      const layout = await readFactory(page)
      expect(layout.buildings).toHaveLength(10)
      async function ports(x: number, y = 20) {
        await at(x, y)
        await button('#params')
        await button('#inspTabPorts')
      }
      const port = (d: number) => page.locator('#portsCrossGrid .dir-' + d)
      const close = () => button('#inspClose')
      await at(20)
      await button('#params')
      const pressure = page.getByRole('spinbutton', { name: '背压设定' })
      await pressure.fill('5')
      await pressure.press('Enter')
      await button('#inspTabPorts')
      for (const [d, role] of [
        [3, '燃入'],
        [1, '流/气出'],
        [2, '自动进'],
      ] as const) {
        await press(port(d))
        await press(page.locator('#portConfigDrawer').getByRole('button', { name: role, exact: true }))
      }
      await close()
      for (const [x, d] of [
        [24, 1],
        [25, 3],
      ] as const) {
        await ports(x)
        await press(port(d))
        await press(page.locator('#portConfigDrawer').getByRole('button', { name: '顶口 (上层)' }))
        await expect(port(d)).toContainText('顶口')
        await close()
      }
      for (const [x, y, d] of [
        [25, 19, 2],
        [25, 21, 0],
      ] as const) {
        await ports(x, y)
        await press(port(d))
        await expect(port(d)).toContainText('仅导热')
        await close()
      }
      // Load a warm feed and fuel into the actual player-built layout.
      // No heat links, flow settings, vapour or distillate come from the fixture.
      await page.evaluate(() => {
        const key = 'pocket_factory_v1'
        const data = JSON.parse(localStorage.getItem(key) ?? '{}')
        for (const b of data.buildings) {
          if (b.t === 'furnace') b.sm.fb = Array(10).fill('coal')
          if (b.t === 'tank' && b.x === 20) Object.assign(b.fl, { fm: { water: 60 } })
          if (b.t === 'tank' && b.x === 24) Object.assign(b.fl, { fm: { water: 20, ch3oh: 20 }, c: 86 })
        }
        localStorage.setItem(key, JSON.stringify(data))
      })
      await page.reload()
      await button('#btnSpeed')
      await at(24)
      await expect(page.locator('#heatDetail')).toContainText('甲醇蒸气', { timeout: 24000 })
      await expect(page.locator('#heatDetail')).toContainText('主要来自西侧')
      await close()
      await at(25)
      await expect(page.locator('#inspStatus')).toContainText(/甲醇 [\d.<]+L/, { timeout: 24000 })
      await expect(page.locator('#inspStatus')).toContainText(/水 [\d.<]+L/)
      await button('#params')
      await button('#reactionBox')
      await expect(page.locator('#reactionModal')).toBeVisible()
      await page.locator('#reactionSearch').fill('铁熔化')
      await expect(page.locator('#reactionPickerList')).toContainText('随压力变化')
      await button('#closeReactionModal')
      await close()
      await ports(23)
      await press(port(1))
      await expect(port(1)).toHaveClass(/is-closed/)
      await close()
      await at(24)
      await expect(page.locator('#heatDetail')).not.toContainText('主要来自西侧')
      await close()
      await ports(23)
      await press(port(1))
      await expect(port(1)).toHaveClass(/is-conn/)
      await close()
      await at(24)
      await expect(page.locator('#heatDetail')).toContainText('主要来自西侧')
      expect(errors).toEqual([])
    })
  })
}
