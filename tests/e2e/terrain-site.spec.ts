import { test, expect, type Page } from '@playwright/test'
import originals from '../fixtures/terrain/01fc331.json' with { type: 'json' }
import { metricSite } from '../../scripts/metric-sites'
import { at, build, place } from '../../scripts/z-labs'
import { addLiquid } from '@/simulation/space/matter'
import { serializeGame } from '@/persistence/json/serialize'
import { SAVE_KEY } from '@/persistence/version'
import { parseKey } from '@/world/grid'
import { cellId } from '@/world/space/geometry'
import { openEmptyFactory, readFactory } from './game'
import { exportCode, loadCode, savedSpace, site } from './site'

test.use({ trace: { mode: 'retain-on-failure', screenshots: false, snapshots: true } })
async function start(page: Page, g = metricSite()) {
  await page.addInitScript(
    ({ key, data }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, data)
    },
    { key: SAVE_KEY, data: JSON.stringify(serializeGame(g)) },
  )
  return openEmptyFactory(page)
}

for (const [width, height] of [
  [375, 667],
  [1280, 800],
] as const) {
  const touch = width < 500
  test.describe('地貌建造 ' + width, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('T2 地面上下直接放置、检查与拆除，设备始终在真实楼层', async ({ page }, info) => {
      test.setTimeout(110000)
      page.setDefaultTimeout(8000)
      const errors = await start(page)
      const { pan, mark, layer, hit, close } = site(page, touch)
      await pan()
      for (const z of [1, -1]) {
        if (z === 1) await layer('fill', -1, -1, 2, 2)
        else await layer('dig', -1, -1, 2, 2, { layers: 2 })
        await close()
        await hit('#favorites [data-tool=solar]')
        await expect(page.locator('#btnQuickRotate')).toBeHidden()
        await mark()
        await hit('#toolContext [data-cat=pan]')
        expect((await readFactory(page)).buildings).toEqual([])
        const placed = (await savedSpace(page)).space!
        expect(placed.levels).toMatchObject([{ z, buildings: [{ t: 'solar', x: 14, y: 20 }] }])
        await expect(page.locator('#zLevel')).toHaveText('地貌')
        await page.screenshot({ path: info.outputPath((z === 1 ? 'raised' : 'pit') + '.png') })
        await mark()
        await expect(page.locator('#inspName')).toContainText('太阳能')
        await expect(page.locator('#zHome')).toHaveAttribute('data-level', String(z))
        await hit('#inspClose')
        await expect(page.locator('#zLevel')).toHaveText('地貌')
        await hit('#toolGrid [data-cat=demolish]')
        await mark()
        expect((await savedSpace(page)).space!.levels).toEqual([])
        await hit('#toolGrid [data-cat=demolish]')
      }
      expect(errors).toEqual([])
    })
    test('T4–T7 挖过六格浅液，整笔撤销后单点填充，把库存抬至地面', async ({ page }, info) => {
      test.setTimeout(75000)
      const g = metricSite()
      const wet = [-1, 0].flatMap((x) => [-1, 0, 1].map((y) => at(x, y, -1)))
      build(
        g,
        wet.map((cell) => ({ action: 'dig', cell })),
      )
      for (const id of wet) addLiquid(g.world.space, id, { water: 1200 }, 25)
      g.runtime.creativeMode = false
      g.economy.coins = 120
      const errors = await start(page, g)
      const { pan, mark, hit, drag, equip, confirm, pos } = site(page, touch)
      await pan()
      // The wet column keeps its blue surface above the freshly cut void,
      // both before confirmation and while still paused after the cut.
      const waterTone = (x: number, y: number) =>
        page.locator('#gameCanvas').evaluate(
          (node, p) => {
            const canvas = node as HTMLCanvasElement
            const bounds = canvas.getBoundingClientRect()
            const cx = ((p.x - bounds.left) * canvas.width) / bounds.width
            const cy = ((p.y - bounds.top) * canvas.height) / bounds.height
            const pixels = canvas.getContext('2d')!.getImageData(cx - 3, cy - 3, 6, 6).data
            let blue = 0
            for (let i = 0; i < pixels.length; i += 4) blue += pixels[i + 2]! - pixels[i]!
            return blue / 36
          },
          pos(x, y),
        )
      const before = await savedSpace(page)
      await equip('dig')
      // First include the two copper deposits. No other cell, wet or dry,
      // may be marked as a conflict or partially charged.
      await drag(3, 1, -4, -3)
      await expect(page.locator('#zStatus')).toContainText('2 处受阻 · (17, 18) Z-1')
      await expect(page.locator('#zConfirm')).toBeDisabled()
      await hit('#zCancel')
      expect(await savedSpace(page)).toEqual(before)
      await drag(2, 1, -4, -3)
      await expect(page.locator('#zConfirm')).toHaveText('挖掘 $20')
      await expect(page.locator('#zDetail')).toContainText('45 m³')
      await expect(page.locator('#zStatus')).toBeHidden()
      await expect.poll(() => waterTone(-1, 1)).toBeGreaterThan(25)
      await page.screenshot({ path: info.outputPath('mixed.png') })
      await confirm()
      await expect.poll(() => waterTone(-1, 1)).toBeGreaterThan(25)
      await expect.poll(() => waterTone(1, 1)).toBeLessThan(0)
      const after = await savedSpace(page)
      expect(after.coins).toBe(before.coins - 20)
      expect(after.space!.liquids).toEqual(before.space!.liquids)
      for (let x = -2; x <= 2; x++)
        for (let y = -2; y <= 1; y++) {
          const z = wet.includes(at(x, y, -1)) ? -2 : -1
          expect(after.space!.changed).toContain(at(x, y, z))
        }
      await hit('#zCancel')
      expect(await savedSpace(page)).toEqual(before)
      await hit('#zInventory')
      await hit('[data-site=fill]')
      await mark()
      const filled = await savedSpace(page)
      await expect.poll(() => waterTone(0, 0)).toBeGreaterThan(25)
      await page.screenshot({ path: info.outputPath('lifted.png') })
      expect(filled.coins).toBe(before.coins - 1)
      const previous = new Map(before.space!.liquids)
      const lifted = previous.get(at(0, 0, -1))
      expect(lifted?.[0]?.[0].water).toBeGreaterThan(1190)
      previous.delete(at(0, 0, -1))
      previous.set(at(), lifted!)
      expect(new Map(filled.space!.liquids)).toEqual(previous)
      await hit('#zCancel')
      expect(await savedSpace(page)).toEqual(before)
      expect(errors).toEqual([])
    })
  })
}

