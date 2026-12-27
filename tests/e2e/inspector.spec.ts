import { test, expect, type Page } from '@playwright/test'
import { openEmptyFactory, locateTiles, readFactory } from './game'

async function inspectStorage(page: Page) {
  const cancel = page.locator('[data-cat="pan"]')
  if (await cancel.isVisible()) await cancel.click()
  const target = (await locateTiles(page))(2.5, -0.5)
  await page.mouse.click(target.x, target.y)
  await expect(page.locator('#inspName')).toContainText('缓存箱')
  await page.locator('#params').click()
  await page.locator('#inspTabPorts').click()
  await expect(page.locator('#portsCrossGrid .port-node')).toHaveCount(4)
  await page.locator('#portsCrossGrid .dir-1').click()
  await expect(page.locator('#inspClose')).toBeInViewport({ ratio: 1 })
  await expect(page.locator('#inspTabObserve')).toBeInViewport({ ratio: 1 })
}

test('缓存箱的接口角色、物品白名单与观察统计在刷新后可用', async ({ page }) => {
  const errors = await openEmptyFactory(page)
  await page.locator('#allTools').click()
  await page.locator('[data-cat="storage"]').click()
  await page.locator('[data-tool="storage"]').click()
  const point = (await locateTiles(page))(2.5, -0.5)
  await page.mouse.click(point.x, point.y)
  await inspectStorage(page)
  const drawer = page.locator('#portConfigDrawer')
  await drawer.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(page.locator('#portsCrossGrid .dir-1')).toHaveClass(/is-closed/)
  await drawer.getByRole('button', { name: '输出', exact: true }).click()
  const filter = drawer.locator('button.port-chip').filter({ hasText: '铁矿石' }).first()
  await filter.click()
  await expect(filter).toHaveClass(/selected/)
  await expect(page.locator('#inspTabPorts')).toContainText('1滤')
  await page.locator('#inspTabObserve').click()
  await expect(page.locator('#tankObserveCanvas')).toBeVisible()
  await page.setViewportSize({ width: 375, height: 667 })
  await page.reload()
  await inspectStorage(page)
  await expect(filter).toHaveClass(/selected/)
  await page.locator('#inspTabObserve').click()
  await expect(page.locator('#tankObserveCanvas')).toBeVisible()
  await page.locator('#inspTabStats').click()
  await expect(page.locator('#inspStatsCanvas')).toBeVisible()
  const range = page.locator('#statsRange [data-seconds="15"]')
  await range.click()
  await expect(range).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#inspStatsCanvas').click()
  await page.locator('#statsMetricPills button').filter({ hasText: '库存占比' }).click()
  await expect(page.locator('#statsRange')).toBeHidden()
  await page.locator('#inspTabInfo').click()
  await expect(page.locator('#inspInfoPane')).toBeVisible()
  expect(errors).toEqual([])
})

