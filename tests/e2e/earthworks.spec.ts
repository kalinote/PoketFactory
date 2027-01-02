import { test, expect, type Page } from '@playwright/test'
import { site } from './site'
import { committed, menuAction, openEmptyFactory, readFactory } from './game'

type Point = { x: number; y: number }
async function drag(page: Page, a: Point, b: Point, touch: boolean) {
  if (touch) {
    const input = await page.context().newCDPSession(page)
    await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] })
    await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [b] })
    await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await input.detach()
  } else {
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 4 })
    await page.mouse.up()
  }
}
// Measure the real outline in CSS pixels, including the renderer's
// camera and DPR transforms. Toolbar bounds alone can miss occlusion.
async function plotBounds(page: Page) {
  return page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('#gameCanvas')!
    const bounds = canvas.getBoundingClientRect()
    const original = CanvasRenderingContext2D.prototype.strokeRect
    const plots: { x: number; y: number; width: number; height: number }[] = []
    CanvasRenderingContext2D.prototype.strokeRect = function (x, y, w, h) {
      if (this.canvas === canvas && w > 0 && Math.abs(3 * w - 4 * h) < 0.001) {
        const matrix = this.getTransform()
        const p = matrix.transformPoint({ x, y })
        const sx = bounds.width / canvas.width,
          sy = bounds.height / canvas.height
        if (Math.abs(matrix.a * w * sx - 4 * 38) < 0.5)
          plots.push({
            x: bounds.x + p.x * sx,
            y: bounds.y + p.y * sy,
            width: w * matrix.a * sx,
            height: h * matrix.d * sy,
          })
      }
      original.call(this, x, y, w, h)
    }
    try {
      await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
      if (!plots.length) throw Error('未看到 4 × 3 选区轮廓')
      return plots.at(-1)!
    } finally {
      CanvasRenderingContext2D.prototype.strokeRect = original
    }
  })
}
const saved = (page: Page) =>
  committed(page).evaluate(() => {
    const d = JSON.parse(localStorage.getItem('pocket_factory_v1')!)
    return { coins: d.coins, changed: d.space?.changed ?? [], panels: d.space?.panels ?? [] }
  })
