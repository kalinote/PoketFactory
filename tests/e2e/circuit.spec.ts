import { expect, test } from '@playwright/test'
import { openEmptyFactory, locateTiles } from './game'

for (const width of [375, 1280]) {
  test(`切换负载、测开路电势并在重载后恢复发电 · ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 800 })
    const errors = await openEmptyFactory(page)
    await page.evaluate(() => {
      const key = 'pocket_factory_v1',
        data = JSON.parse(localStorage.getItem(key) ?? '{}')
      data.buildings = [
        {
          t: 'cell',
          x: 25,
          y: 23,
          d: 1,
          cl: {
            an: ['iron_ingot', 'iron_ingot'],
            ca: ['copper_ingot'],
            el: { h2so4: 14 },
            gi: { o2: 1500 },
            circuit: 'open',
          },
        },
      ]
      localStorage.setItem(key, JSON.stringify(data))
    })
    async function inspect() {
      await page.reload()
      const pt = (await locateTiles(page))(2.5, -0.5)
      await page.mouse.click(pt.x, pt.y)
      await page.locator('#params').click()
    }
    await inspect()
    const readout = page.locator('#electricReading')
    const mode = (name: string) => page.getByRole('button', { name, exact: true })
    await expect(mode('开路')).toHaveAttribute('aria-pressed', 'true')
    await expect(readout).toContainText('1.67 V')
    await expect(readout).toContainText('电流 0.00')
    await mode('跟随电网').click()
    await expect(page.locator('#inspStateTag')).toContainText('等待负载')
    const voltage = page.getByRole('spinbutton', { name: '蓄电池充电电压' })
    await voltage.fill('2.2')
    await voltage.press('Enter')
    await inspect()
    await expect(mode('跟随电网')).toHaveAttribute('aria-pressed', 'true')
    await expect(voltage).toHaveValue('2.2')
    await mode('满载运行').click()
    await expect(readout).toContainText('负极已耗')
    await expect(page.locator('#heatDetail')).toContainText('FeSO₄')
    await expect(page.locator('#reactionBox')).toContainText('氧电池')
    await expect(readout).not.toContainText('电流 0.00')
    expect(await readout.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    expect(errors).toEqual([])
  })
}