test('交付统计保留固体货值并按不同体积单位显示液体和气体', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  const errors = await openEmptyFactory(page)
  await page.evaluate(() => {
    const key = 'pocket_factory_v1'
    const data = JSON.parse(localStorage.getItem(key) ?? '{}')
    data.deliveredCounts = { iron_ore: 7 }
    data.deliveredFluids = { water: 5, o2: 350 }
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  const point = (await locateTiles(page))(0, 0)
  await page.mouse.click(point.x, point.y)
  await expect(page.locator('#hubTotalCount')).toHaveText('7 件')
  await expect(page.locator('#hubBars>div')).toHaveCount(12)
  await page.locator('#hubKinds [data-kind=liquid]').click()
  await expect(page.locator('#hubStatsList')).toContainText('5 L')
  await page.locator('#hubKinds [data-kind=gas]').click()
  await expect(page.locator('#hubStatsList')).toContainText('350 SL')
  await page.locator('#closeHub').click()
  expect(errors).toEqual([])
})

for (const width of [375, 1280]) {
  test(`失温的反应腔显示进度、热流与补热操作 · ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 800 })
    const errors = await openEmptyFactory(page)
    await page.evaluate(() => {
      const key = 'pocket_factory_v1'
      const data = JSON.parse(localStorage.getItem(key) ?? '{}')
      data.buildings = [
        { t: 'smelter', x: 25, y: 23, d: 0, sm: { ar: 'iron_h2_reduction', pr: 0.4, ct: 300, tt: 0 } },
      ]
      localStorage.setItem(key, JSON.stringify(data))
    })
    await page.reload()
    const point = (await locateTiles(page))(2.5, -0.5)
    await page.mouse.click(point.x, point.y)
    await expect(page.locator('#heatTitle')).toContainText('40% · 失温暂停')
    await expect(page.locator('#heatDetail')).toContainText('环境散热')
    await expect(page.locator('#advice')).toContainText('650°C')
    const fix = page.locator('#fixIssue')
    await expect(fix).toBeInViewport({ ratio: 1 })
    await expect(page.locator('#params')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('#heatReport')).toBeInViewport({ ratio: 1 })
    await fix.click()
    await expect(page.locator('#inspectorBar')).toBeHidden()
    expect(errors).toEqual([])
  })
}

for (const width of [375, 1280]) {
  test(`储罐同时显示冷凝放热、气液分层和凝固库存 · ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 800 })
    const errors = await openEmptyFactory(page)
    await page.evaluate(() => {
      const key = 'pocket_factory_v1'
      const data = JSON.parse(localStorage.getItem(key) ?? '{}')
      data.buildings = [
        {
          t: 'tank',
          x: 25,
          y: 23,
          d: 0,
          fl: { c: 15, fm: { water: 400, steam: 10000, o2: 4000 }, fz: { molten_iron: 2 }, tm: 1 },
        },
      ]
      localStorage.setItem(key, JSON.stringify(data))
    })
    await page.reload()
    const point = (await locateTiles(page))(2.5, -0.5)
    await page.mouse.click(point.x, point.y)
    await expect(page.locator('#heatTitle')).toContainText('水冷凝')
    await expect(page.locator('#heatDetail')).toContainText('相变放热')
    await expect(page.locator('#inspStatus')).toContainText('固态铁 2L')
    await page.locator('#params').click()
    await page.locator('#inspTabObserve').click()
    await expect(page.locator('#tankObserveCanvas')).toBeVisible()
    await expect(page.locator('#tankObserveFooter')).toContainText('凝固 2L')
    await expect(page.locator('#tankObserveFooter')).toContainText('SL')
    expect(errors).toEqual([])
  })
}

for (const width of [320, 1280]) {
  test.describe('设备一级操作 ' + width, () => {
    const touch = width === 320
    test.use({ viewport: { width, height: touch ? 568 : 800 }, hasTouch: touch, isMobile: touch })
    test('检查鼓风机时直接旋转、拆除并退款', async ({ page }, info) => {
      const errors = await openEmptyFactory(page)
      const hit = (selector: string) =>
        touch ? page.locator(selector).tap() : page.locator(selector).click()
      const point = (await locateTiles(page))(2.5, -0.5)
      const press = () =>
        touch ? page.touchscreen.tap(point.x, point.y) : page.mouse.click(point.x, point.y)
      await hit('#allTools')
      await hit('[data-tool=intake]')
      await press()
      await hit('[data-cat=pan]')
      await press()
      await expect(page.locator('#inspName')).toHaveText('鼓风机')
      await expect(page.locator('#inspControls')).toBeHidden()
      await expect(page.locator('#deviceRefund')).toHaveText('+$20')
      for (const id of ['params', 'deviceSite', 'rotateDevice', 'copyTool', 'removeDevice'])
        await expect(page.locator('#' + id)).toBeInViewport({ ratio: 1 })
      await page.screenshot({ path: info.outputPath('actions.png') })
      const before = await readFactory(page)
      await hit('#rotateDevice')
      expect((await readFactory(page)).buildings[0]!.d).toBe((before.buildings[0]!.d + 1) % 4)
      await expect(page.locator('#inspControls')).toBeHidden()
      await hit('#removeDevice')
      await expect(page.locator('#inspectorBar')).toBeHidden()
      expect(await readFactory(page)).toMatchObject({ coins: 250, buildings: [] })
      expect(errors).toEqual([])
    })
  })
}