test('T12 现场切换、失焦、按键、中键、按住右键和手动时间控制不会误提交', async ({ page }) => {
  test.setTimeout(110000)
  page.setDefaultTimeout(7500)
  const g = metricSite()
  place(g, 0, 0, 0, 'solar')
  const errors = await start(page, g)
  const { pan, mark, hit, params, drag, equip, pos } = site(page)
  await pan()
  const a = pos(1, 0),
    b = pos(2, 1),
    c = pos()
  const before = await savedSpace(page)
  const active = page.locator('#zWorkshop')
  const confirm = page.locator('#zConfirm')
  const exit = async () => {
    await expect(active).toBeHidden()
    expect(await savedSpace(page)).toEqual(before)
  }
  await equip('dig')
  await hit('#zInventory')
  await expect(page.locator('#catalog [data-site=dig]')).toHaveAttribute('aria-pressed', 'true')
  await hit('#catalog [data-site=dig]')
  await exit()
  await page.keyboard.press('7')
  await page.locator('[data-cat=earth]').focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('[data-cat=build]')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await hit('[data-site=dig]')
  await params()
  await page.keyboard.press('Escape')
  await expect(page.locator('#zBody')).toBeHidden()
  await expect(active).toBeVisible()
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await exit()
  await equip('dig')
  await hit('#zInventory')
  await page.mouse.click(a.x, a.y, { button: 'right' })
  await expect(page.locator('#catalog')).toBeHidden()
  await expect(active).toBeVisible()
  await hit('#zHome')
  await page.mouse.click(a.x, a.y, { button: 'right' })
  await expect(page.locator('#zScale')).toBeHidden()
  await expect(active).toBeVisible()
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y)
  await page.mouse.down({ button: 'right' })
  await page.mouse.up({ button: 'right' })
  await page.mouse.up()
  await exit()
  await equip('fill')
  await drag(1, 0, 1, 1)
  await page.mouse.move(c.x, c.y)
  await page.mouse.down({ button: 'right' })
  await page.waitForTimeout(550)
  await page.mouse.up({ button: 'right' })
  await exit()
  expect((await readFactory(page)).buildings).toMatchObject([{ t: 'solar' }])
  await equip('dig')
  await page.mouse.move(a.x, a.y)
  await page.mouse.down({ button: 'middle' })
  // Move away from the west camera clamp and then back to the same tile.
  await page.mouse.move(c.x, c.y)
  await page.mouse.move(a.x, a.y)
  await page.mouse.up({ button: 'middle' })
  await expect(confirm).toBeHidden()
  await drag(1, 0, 1, 1)
  await expect(confirm).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(confirm).toBeHidden()
  await expect(active).toHaveAttribute('data-tool', 'dig')
  await drag(1, 0, 1, 1)
  await page.keyboard.press('PageDown')
  await expect(confirm).toBeHidden()
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  expect(await savedSpace(page)).toEqual(before)
  await drag(1, 0, 1, 1)
  await page.keyboard.press('8')
  await expect(page.locator('#categories .active')).toHaveText('建筑')
  await page.keyboard.press('Escape')
  await exit()
  await equip('dig')
  await drag(1, 0, 1, 1)
  await hit('#zDone')
  await exit()
  await equip('dig')
  await drag(1, 0, 1, 1)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  expect((await savedSpace(page)).space!.changed).toHaveLength(4)
  await hit('#zCancel')
  expect(await savedSpace(page)).toEqual(before)
  await drag(1, 0, 1, 1)
  await hit('#btnSpeed')
  await page.keyboard.press('Space')
  await expect(page.locator('#btnPause')).toHaveClass(/warn/)
  await hit('#zCancel')
  await expect(page.locator('#btnPause')).not.toHaveClass(/warn/)
  await expect(page.locator('#btnSpeed')).toHaveText('2x')
  await drag(1, 0, 1, 1)
  await hit('#btnPause')
  await hit('#zCancel')
  await expect(page.locator('#btnPause')).toHaveClass(/warn/)
  await mark(1, 0)
  await mark(1, 0)
  expect((await savedSpace(page)).space!.changed).toEqual(
    expect.arrayContaining([at(1, 0, -1), at(1, 0, -2)]),
  )
  expect(errors).toEqual([])
})

