import { expect, test } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { menuAction, openEmptyFactory, readFactory } from './game'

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
  test('ZUX-1 · 七篇建议只读，备份需明确导入 · ' + (offline ? '手机离线' : '桌面网页'), async ({ page }) => {
    test.setTimeout(65000)
    if (offline) await page.setViewportSize({ width: 375, height: 667 })
    const errors = await openEmptyFactory(page, offline)
    const state = () => page.evaluate(() => JSON.stringify(localStorage))
    for (const creative of [false, true]) {
      if (creative) await menuAction(page, 'btnCreative')
      const before = await state()
      if (creative) await page.locator('#structureHelp').click()
      else {
        await menuAction(page, 'btnRecipes')
        await page.locator('#readStructures').click()
      }
      const book = page.locator('#structureBook')
      const choices = book.locator('[data-article]')
      await expect(choices).toHaveCount(7)
      for (let i = 0; i < 7; i++) {
        await choices.nth(i).click()
        await expect(book.locator('ol')).toBeVisible()
        await expect(book.locator('[role=img]')).toBeVisible()
        await book.locator('.structure-tip').scrollIntoViewIfNeeded()
        expect(await book.locator('button').count()).toBe(2)
        await page.locator('#structureBack').click()
      }
      await page.locator('#closeStructureBook').click()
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
  })
}
