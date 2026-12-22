import { expect, test, type Page } from '@playwright/test'
import { openEmptyFactory, locateTiles } from './game'

async function inspect(page: Page) {
  const target = (await locateTiles(page))(2.5, -0.5)
  await page.mouse.click(target.x, target.y)
  await page.locator('#params').click()
}
for (const width of [375, 1280]) {
  test(`自动控制和节流设置可保存并恢复手动 · ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 800 })
    const errors = await openEmptyFactory(page)
    await page.evaluate(() => {
      const key = 'pocket_factory_v1'
      const data = JSON.parse(localStorage.getItem(key) ?? '{}')
      data.buildings = [
        { t: 'regulator', x: 25, y: 23, d: 1 },
        { t: 'tank', x: 21, y: 26, d: 0, fl: { cm: 15, c: 25, fm: { water: 1400 } } },
      ]
      localStorage.setItem(key, JSON.stringify(data))
    })
    await page.reload()
    await inspect(page)
    const btn = (name: string) => page.getByRole('button', { name, exact: true })
    await btn('节流降压').click()
    await expect(btn('节流降压')).toHaveAttribute('aria-pressed', 'true')
    await btn('自动控制').click()
    await page.getByLabel('信号', { exact: true }).selectOption('level')
    await expect(page.getByLabel('监测设备')).toContainText('储罐')
    await page.getByLabel('下限', { exact: true }).fill('30')
    await page.getByLabel('上限', { exact: true }).fill('60')
    await btn('应用控制').click()
    await expect(page.locator('#heatTitle')).toContainText('70%')
    await expect(page.locator('#heatDetail')).toContainText('≥ 60%')
    await page.reload()
    await inspect(page)
    await expect(btn('节流降压')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#heatTitle')).toContainText('允许运行')
    await btn('已启用自动控制').click()
    await btn('恢复手动').click()
    await expect(page.locator('#heatReport')).toBeHidden()
    expect(errors).toEqual([])
  })
}

test('双流路换热器可切换独立管口并观察两个方向', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  const errors = await openEmptyFactory(page)
  await page.evaluate(() => {
    const key = 'pocket_factory_v1'
    const data = JSON.parse(localStorage.getItem(key) ?? '{}')
    data.buildings = [{ t: 'heat_exchanger', x: 25, y: 23, d: 0 }]
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  await inspect(page)
  await page.getByRole('button', { name: '双流路换热', exact: true }).click()
  await expect(page.locator('#heatTitle')).toContainText('南北')
  await expect(page.locator('#heatDetail')).toContainText('东西')
  await page.locator('#inspTabPorts').click()
  const north = page.locator('#portsCrossGrid .dir-0')
  await expect(north).toContainText('南北路')
  await north.click()
  await expect(north).toContainText('已关闭')
  await expect(page.locator('#portsCrossGrid .dir-1')).toContainText('东西路')
  await page.locator('#inspTabObserve').click()
  await expect(page.locator('#tankObserveCanvas')).toBeVisible()
  expect(errors).toEqual([])
})
