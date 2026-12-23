import { expect, test, type Locator } from '@playwright/test'
import { openEmptyFactory, locateTiles, menuAction, readFactory } from './game'

for (const mobile of [true, false])
  test.describe(mobile ? '触屏改造' : '桌面改造', () => {
    test.use({
      viewport: mobile ? { width: 375, height: 667 } : { width: 1280, height: 800 },
      hasTouch: mobile,
      isMobile: mobile,
    })
    test('目录只提供基础部件。膜材、集气罩、膨胀级和齿轮配方可修改并保存', async ({ page }) => {
      test.setTimeout(90000)
      page.setDefaultTimeout(10000)
      const errors = await openEmptyFactory(page, false, 800)
      const press = (locator: Locator) => (mobile ? locator.tap() : locator.click())
      const click = (selector: string) => press(page.locator(selector))
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      // The inspector pans the camera on small screens to keep the selected tile visible.
      async function at(x: number) {
        const point = (await locateTiles(page))(x - 22.5, -2.5)
        if (mobile) await page.touchscreen.tap(point.x, point.y)
        else await page.mouse.click(point.x, point.y)
      }
      for (const [group, type, x] of [
        ['craft', 'membrane', 20],
        ['power', 'cell', 21],
        ['power', 'turbine', 22],
        ['craft', 'assembler', 23],
        ['fluid', 'regulator', 24],
        ['prod', 'intake', 25],
      ] as const) {
        await click('#allTools')
        await click('[data-cat="' + group + '"]')
        await expect(
          page.locator('[data-tool="placeholder"],[data-tool="gas_sep"],[data-tool="electrolyzer"]'),
        ).toHaveCount(0)
        await click('[data-tool="' + type + '"]')
        await at(x)
        if (type === 'assembler') await click('#inspClose')
      }
      await click('[data-cat="pan"]')
      expect((await readFactory(page)).buildings).toHaveLength(6)
      const inspect = async (x: number) => {
        await at(x)
        await click('#params')
      }
      const close = async () => {
        const controls = page.locator('#inspControls')
        expect(await controls.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
        await click('#inspClose')
      }
      await inspect(20)
      await press(button('分子筛膜'))
      const area = page.getByRole('spinbutton', { name: '有效膜面积' })
      await area.fill('1.75')
      await area.press('Enter')
      await close()
      await inspect(21)
      await expect(button('跟随电网')).toHaveAttribute('aria-pressed', 'true')
      await press(button('外加电解'))
      await press(button('分极集气'))
      await expect(button('共室集气')).toBeVisible()
      await expect(page.getByRole('spinbutton', { name: '电解电压' })).toHaveValue('1.8')
      await close()
      await inspect(22)
      await press(button('膨胀级'))
      await close()
      await inspect(23)
      await press(button('机加工齿轮'))
      await close()
      await inspect(24)
      await expect(button('做功膨胀')).toHaveCount(0)
      await expect(page.locator('#inspRate')).toContainText('不发电')
      await close()
      await inspect(25)
      await expect(button('优先供氧')).toHaveCount(0)
      await expect(button('混合进气')).toHaveAttribute('aria-pressed', 'true')
      await close()
      await page.reload()
      await inspect(20)
      await expect(area).toHaveValue('1.75')
      await expect(button('分子筛膜')).toHaveAttribute('aria-pressed', 'true')
      await click('#inspTabObserve')
      await expect(page.locator('#tankObserveFooter')).toContainText('膜面积 ×1.75')
      await expect(page.locator('#tankObserveCanvas')).toBeInViewport({ ratio: 0.99 })
      await expect(page.locator('#tankObserveFooter')).toBeInViewport({ ratio: 0.99 })
      await close()
      await inspect(21)
      await expect(button('外加电解')).toHaveAttribute('aria-pressed', 'true')
      await expect(button('共室集气')).toBeVisible()
      await close()
      await inspect(22)
      await expect(button('膨胀级')).toHaveAttribute('aria-pressed', 'true')
      await close()
      await inspect(23)
      await expect(button('机加工齿轮')).toHaveAttribute('aria-pressed', 'true')
      expect(errors).toEqual([])
    })

    test('设置顶口氧气的整股放行纯度，重开后保留', async ({ page }) => {
      const errors = await openEmptyFactory(page)
      await page.evaluate(() => {
        const key = 'pocket_factory_v1'
        const data = JSON.parse(localStorage.getItem(key) ?? '{}')
        data.buildings = [
          { t: 'tank', x: 25, y: 23, d: 1, fl: { c: 25, fm: { o2: 21, n2: 79 }, tm: 2, pf: { 1: ['o2'] } } },
        ]
        data.modules = [{ id: 23 * 48 + 25 }]
        localStorage.setItem(key, JSON.stringify(data))
      })
      const press = (el: Locator) => (mobile ? el.tap() : el.click())
      const purity = page.getByRole('spinbutton', { name: '最低纯度' })
      const inspect = async () => {
        await page.reload()
        const point = (await locateTiles(page))(2.5, -0.5)
        if (mobile) await page.touchscreen.tap(point.x, point.y)
        else await page.mouse.click(point.x, point.y)
        for (const selector of ['#params', '#inspTabPorts', '#portsCrossGrid .dir-1'])
          await press(page.locator(selector))
        await expect(page.locator('#portConfigDrawer .purity-hint')).toContainText('原比例')
      }
      await inspect()
      await expect(purity).toHaveValue('100')
      await purity.fill('90')
      await purity.press('Enter')
      await inspect()
      await expect(purity).toHaveValue('90')
      expect(errors).toEqual([])
    })
  })
test('在旧厂预览连接、改造和恢复备份，原设备保留原三种进气选择', async ({ page }) => {
  test.setTimeout(45000)
  await page.setViewportSize({ width: 375, height: 667 })
  const errors = await openEmptyFactory(page)
  await page.evaluate(() => {
    const key = 'pocket_factory_v1'
    const data = JSON.parse(localStorage.getItem(key) ?? '{}')
    data.buildings = [
      { t: 'intake', x: 25, y: 23, d: 1 },
      { t: 'pipe', x: 26, y: 23, d: 1 },
    ]
    localStorage.setItem(key, JSON.stringify(data))
  })
  async function inspect() {
    await page.reload()
    const at = (await locateTiles(page))(2.5, -0.5)
    await page.mouse.click(at.x, at.y)
    await page.locator('#params').click()
  }
  await inspect()
  await page.locator('.retrofit summary').click()
  await expect(page.locator('.retrofit')).toContainText('东接低压管道')
  await page.locator('.retrofit button').click()
  await inspect()
  await expect(page.locator('.retrofit')).toHaveCount(0)
  await expect(page.getByText('优先供氧', { exact: true })).toHaveCount(0)
  await page.locator('#inspClose').click()
  await menuAction(page, 'btnSave')
  await page.locator('#btnRetrofitBackup').click()
  await expect(page.locator('#importBox')).toHaveValue(/^PF/)
  await page.locator('#btnImportSave').click()
  await expect(page.locator('#saveModal')).toBeHidden()
  await inspect()
  await expect(page.locator('.retrofit')).toBeVisible()
  await expect(page.getByRole('button', { name: '优先供氧' })).toHaveAttribute('aria-pressed', 'true')
  expect(errors).toEqual([])
})

test('旧档占位可以查看，清除同格物质标记后原设备与独立占位仍在', async ({ page }) => {
  test.setTimeout(45000)
  const errors = await openEmptyFactory(page)
  await page.evaluate(() => {
    const key = 'pocket_factory_v1'
    const data = JSON.parse(localStorage.getItem(key) ?? '{}')
    data.buildings = [
      { t: 'removed_machine', x: 25, y: 23, d: 1 },
      { t: 'tank', x: 26, y: 23, fl: { fm: { gone_liquid: 5, water: 7 } } },
    ]
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  const inspect = async (dx: number) => {
    const point = (await locateTiles(page))(dx, -0.5)
    await page.mouse.click(point.x, point.y)
    await page.locator('#params').click()
  }
  await inspect(2.5)
  await expect(page.locator('#inspName')).toHaveText('占位方块')
  await expect(page.locator('#inspControls')).toContainText('removed_machine')
  await page.locator('#inspClose').click()
  await inspect(3.5)
  await expect(page.locator('#inspControls')).toContainText('gone_liquid')
  await page.getByRole('button', { name: '清除占位标记' }).click()
  await expect(page.locator('#inspControls')).not.toContainText('gone_liquid')
  await page.reload()
  const restored = await readFactory(page)
  expect(restored.buildings).toMatchObject([
    { t: 'placeholder', missing: ['removed_machine'] },
    { t: 'tank', fl: { fm: { water: 7 } } },
  ])
  expect(restored.buildings[1]).not.toHaveProperty('missing')
  expect(errors).toEqual([])
})
