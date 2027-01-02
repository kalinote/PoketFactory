import { test, expect, type Page } from '@playwright/test'
import { metricSite } from '../../scripts/metric-sites'
import { serializeGame } from '@/persistence/json/serialize'
import { SAVE_KEY } from '@/persistence/version'
import { cellId } from '@/world/space/geometry'
import { committed, openEmptyFactory } from './game'
import { emptySite, site, savedSpace } from './site'

async function checkFit(page: Page, selector: string) {
  const overflow = await page.locator(selector).evaluateAll((els) =>
    els.flatMap((el) => {
      const r = el.getBoundingClientRect()
      if (!r.width) return []
      const button = el.tagName === 'BUTTON'
      return r.right > window.innerWidth + 1 ||
        r.left < -1 ||
        r.bottom > window.innerHeight + 1 ||
        r.top < 0 ||
        (button && (r.width < 43.9 || r.height < 43.9)) ||
        el.scrollWidth > el.clientWidth + 1
        ? [el.id || el.textContent]
        : []
    }),
  )
  expect(overflow).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}
const bar = '#zBar,#zBar button,#zLocation,#zDetail'
const menu = '#subMenu,#subMenu button'
for (const [width, height] of [
  [320, 568],
  [375, 667],
  [568, 320],
  [844, 390],
  [1280, 800],
] as const) {
  const touch = width < 1000
  test.describe('TERR 工具 ' + width + '×' + height, () => {
    test.use({ viewport: { width, height }, isMobile: touch, hasTouch: touch })
    test('T11/T13 九类目录、连续施工、现场只检查与改装', async ({ page }, info) => {
      test.setTimeout(100000)
      page.setDefaultTimeout(7500)
      const g = metricSite()
      await page.addInitScript(({ key, raw }) => localStorage.setItem(key, raw), {
        key: SAVE_KEY,
        raw: JSON.stringify(serializeGame(g)),
      })
      const errors = await openEmptyFactory(page)
      const { pan, mark, hit, close, drag, equip, confirm } = site(page, touch)
      const shot = async (name: string) => {
        await page.screenshot({ path: info.outputPath(name + '.png') })
      }
      await pan()
      const before = await savedSpace(page)
      await hit('#allTools')
      await expect(page.locator('#categories button')).toHaveText([
        '采集',
        '加工',
        '固体',
        '流体',
        '仓储',
        '热力',
        '电力',
        '地形改造',
        '建筑',
      ])
      await expect(page.locator('#categories .active')).toHaveText('采集')
      await expect(page.locator('#favorites button')).toHaveCount(4)
      if (width < 400) {
        const tabs = page.locator('#categories')
        const r = (await tabs.boundingBox())!
        const client = await page.context().newCDPSession(page)
        const point = (x: number) => [{ x: r.x + r.width * x, y: r.y + r.height / 2 }]
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(0.85) })
        for (const x of [0.72, 0.55, 0.36, 0.2])
          await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(x) })
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await client.detach()
        await expect.poll(() => tabs.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
        await expect(page.locator('#categories .active')).toHaveText('采集')
      }
      await hit('[data-cat=build]')
      await expect(page.locator('[data-site] span')).toHaveText(['底板', '砌墙', '围墙', '顶盖', '支架'])
      await checkFit(page, menu)
      await shot('building')
      await hit('[data-cat=earth]')
      await expect(page.locator('[data-site] span')).toHaveText(['挖掘', '填充'])
      await checkFit(page, menu)
      await shot('terrain')
      await hit('[data-site=fill]')
      expect(await savedSpace(page)).toEqual(before)
      await checkFit(page, bar)
      await drag(-1, -1, 2, 2)
      await expect(page.locator('#zDetail')).toContainText('20.25 m³')
      await checkFit(page, bar)
      await shot('preview')
      await confirm()
      await checkFit(page, bar)
      await expect(page.locator('#zLocation')).toHaveText('填充')
      await mark()
      expect((await savedSpace(page)).space!.changed).toContain(cellId(14, 20, 1))
      await hit('#zCancel')
      await shot('platform')
      await hit('#zInventory')
      await expect(page.locator('#categories .active')).toHaveText('地形改造')
      await hit('[data-site=dig]')
      await mark()
      await mark()
      const changed = (await savedSpace(page)).space!.changed
      expect(changed).toContain(cellId(14, 20, -1))
      expect(changed).not.toContain(cellId(14, 20, 0))
      await expect(page.locator('#zLocation')).toHaveText('挖掘')
      await close()
      await mark()
      await expect(page.locator('#zLocation')).toHaveText('地面 -1 m')
      await hit('#zTarget')
      await expect(
        page.locator('#zBody [data-act=dig], #zBody [data-act=floor], #zBody [data-kit]'),
      ).toHaveCount(0)
      await expect(page.locator('#zBody [data-act=probe]')).toBeVisible()
      await checkFit(page, '#zBody,#zBody button')
      await close()
      await equip('floor')
      await mark(2, 0)
      await close()
      await mark(2, 0)
      await hit('#zTarget')
      for (const control of ['panel', 'remove', 'reveal', 'pour'])
        await expect(page.locator('[data-act=' + control + ']')).toBeVisible()
      await checkFit(page, '#zBody,#zBody button')
      await hit('[data-act=remove]')
      await hit('#zCancel')
      expect((await savedSpace(page)).space!.panels).toHaveLength(1)
      expect(errors).toEqual([])
    })
  })
}

