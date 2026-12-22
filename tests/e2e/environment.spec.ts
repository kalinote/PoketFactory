import { expect, test } from '@playwright/test'
import { openEmptyFactory, locateTiles } from './game'

for (const width of [375, 1280]) {
  test(`鼓风机显示当地空气，三种进气模式可切换并保存 · ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 800 })
    const errors = await openEmptyFactory(page)
    await page.evaluate(() => {
      const key = 'pocket_factory_v1'
      const data = JSON.parse(localStorage.getItem(key) ?? '{}')
      data.buildings = [{ t: 'intake', x: 25, y: 23, d: 1 }]
      data.media = [{ id: 23 * 48 + 25, fractions: { o2: 0.14, n2: 0.66, co2: 0.2 }, excess: 50 }]
      localStorage.setItem(key, JSON.stringify(data))
    })
    const inspect = async () => {
      await page.reload()
      const point = (await locateTiles(page))(2.5, -0.5)
      await page.mouse.click(point.x, point.y)
      await expect(page.locator('#inspStatus')).toContainText('O₂')
      await page.locator('#params').click()
    }
    const btn = (name: string) => page.getByRole('button', { name, exact: true })
    await inspect()
    await expect(btn('优先供氧')).toHaveAttribute('aria-pressed', 'true')
    await btn('环境鼓风').click()
    await expect(btn('环境鼓风')).toHaveAttribute('aria-pressed', 'true')
    await btn('混合进气').click()
    await inspect()
    await expect(btn('混合进气')).toHaveAttribute('aria-pressed', 'true')
    expect(errors).toEqual([])
  })
}
