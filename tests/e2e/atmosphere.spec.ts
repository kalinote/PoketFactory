import { createGame } from '@/core/state'
import { serializeGame } from '@/persistence/json/serialize'
import { setupStarterFactory } from '@/world/starter'
import { ventilatedRoom } from '../support/ventilated-room'
import { test, expect, type Page } from '@playwright/test'
import { openEmptyFactory, locateTiles, menuAction } from './game'

async function workshop(page: Page) {
  // This route opens a seed, reloads a two-storey room, then reloads the
  // player's settings. Allow for slow disk and software canvas rendering.
  test.setTimeout(150000)
  await menuAction(page, 'btnSeed')
  await page.locator('#seedInput').fill('F-2026')
  await page.locator('#airPreset').selectOption('valley')
  await expect(page.locator('#airPresetNote')).toContainText('西风')
  await expect(page.locator('#airPreset option[value=workshop]')).toHaveCount(0)
  await page.locator('#btnApplySeed').click()
  await expect(page.locator('#seedModal')).toBeHidden()
  // Build the two-layer fixture before filling any lake. Replacing
  // only the air map in a live one-layer save would halve cell capacity
  // under its full rivers and must be rejected by the load validator.
  const g = createGame({ random: () => 0.5 })
  setupStarterFactory(g, 'F-2026', ventilatedRoom(), true)
  await page.evaluate(
    (raw) => localStorage.setItem('pocket_factory_v1', raw),
    JSON.stringify(serializeGame(g)),
  )
  await page.reload()
  await expect(page.locator('#storageNotice')).toBeHidden()
}

test('空气监测 · 桌面悬停与固定、图层切换、地图平移缩放和旧档', async ({ page }) => {
  const errors = await openEmptyFactory(page)
  const tile = await locateTiles(page)
  await page.keyboard.press('a')
  await expect(page.locator('#airView')).toBeVisible()
  await expect(page.locator('#airHeight')).toBeHidden()
  await expect(page.locator('#airValue')).toHaveText('21.0%')
  const p = tile(2.5, -0.5)
  await page.mouse.move(p.x, p.y)
  const place = page.locator('#airPlace')
  await expect(place).toContainText('26, 24')
  await page.mouse.click(p.x, p.y)
  await page.mouse.move(p.x + 80, p.y + 40)
  await expect(page.locator('#airPin')).toHaveAttribute('aria-pressed', 'true')
  await expect(place).toContainText('26, 24')
  await page.locator('#airGas').selectOption('ar')
  await expect(page.locator('#airValue')).toHaveText('0.000%')
  for (const [key, unit] of [
    ['temp', '°C'],
    ['pressure', 'bar'],
    ['flow', 'SL/s'],
    ['gas', '%'],
  ] as const) {
    await page.locator('[data-air="' + key + '"]').click()
    await expect(page.locator('#airUnit')).toContainText(unit)
  }
  await page.locator('#airPin').click()
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x - 120, p.y, { steps: 6 })
  await page.mouse.up()
  await page.mouse.move(p.x, p.y)
  await expect(place).not.toContainText('26, 24')
  await expect(page.locator('#airPin')).toHaveAttribute('aria-pressed', 'false')
  await expect(place).toContainText('29, 24')
  const origin = tile(0, 0)
  await page.mouse.move(origin.x, origin.y)
  await page.mouse.wheel(0, -500)
  await expect(page.locator('#btnRecenter')).toHaveText('112%')
  await page.mouse.move(origin.x - 380, p.y)
  await expect(place).toContainText('18, 24')
  await page.keyboard.press('Escape')
  await expect(page.locator('#airView')).toBeHidden()
  await expect(page.locator('.dock')).toBeVisible()
  expect(errors).toEqual([])
})