test('T11 所有建筑工具各连建两笔，Q 复制材质与朝向，E/R 旋转，快捷键切换', async ({ page }) => {
  test.setTimeout(95000)
  const errors = await emptySite(page)
  const { pan, mark, hit, params, select, confirm, close, equip, pos } = site(page)
  await pan()
  await page.keyboard.press('7')
  await expect(page.locator('#categories .active')).toHaveText('地形改造')
  await hit('[data-site=dig]')
  await mark()
  await mark(1, 0)
  await page.keyboard.press('8')
  await expect(page.locator('#categories .active')).toHaveText('建筑')
  await hit('[data-site=post]')
  await mark()
  await mark(1, 0)
  await expect(page.locator('#zLocation')).toHaveText('支架')
  expect(
    await committed(page).evaluate(() => JSON.parse(localStorage.getItem('pocket_factory_v1')!).space.posts),
  ).toHaveLength(2)
  for (const [tool, count] of [
    ['floor', 2],
    ['rim', 10],
    ['roof', 12],
  ] as const) {
    await equip(tool)
    for (const x of [0, 2]) {
      await mark(x, -1)
      if (tool === 'rim') await confirm()
      await expect(page.locator('#zLocation')).toHaveText({ floor: '底板', rim: '围墙', roof: '顶盖' }[tool])
    }
    expect((await savedSpace(page)).space!.panels).toHaveLength(count)
  }
  await equip('wall')
  await page.keyboard.press('r')
  await expect(page.locator('#zLocation')).toContainText('东')
  await page.keyboard.press('e')
  await expect(page.locator('#zLocation')).toContainText('南')
  await params()
  await select('zMaterial', 'copper')
  await hit('#zParameter')
  await mark(0, 1)
  await mark(1, 1)
  await expect(page.locator('#zParameter')).toHaveText('铜板')
  await close()
  const p = pos(0, 1.4)
  await page.mouse.move(p.x, p.y)
  await page.keyboard.press('q')
  await expect(page.locator('#zLocation')).toHaveText('砌墙 · 南')
  await expect(page.locator('#zParameter')).toHaveText('铜板')
  await mark(2, 1)
  const panels = (await savedSpace(page)).space!.panels
  expect(panels.filter((p) => p.dir === 2 && p.material === 'copper')).toHaveLength(3)
  await page.keyboard.press('v')
  await expect(page.locator('#zWorkshop')).toBeHidden()
  expect(errors).toEqual([])
})