test('T3/T14 原址换土、新旧地形网页与断网文件各三轮互导', async ({ page, browser }, info) => {
  test.setTimeout(190000)
  const g = metricSite()
  const errors = await start(page, g)
  const { pan, mark, close, layer, hit, level } = site(page)
  await loadCode(page, originals.metric)
  const stones = Object.entries(g.world.obstacles)
    .filter(([, mat]) => mat === 'rock')
    .map(([key]) => parseKey(key))
    .filter(([x, y]) => x > 4 && x < 30 && y >= 17 && y <= 27)
  expect(stones.length).toBeGreaterThan(1)
  const [x, y] = stones[0]!
  // The saved +1 terrace at (14,20), the replaced stone and an untouched
  // boulder all fit in the same desktop frame.
  await pan(17, 22)
  await mark(x - 17, y - 22)
  await expect(page.locator('#zLocation')).toContainText('天然岩石')
  await close()
  await layer('dig', x - 17, y - 22)
  await layer('fill', x - 17, y - 22)
  await close()
  await mark(x - 17, y - 22)
  await expect(page.locator('#zLocation')).toHaveText('地面 +1 m')
  await page.screenshot({ path: info.outputPath('soil.png') })
  await close()
  await hit('#favorites [data-tool=solar]')
  await mark(x - 17, y - 22)
  await hit('#toolContext [data-cat=pan]')
  await level(-2)
  await layer('dig', x - 17, y - 22)
  await close()
  await page.keyboard.press('Home')
  await expect(page.locator('#zLevel')).toHaveText('地貌')
  expect((await savedSpace(page)).space!.changed).toContain(cellId(x, y, -2))
  expect((await savedSpace(page)).space!.changed).not.toContain(cellId(x, y, -1))
  await mark(x - 17, y - 22)
  await expect(page.locator('#inspName')).toContainText('太阳能')
  await hit('#inspClose')
  expect((await savedSpace(page)).space).toMatchObject({
    version: 5,
    replacedRocks: [cellId(x, y, 0)],
    levels: [{ z: 1 }],
  })
  const current = await exportCode(page)
  const file = await browser.newPage()
  try {
    const offline = await openEmptyFactory(file, true)
    for (const code of [originals.old, originals.metric, current]) {
      await loadCode(page, code)
      const initial = await savedSpace(page)
      for (let i = 0; i < 3; i++) {
        await loadCode(file, await exportCode(page))
        expect(await savedSpace(file)).toEqual(initial)
        await loadCode(page, await exportCode(file))
        expect(await savedSpace(page)).toEqual(initial)
      }
    }
    expect(offline).toEqual([])
  } finally {
    await file.close()
  }
  expect(errors).toEqual([])
})

test('T2/T11 平台上底板、砌墙、点选改装和单拆使用同一个高度', async ({ page }, info) => {
  test.setTimeout(65000)
  page.setDefaultTimeout(7500)
  const errors = await start(page)
  const { pan, layer, mark, close, hit } = site(page)
  await pan()
  await layer('fill', -1, -1, 2, 2)
  await layer('floor')
  await layer('wall')
  await close()
  const id = at(0, 0, 1)
  expect((await savedSpace(page)).space!.panels).toMatchObject([
    { cell: id, dir: 5 },
    { cell: id, dir: 0 },
  ])
  await mark(0, -0.41)
  await expect(page.locator('#zLocation')).toContainText('墙')
  await expect(page.locator('#zDetail')).toContainText('Z+1')
  await page.screenshot({ path: info.outputPath('terrace-wall.png') })
  await close()
  await hit('#toolGrid [data-cat=demolish]')
  await mark(0, -0.41)
  await hit('#btnConfirmBatchDemolish')
  expect((await savedSpace(page)).space!.panels).toMatchObject([{ cell: id, dir: 5 }])
  expect(errors).toEqual([])
})