test.describe('空气监测 · 手机', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 667 } })
  test('触摸选格、微量气体、切换高度、开关顶窗和读档', async ({ page }) => {
    const errors = await openEmptyFactory(page, true)
    await workshop(page)
    await page.locator('#btnPause').tap()
    const tile = (await locateTiles(page))(0.5, -0.5)
    await menuAction(page, 'btnAirView')
    await page.touchscreen.tap(tile.x, tile.y)
    await expect(page.locator('#airPin')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#airStock')).toHaveText('2250.0')
    await page.locator('#airGas').selectOption('ar')
    await expect(page.locator('#airValue')).toContainText('1.0%')
    await page.locator('#airHeight').tap()
    await expect(page.locator('#airHeight')).toContainText('上层')
    await page.locator('#airHatch').tap()
    await expect(page.locator('#airHint')).toContainText('顶窗 0%')
    await page.locator('#airMore').tap()
    await expect(page.locator('#airRows')).toContainText('氩气')
    await expect(page.locator('#airRows')).toContainText('0.0101')
    for (const [width, height] of [
      [320, 568],
      [844, 390],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height })
      for (const id of ['airTools', 'airProbe', 'airActions']) {
        const bounds = await page.locator('#' + id).evaluate((el) => ({
          right: el.getBoundingClientRect().right,
          overflow: el.scrollWidth - el.clientWidth,
        }))
        expect(bounds.right).toBeLessThanOrEqual(width)
        expect(bounds.overflow).toBeLessThanOrEqual(1)
      }
    }
    await page.locator('#airClose').tap()
    await page.reload()
    await expect(page.locator('#storageNotice')).toBeHidden()
    await page.locator('#btnPause').tap()
    const center = (await locateTiles(page))(0.5, -0.5)
    await menuAction(page, 'btnAirView')
    await page.touchscreen.tap(center.x, center.y)
    await expect(page.locator('#airHatch')).toHaveText('开顶窗')
    await page.locator('#airHatch').tap()
    await expect(page.locator('#airHint')).toContainText('顶窗 100%')
    expect(errors).toEqual([])
  })
})

