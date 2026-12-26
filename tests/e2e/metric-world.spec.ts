import { test, expect, type Page } from '@playwright/test'
import { metricSite } from '../../scripts/metric-sites'
import originals from '../fixtures/unit/89f409c.json' with { type: 'json' }
import { serializeGame } from '@/persistence/json/serialize'
import { SAVE_KEY } from '@/persistence/version'
import { menuAction, openEmptyFactory } from './game'
import { exportCode, loadCode, site } from './site'

// Keep DOM snapshots and explicit route images without continuously
// encoding a full high-DPI framebuffer for this animated scene.
test.use({ trace: { mode: 'retain-on-failure', screenshots: false, snapshots: true } })

async function state(page: Page) {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).space, SAVE_KEY)
}

async function noOverflow(page: Page, selector: string) {
  expect(await page.locator(selector).evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

test('A12 正式新图、原档冲突、生成副本、离线互导与恢复', async ({ page, browser }) => {
  test.setTimeout(150000)
  page.setDefaultTimeout(10000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await page.locator('#btnPause').click()
  expect(await state(page)).toMatchObject({ version: 4, scale: 'metric-1.5x1.5x1' })
  await menuAction(page, 'btnSave')
  await expect(page.locator('#scaleInfo')).toContainText('2,250 L')
  await page.locator('#closeSave').click()
  await loadCode(page, originals.river.code)
  const river = await state(page)
  await menuAction(page, 'btnSave')
  await page.locator('#checkScale').click()
  await expect(page.locator('#scaleResult')).toContainText('超容')
  await expect(page.locator('#applyScale')).toBeHidden()
  expect(await state(page)).toEqual(river)
  await page.locator('#closeSave').click()
  await loadCode(page, originals.dual.code)
  const old = await state(page)
  await page.setViewportSize({ width: 320, height: 568 })
  await menuAction(page, 'btnSave')
  await page.locator('#checkScale').click()
  await noOverflow(page, '#saveModal')
  await page.locator('#applyScale').click()
  await expect(page.locator('#saveModal')).toBeHidden()
  await expect(page.locator('#pauseBanner')).toHaveClass(/show/)
  const converted = await state(page)
  expect(converted).toMatchObject({ version: 4, scale: 'metric-1.5x1.5x1' })
  expect(converted.transfer).toBeDefined()
  expect(converted.liquids).toEqual(old.liquids)
  const offline = await browser.newPage()
  try {
    const other = await openEmptyFactory(offline, true)
    await loadCode(offline, await exportCode(page))
    expect(await state(offline)).toEqual(converted)
    await loadCode(page, await exportCode(offline))
    expect(await state(page)).toEqual(converted)
    expect(other).toEqual([])
  } finally {
    await offline.close()
  }
  await menuAction(page, 'btnSave')
  await page.locator('#worldBackups summary').click()
  await page.locator('#metricBackups').selectOption({ index: 1 })
  await expect(page.locator('#importBox')).toHaveValue(/^PF/)
  await page.locator('#btnImportSave').click()
  await expect(page.locator('#saveModal')).toBeHidden()
  expect(await state(page)).toEqual(old)
  expect(errors).toEqual([])
})

for (const [width, height] of [
  [320, 568],
  [375, 667],
  [568, 320],
  [844, 390],
  [1280, 800],
] as const) {
  const touch = width < 1000
  test.describe('A13 米制施工 ' + width + '×' + height, () => {
    test.use({
      viewport: { width, height },
      isMobile: touch,
      hasTouch: touch,
      deviceScaleFactor: touch ? 2 : 1,
    })
    test('挖掘、验方、剖面、布管与撤销', async ({ page }, info) => {
      test.setTimeout(90000)
      page.setDefaultTimeout(8000)
      const g = metricSite()
      await page.addInitScript(({ key, raw }) => localStorage.setItem(key, raw), {
        key: SAVE_KEY,
        raw: JSON.stringify(serializeGame(g)),
      })
      const errors = await openEmptyFactory(page)
      const { pan, hit, mark, params, field, drag, confirm, close, menu, level, layer, edge, select } = site(
        page,
        touch,
      )
      await pan(15, 20)
      await mark(-1, 0)
      await hit('#zConfirm')
      await drag(-1, 0, 2, 1)
      await params()
      await field('zLayers', 2)
      await expect(page.locator('#zDetail')).toContainText('27 m³')
      await expect(page.locator('#zParameter')).toHaveText('2 m')
      await noOverflow(page, '#zBar')
      await confirm()
      await close()
      await mark()
      await expect(page.locator('#zLocation')).toContainText('坑深 2 m')
      await menu('section')
      await expect(page.locator('#zSlice')).toBeVisible()
      await expect(page.locator('#zDetail')).toContainText('0 m')
      await hit('#zConfirm')
      await close()
      await level(-1)
      await mark()
      await menu('probe')
      await expect(page.locator('#zReading')).toContainText('2,250 L')
      await noOverflow(page, '#zBody')
      await close()
      await level(0)
      await hit('#allTools')
      await hit('[data-cat=fluid]')
      await hit('[data-tool=pipe]:visible')
      // A three-tile cut needs no post, so the first drag commits at once.
      await drag(-2, 0, 4, 0)
      await expect(page.locator('#routeReview')).toBeHidden()
      await hit('#undoRoute')
      await hit('#toolContext [data-cat=pan]')
      await layer('dig', 2, 0, 0, 0, { layers: 2 })
      await close()
      await hit('#allTools')
      await hit('[data-cat=fluid]')
      await hit('[data-tool=pipe]:visible')
      // Five horizontal steps, six occupied cells.
      await drag(-2, 0, 5, 0)
      await expect(page.locator('#routeSummary')).toContainText('7.50 m')
      await noOverflow(page, '#routeReview')
      await hit('#routeMode')
      await expect(page.locator('#routeSummary')).toContainText('m')
      await page.screenshot({ path: info.outputPath('metric-route.png') })
      await hit('#routeConfirm')
      await expect(page.locator('#routeReview')).toBeHidden()
      await hit('#undoRoute')
      await hit('#toolContext [data-cat=pan]')
      await layer('rim', -2, 0)
      await edge(-2, 0, 3)
      await hit('#zConfirm')
      await params()
      await select('zFitting', 'outlet')
      await expect(page.locator('#zBody')).toContainText('中心高 cm')
      await field('zHeight', 40)
      await field('zSpan', 20)
      await noOverflow(page, '#zBody')
      await confirm()
      const saved = await state(page)
      expect(saved.scale).toBe('metric-1.5x1.5x1')
      expect(saved.panels).toContainEqual(
        expect.objectContaining({ dir: 3, fitting: 'outlet', height: 0.4, span: 0.2 }),
      )
      expect(errors).toEqual([])
    })
  })
}
