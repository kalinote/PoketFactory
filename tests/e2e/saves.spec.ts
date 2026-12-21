import { menuAction } from './game'
import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const offlineURL = pathToFileURL(resolve('release', '口袋自动化工厂.html')).href

for (const kind of ['disabled', 'full', 'invalid'] as const) {
  test(`本地存储异常 ${kind} 仍可手动导出备份`, async ({ page, context }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript((mode) => {
      if (mode === 'invalid') localStorage.setItem('pocket_factory_v1', '{broken')
      else if (mode === 'disabled') {
        Object.defineProperty(window, 'localStorage', {
          get() {
            throw new DOMException('disabled', 'SecurityError')
          },
        })
      } else {
        Storage.prototype.setItem = () => {
          throw new DOMException('full', 'QuotaExceededError')
        }
      }
    }, kind)
    if (kind === 'disabled') await context.setOffline(true)
    await page.goto(kind === 'disabled' ? offlineURL : '/')
    const notice = page.locator('#storageNotice')
    await expect(notice).toContainText(kind === 'full' ? '进度未保存' : '已暂停自动保存')
    await menuAction(page, 'btnCreative')
    await expect(notice).toBeVisible()
    if (kind === 'invalid')
      expect(await page.evaluate(() => localStorage.getItem('pocket_factory_v1'))).toBe('{broken')
    await notice.click()
    await expect(page.locator('#exportBox')).toHaveValue(/^PF/)
    await page.locator('#importBox').fill('PFAAAAAA')
    await page.locator('#btnImportSave').click()
    await expect(page.locator('#importError')).toContainText('不支持此版本')
    await page.locator('#importBox').fill('PFAAAABA')
    await page.locator('#btnImportSave').click()
    await expect(page.locator('#importError')).toContainText('校验失败')
    await expect(page.locator('#btnCreative')).toHaveClass(/active/)
    if (kind === 'invalid')
      expect(await page.evaluate(() => localStorage.getItem('pocket_factory_v1'))).toBe('{broken')
    expect(errors).toEqual([])
  })
}

test('离线导入 24 个汉字的 v1 种子，再以 PF 存档跨来源迁移至网页', async ({ page, context }) => {
  const code = readFileSync('tests/fixtures/v1/seed-24.txt', 'utf8')
  await context.setOffline(true)
  await page.goto(offlineURL)
  await menuAction(page, 'btnSave')
  await page.locator('#importBox').fill(code)
  await page.locator('#btnImportSave').click()
  await expect(page.locator('#saveModal')).toBeHidden()
  await menuAction(page, 'btnSave')
  await expect(page.locator('#exportBox')).toHaveValue(/^PF/)
  const saved = await page.locator('#exportBox').inputValue()
  await context.setOffline(false)
  await page.goto('/')
  await menuAction(page, 'btnSave')
  await page.locator('#importBox').fill(saved)
  await page.locator('#btnImportSave').click()
  await expect(page.locator('#saveModal')).toBeHidden()
  await page.reload()
  await menuAction(page, 'btnSeed')
  await expect(page.locator('#currentSeedLabel')).toHaveText('铁'.repeat(24))
})