test('空气监测 · 设备风口设置、追踪真实排气和返回检查卡', async ({ page }) => {
  const errors = await openEmptyFactory(page)
  await workshop(page)
  await page.evaluate(() => {
    const key = 'pocket_factory_v1'
    const data = JSON.parse(localStorage.getItem(key)!)
    data.buildings = [
      { t: 'vent', x: 25, y: 23, d: 1 },
      { t: 'tank', x: 26, y: 23, d: 1, fl: { c: 60, fm: { co2: 4000 } } },
      { t: 'furnace', x: 25, y: 24, d: 1 },
    ]
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  await expect(page.locator('#storageNotice')).toBeHidden()
  await page.locator('#btnPause').click()
  const point = (await locateTiles(page))(2.5, -0.5)
  await page.mouse.click(point.x, point.y)
  await page.locator('#params').click()
  await page.getByRole('button', { name: '风口 · 近地层' }).click()
  await page.getByRole('button', { name: '查看空气图层' }).click()
  await expect(page.locator('#airHeight')).toContainText('上层')
  // Events expire after six simulation seconds. Capture a real exhaust
  // stroke and pause while navigating, even on slow software renderers.
  await page.locator('#airMore').click()
  await page.locator('#btnPause').click()
  await expect(page.locator('#airSource')).toContainText('最近一次排气', { timeout: 16000 })
  await page.locator('#btnPause').click()
  await page.locator('#airMore').click()
  await page.locator('#zHome').click()
  await page.locator('#zScale [data-level="-1"]').click()
  await expect(page.locator('#airPlace')).toContainText('Z-1')
  await page.locator('#airFind').click()
  await expect(page.locator('#zLevel')).toHaveText('Z0')
  await expect(page.locator('#airPlace')).toContainText('排气')
  await page.locator('#airMore').click()
  await expect(page.locator('#airSource')).toContainText('最近一次排气')
  await page.locator('#airInspect').click()
  await expect(page.locator('#inspectorBar')).toBeVisible()
  await expect(page.locator('#airView')).toBeHidden()
  const f = (await locateTiles(page))(2.5, 0.5)
  await page.mouse.click(f.x, f.y)
  if (!(await page.getByText('火箱 · 自然通风').isVisible())) await page.locator('#params').click()
  await page.getByText('火箱 · 自然通风').click()
  await expect(page.getByText('火箱 · 管道供风')).toBeVisible()
  await page.reload()
  await expect(page.locator('#storageNotice')).toBeHidden()
  const tile = await locateTiles(page)
  await page.mouse.click(tile(2.5, 0.5).x, tile(2.5, 0.5).y)
  await page.locator('#params').click()
  await expect(page.getByText('火箱 · 管道供风')).toBeVisible()
  expect(errors).toEqual([])
})

for (const width of [375, 1280]) {
  test(`空气监测 · 在检查卡旋转鼓风机后重新检查流向 · ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 800 })
    const errors = await openEmptyFactory(page)
    await page.evaluate(() => {
      const key = 'pocket_factory_v1'
      const data = JSON.parse(localStorage.getItem(key)!)
      data.buildings = [
        { t: 'intake', x: 25, y: 23, d: 0, ik: { bm: 'env', rpm: 1200 } },
        { t: 'terminal', x: 25, y: 25, d: 1 },
        { t: 'solar', x: 26, y: 25, d: 1 },
        { t: 'solar', x: 27, y: 25, d: 1 },
      ]
      localStorage.setItem(key, JSON.stringify(data))
    })
    await page.reload()
    const point = (await locateTiles(page))(2.5, -0.5)
    await menuAction(page, 'btnAirView')
    await page.mouse.click(point.x, point.y)
    await page.locator('[data-air="flow"]').click()
    await expect(page.locator('#airPlace')).toContainText('鼓风机 · 26, 24')
    await expect(page.locator('#airHint')).toContainText('向北')
    await page.locator('#airInspect').click()
    await expect(page.locator('#inspCoord')).toHaveText('(26, 24)')
    await page.locator('#params').click()
    await page.locator('#inspControls').getByText('旋转 ↻', { exact: true }).click()
    await page.getByRole('button', { name: '查看空气图层' }).click()
    await page.locator('[data-air="flow"]').click()
    await expect(page.locator('#airHint')).toContainText('向东')
    expect(errors).toEqual([])
  })
}

test('空气监测 · 西风光迹随帧移动，暂停、减少动态效果和手动开关均生效', async ({ page }) => {
  test.setTimeout(110000)
  const errors = await openEmptyFactory(page)
  await menuAction(page, 'btnSeed')
  await page.locator('#airPreset').selectOption('valley')
  await page.locator('#btnApplySeed').click()
  await menuAction(page, 'btnAirView')
  const motion = page.locator('#airMotion')
  await expect(motion).toBeHidden()
  await page.locator('[data-air="flow"]').click()
  await expect(motion).toHaveAttribute('aria-pressed', 'true')
  // Observe the actual canvas paths for consecutive frames, without changing the game clock.
  const traceFrames = () =>
    page.evaluate(async () => {
      const lineTo = Path2D.prototype.lineTo
      const heads: number[] = []
      let first = true
      Path2D.prototype.lineTo = function (x, y) {
        if (first) heads.push(x)
        first = false
        return lineTo.call(this, x, y)
      }
      try {
        for (let i = 0; i < 5; i++) {
          first = true
          await new Promise(requestAnimationFrame)
        }
      } finally {
        Path2D.prototype.lineTo = lineTo
      }
      return heads
    })
  await page.locator('#btnPause').click()
  await expect(page.locator('#airHint')).toContainText('向东')
  const heads = await traceFrames()
  expect(heads.some((x, i) => i > 0 && x > heads[i - 1]!)).toBe(true)
  await page.locator('#btnPause').click()
  expect(await traceFrames()).toEqual([])
  await page.locator('#btnPause').click()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(motion).toHaveAttribute('aria-pressed', 'false')
  expect(await traceFrames()).toEqual([])
  await motion.click()
  expect((await traceFrames()).length).toBeGreaterThan(0)
  await motion.click()
  expect(await traceFrames()).toEqual([])
  await page.locator('[data-air="gas"]').click()
  await expect(motion).toBeHidden()
  expect(errors).toEqual([])
})
