import { expect, test } from '@playwright/test'
import { openEmptyFactory, locateTiles } from './game'
for (const width of [375, 1280]) {
  test(`电化学槽显示电热与副产物，可分排并退回正极 · ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 800 })
    const errors = await openEmptyFactory(page)
    await page.evaluate(() => {
      const key = 'pocket_factory_v1'
      const data = JSON.parse(localStorage.getItem(key) ?? '{}')
      data.buildings = [
        { t: 'cell', x: 25, y: 23, d: 1, cl: { an: ['iron_ingot'], ca: ['coal'], el: { h2so4: 9 } } },
        { t: 'storage', x: 25, y: 22, d: 0, st: { p: 1, om: 1, it: [] } },
      ]
      localStorage.setItem(key, JSON.stringify(data))
    })
    async function inspect() {
      await page.reload()
      const point = (await locateTiles(page))(2.5, -0.5)
      await page.mouse.click(point.x, point.y)
    }
    await inspect()
    await expect(page.locator('#heatTitle')).toContainText('余热')
    await expect(page.locator('#heatDetail')).toContainText('FeSO₄')
    await expect(page.locator('#heatReport')).toBeInViewport({ ratio: 1 })
    await page.locator('#params').click()
    const split = page.getByRole('button', { name: '气液分排', exact: true })
    await split.click()
    await expect(split).toHaveAttribute('aria-pressed', 'true')
    await inspect()
    await page.locator('#params').click()
    await expect(split).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: '取出正极', exact: true }).click()
    await expect(page.locator('#heatDetail')).toContainText('正极 空')
    expect(errors).toEqual([])
  })
}

test('火炉直烧显示供热和烟气去向', async ({ page }) => {
  const errors = await openEmptyFactory(page)
  await page.evaluate(() => {
    const key = 'pocket_factory_v1'
    const data = JSON.parse(localStorage.getItem(key) ?? '{}')
    data.buildings = [{ t: 'furnace', x: 25, y: 23, d: 1, sm: { fb: ['coal', 'coal', 'coal'], be: 1 } }]
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  const point = (await locateTiles(page))(2.5, -0.5)
  await page.mouse.click(point.x, point.y)
  await expect(page.locator('#heatDetail')).toContainText('燃烧供热')
  await expect(page.locator('#heatDetail')).toContainText('排入空气')
  expect(errors).toEqual([])
})