for (const [width, height] of [
  [320, 568],
  [375, 667],
  [568, 320],
  [667, 375],
  [844, 390],
  [1280, 800],
] as const) {
  const touch = width < 1000
  test.describe('地形交互 ' + width + ' × ' + height, () => {
    test.use({ viewport: { width, height }, isMobile: touch, hasTouch: touch })
    test('地貌选区、双指中断、切层丢弃、指南、剖面与撤销', async ({ page }, info) => {
      const capture = async (name: string) => {
        if (!process.env.ZUX_RECORD) return
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        )
        await page.screenshot({ path: info.outputPath(name + '.png') })
      }
      test.setTimeout(70000)
      page.setDefaultTimeout(6500)
      const errors = await openEmptyFactory(page, false, 144)
      const hit = async (sel: string) => (touch ? page.locator(sel).tap() : page.locator(sel).click())
      const a = { x: width / 2 + (width < 400 ? -57 : 95), y: height / 2 + (width < 400 ? 95 : -19) }
      const b = { x: a.x + 114, y: a.y + 76 }
      const target = page.locator('#zLocation')
      const primary = page.locator('#zConfirm')
      if (touch) await page.touchscreen.tap(a.x, a.y)
      else await page.mouse.click(a.x, a.y)
      await expect(primary).toHaveText('看剖面')
      await capture('selection')
      const { equip } = site(page, touch)
      await equip('dig')
      await drag(page, a, b, touch)
      await expect(target).toHaveText('4 × 3 格')
      await expect(primary).toHaveText('挖掘 $12')
      const initialPlot = await plotBounds(page)
      await hit('#zParameter')
      await page.locator('#zLayers').fill('2')
      const sheet = (await page.locator('#zBody').boundingBox())!
      const plot = await plotBounds(page)
      expect(plot.x >= sheet.x + sheet.width + 4 || plot.y + plot.height + 4 <= sheet.y).toBe(true)
      await capture('depth')
      await hit('#zParameter')
      await expect(primary).toHaveText('挖掘 $24')
      expect(await plotBounds(page)).toEqual(initialPlot)
      await capture('layout')
      const bar = await page.locator('#zBar').boundingBox()
      expect(bar!.height).toBeLessThanOrEqual(height * 0.18 + 1)
      for (const button of await page.locator('#zBar button:visible,#zHome').all()) {
        const rect = (await button.boundingBox())!
        expect(rect.height).toBeGreaterThanOrEqual(44)
        expect(rect.width).toBeGreaterThanOrEqual(44)
        expect(rect.x + rect.width).toBeLessThanOrEqual(width)
      }
      const before = await saved(page)
      if (width === 375) {
        const client = await page.context().newCDPSession(page)
        const p = { x: 130, y: 230 },
          q = { x: 220, y: 230 }
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] })
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p, q] })
        await client.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [p, { x: 245, y: 255 }],
        })
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await client.detach()
        await expect(primary).toBeHidden()
        await expect(target).toHaveText('挖掘')
        expect(await saved(page)).toEqual(before)
        await page.setViewportSize({ width: 667, height: 375 })
        await expect(target).toHaveText('挖掘')
        await page.setViewportSize({ width, height })
        await menuAction(page, 'btnRecenter')
        await drag(page, a, b, touch)
        await expect(primary).toHaveText('挖掘 $24')
      }
      if (!touch) {
        await page.mouse.move(b.x + 15, b.y + 15)
        await drag(page, { x: b.x + 15, y: b.y + 15 }, { x: b.x - 38, y: b.y }, false)
        await expect(primary).toHaveText('挖掘 $18')
        await drag(page, a, b, false)
      }
      await hit('#structureHelp')
      await capture('contents')
      await hit('[data-article="0"]')
      await capture('guide')
      await hit('#closeRecipes')
      await expect(primary).toHaveText('挖掘 $24')
      await hit('#zHome')
      await capture('levels')
      await hit('#zScale [data-level="-1"]')
      await expect(primary).toBeHidden()
      await expect(target).toHaveText('挖掘')
      await page.keyboard.press('Enter')
      expect(await saved(page)).toEqual(before)
      await hit('#zHome')
      await hit('#zScale [data-level=surface]')
      await expect(primary).toBeHidden()
      await drag(page, a, b, touch)
      await expect(primary).toHaveText('挖掘 $24')
      expect(await saved(page)).toEqual(before)
      await hit('#zConfirm')
      expect((await readFactory(page)).coins).toBe(120)
      expect((await saved(page)).changed.length - before.changed.length).toBe(24)
      await expect(target).toHaveText('挖掘')
      await expect(page.locator('#zParameter')).toHaveText('2 层')
      await capture('finished')
      await expect(page.locator('#zCancel')).toHaveText('撤销')
      await hit('#zCancel')
      expect(await saved(page)).toEqual(before)
      await hit('#zDone')
      if (touch) await page.touchscreen.tap(a.x, a.y)
      else await page.mouse.click(a.x, a.y)
      await hit('#zTarget')
      await hit('[data-act="section"]')
      await expect(page.locator('#zSlice')).toBeVisible()
      await hit('#zSlice')
      expect(await page.locator('#zHome').getAttribute('data-level')).not.toBe('0')
      await hit('#zConfirm')
      await expect(page.locator('#zLevel')).toHaveText('地貌')
      await hit('#zCancel')
      expect(await saved(page)).toEqual(before)
      expect(errors).toEqual([])
    })
  })
}

test('施工时自动暂停，输入框回车不提交，取消恢复速度，整平禁止掘穿支撑', async ({ page }) => {
  await openEmptyFactory(page, false, 144)
  await page.locator('#btnSpeed').click()
  await page.locator('#btnPause').click()
  const p = page.viewportSize()!
  const a = { x: p.width / 2 + 95, y: p.height / 2 + 19 }
  const before = await saved(page)
  const { equip } = site(page)
  await equip('dig')
  await drag(page, a, { x: a.x + 38, y: a.y }, false)
  await expect(page.locator('#btnPause')).toHaveClass(/warn/)
  await page.locator('#zParameter').click()
  await page.locator('#zLayers').fill('2')
  await page.keyboard.press('Enter')
  expect(await saved(page)).toEqual(before)
  await page.locator('#zCancel').click()
  await expect(page.locator('#btnPause')).not.toHaveClass(/warn/)
  await expect(page.locator('#btnSpeed')).toHaveText('2x')
  await page.locator('#zParameter').click()
  await page.locator('[data-act="heightMode"]').click()
  await page.locator('#zParameter').click()
  await drag(page, a, { x: a.x - 38, y: a.y }, false)
  await expect(page.locator('#zConfirm')).toBeDisabled()
  await expect(page.locator('#zStatus')).toContainText('交易中心')
  await page.mouse.click(a.x, a.y, { button: 'right' })
  expect(await saved(page)).toEqual(before)
  await expect(page.locator('#zWorkshop')).toBeHidden()
  await equip('dig')
  await page.mouse.click(a.x, a.y)
  await page.keyboard.press('Enter')
  expect((await saved(page)).coins).toBe(143)
  await page.locator('#btnPause').click()
  await expect(page.locator('#zCancel')).toBeHidden()
  await expect(page.locator('#zLocation')).toHaveText('挖掘')
})
