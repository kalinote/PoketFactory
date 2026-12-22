import { expect, test } from '@playwright/test'
import { openEmptyFactory, locateTiles } from './game'

for (const width of [375, 1280]) {
  test(`吸收罐显示气体分压、传质速率及混液组成 · ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 800 })
    const errors = await openEmptyFactory(page)
    await page.evaluate(() => {
      const key = 'pocket_factory_v1'
      const data = JSON.parse(localStorage.getItem(key) ?? '{}')
      data.buildings = [
        { t: 'tank', x: 25, y: 23, d: 0, fl: { cm: 15, c: 12, fm: { water: 500, co2: 1200 } } },
      ]
      localStorage.setItem(key, JSON.stringify(data))
    })
    await page.reload()
    const point = (await locateTiles(page))(2.5, -0.5)
    await page.mouse.click(point.x, point.y)
    await expect(page.locator('#heatDetail')).toContainText('CO₂ 吸收')
    await expect(page.locator('#heatDetail')).toContainText('分压')
    await expect(page.locator('#heatReport')).toBeInViewport({ ratio: 1 })
    await page.locator('#params').click()
    await page.locator('#inspTabObserve').click()
    await expect(page.locator('#tankObserveCanvas')).toBeVisible()
    expect(errors).toEqual([])
  })
}
