import { expect, test } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { serializeGame } from '@/persistence/json/serialize'
import { original } from '../../scripts/watershed-sites'
import { exportCode, loadCode } from './site'
import { committed, menuAction, openEmptyFactory, readFactory } from './game'

test('ZUX-1 · 正式入口没有世界样例，网页与离线包均不分发演示数据', () => {
  const web = readdirSync('dist/assets')
    .filter((x) => x.endsWith('.js'))
    .map((x) => readFileSync('dist/assets/' + x, 'utf8'))
    .join('')
  const examples = readdirSync('docs/examples')
    .filter((x) => x.endsWith('.txt'))
    .map((x) => readFileSync('docs/examples/' + x, 'utf8').trim())
  expect(examples.length).toBeGreaterThan(0)
  for (const content of [
    web + readFileSync('dist/index.html', 'utf8'),
    readFileSync('release/口袋自动化工厂.html', 'utf8'),
  ]) {
    expect(/实验台|载入前自动备份|zLabs|z-level-ux\/prototype|data-sample|切换实验/.test(content)).toBe(false)
    for (const code of examples) expect(content.includes(code.slice(0, 180))).toBe(false)
  }
})

for (const offline of [false, true]) {
  test(
    'ZUX-1 · 十七篇建议只读，备份需明确导入 · ' + (offline ? '手机离线' : '桌面网页'),
    async ({ page }) => {
      test.setTimeout(65000)
      if (offline) {
        await page.setViewportSize({ width: 375, height: 667 })
        await page.context().setOffline(true)
      }
      const errors = await openEmptyFactory(page, offline)
      const state = () => committed(page).evaluate(() => JSON.stringify(localStorage))
      for (const creative of [false, true]) {
        if (creative) await menuAction(page, 'btnCreative')
        const before = await state()
        if (creative) await page.locator('#structureHelp').click()
        else {
          await menuAction(page, 'btnRecipes')
          await page.locator('#readStructures').click()
        }
        const book = page.locator('#panelStructures')
        const choices = book.locator('[data-article]')
        await expect(choices).toHaveCount(17)
        await expect(choices.nth(7)).toContainText('跨坑与贴底')
        await expect(choices.nth(12)).toContainText('小水电')
        await expect(choices.last()).toContainText('组合控制与联锁')
        await expect(page.locator('#recipesModal')).toBeVisible()
        await expect(page.locator('#guideTabs .guide-tab')).toHaveCount(5)
        for (let i = 0; i < 17; i++) {
          await choices.nth(i).click()
          await expect(book.locator('ol')).toBeVisible()
          await expect(book.locator('#structureDetail [role=img] svg')).toBeVisible()
          if (i >= 13) {
            const plan = book.locator('.process-section')
            await expect(plan.locator('figcaption')).toContainText(
              ['滤网', '碳料床', '冷凝液', '热桥'][i - 13]!,
            )
            await expect(plan.locator('svg')).toContainText(['多孔板', '导流板', '接收罐', '锁定'][i - 13]!)
            expect(await plan.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
          }
          await book.locator('.structure-tip').scrollIntoViewIfNeeded()
          await expect(
            book.locator(
              '#structureDetail button:not(.book-back):not([data-guide-site]):not([data-slice]):not([data-project]):not([data-study])',
            ),
          ).toHaveCount(0)
          if (!i || i === 4 || i >= 8) await expect(book.locator('.track-project')).toContainText('追踪目标')
          if (offline) await book.locator('.book-back').click()
        }
        await page.locator('#closeRecipes').click()
        expect(await state()).toBe(before)
        await expect(page.locator('#pauseBanner')).toHaveClass(/show/)
      }
      await page.evaluate(() =>
        localStorage.setItem(
          'pocket_factory_z_lab_backup',
          JSON.stringify({ mapSeed: 'F-2026', buildings: [], coins: 777 }),
        ),
      )
      await menuAction(page, 'btnSave')
      await page.locator('#worldBackups summary').click()
      await page.locator('#readLabBackup').click()
      await expect(page.locator('#importBox')).toHaveValue(/^PF/)
      expect((await readFactory(page)).coins).not.toBe(777)
      await page.locator('#btnImportSave').click()
      await expect.poll(async () => (await readFactory(page)).coins).toBe(777)
      expect(errors).toEqual([])
    },
  )
}
test('运行中读指南与相同步数的对照厂产量、时间和边界账一致', async ({ page }) => {
  test.setTimeout(80000)
  const t = new Date('2026-01-01T01:00:00Z')
  // Playwright advances the page clock but the real worker runs on wall time.
  // Let each group of frames settle before granting the next 160 ms. An
  // intermediate edit receipt does not complete a combined simulation packet.
  await page.addInitScript(() => {
    const Native = window.Worker
    window.Worker = class extends Native {
      constructor(url: URL | string, options?: WorkerOptions) {
        super(url, options)
        const pending = new Set<string>()
        const key = (m: { world: number; seq: number }) => m.world + '/' + m.seq
        const update = () => {
          document.documentElement.dataset.simPending = String(pending.size)
        }
        const send = this.postMessage.bind(this)
        this.postMessage = (request, transfer: Transferable[] | StructuredSerializeOptions = []) => {
          pending.add(key(request))
          update()
          if (Array.isArray(transfer)) send(request, transfer)
          else send(request, transfer)
        }
        this.addEventListener('message', ({ data }) => {
          if (data.kind === 'accepted') {
            pending.delete(key(data))
            update()
          }
        })
      }
    }
  })
  const settled = () => expect(page.locator('html')).toHaveAttribute('data-sim-pending', '0')
  await page.clock.install({ time: t })
  await page.clock.pauseAt(new Date(t.getTime() + 1000))
  await page.addInitScript(
    (raw) => localStorage.setItem('pocket_factory_v1', raw),
    JSON.stringify(serializeGame(original(true))),
  )
  const errors = await openEmptyFactory(page)
  const initial = await exportCode(page)
  async function run(read: boolean) {
    await loadCode(page, initial)
    await page.clock.runFor(32)
    await settled()
    await page.locator('#btnPause').click()
    const before = await committed(page).evaluate(() => JSON.stringify(localStorage))
    if (read) await page.locator('#structureHelp').click()
    for (let i = 0; i < 17; i++) {
      if (read) await page.locator('#panelStructures [data-article]').nth(i).click()
      await page.clock.runFor(160)
      await settled()
      if (read && (await page.locator('#structureDetail .book-back').isVisible()))
        await page.locator('#structureDetail .book-back').click()
    }
    if (read) await page.locator('#closeRecipes').click()
    expect(await committed(page).evaluate(() => JSON.stringify(localStorage))).toBe(before)
    await page.locator('#btnPause').click()
    return committed(page).evaluate(() => JSON.parse(localStorage.getItem('pocket_factory_v1')!))
  }
  const control = await run(false)
  expect(control.space.elapsed).toBeGreaterThan(1)
  expect(control.space.ledger.pipeOut).toBeGreaterThan(0)
  expect(await run(true)).toEqual(control)
  expect(errors).toEqual([])
})
