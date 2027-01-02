import { committed, menuAction } from './game'
import { test, expect } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { readdirSync } from 'node:fs'

const filename = '口袋自动化工厂.html'
for (const offline of [false, true]) {
  test(
    (offline ? '离线 HTML' : '标准网页') + ' 启动、暂停、导入导出和刷新恢复',
    async ({ page, context }) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text())
      })
      if (offline) {
        expect(readdirSync('release')).toEqual([filename])
        await context.setOffline(true)
        page.on('request', (req) => {
          if (/^https?:/.test(req.url())) errors.push(req.url())
        })
      }
      await page.goto(offline ? pathToFileURL(resolve('release', filename)).href : '/')
      await expect(page).toHaveTitle('口袋自动化工厂')
      const click = (id: string) => page.locator('#' + id).click()
      const saved = () =>
        committed(page).evaluate(() => JSON.parse(localStorage.getItem('pocket_factory_v1')!))
      await expect
        .poll(() =>
          page.locator('canvas#gameCanvas').evaluate((c: HTMLCanvasElement) => {
            const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
            return new Set(new Uint32Array(data.buffer)).size
          }),
        )
        .toBeGreaterThan(30)
      const initial = await saved()
      expect(initial.buildings.length).toBeGreaterThan(0)
      expect(initial.mapVersion).toBe(2)
      const sites = (rows: { relic?: string }[]) => new Set(rows.map((b) => b.relic).filter(Boolean))
      expect(sites(initial.buildings)).toEqual(new Set(['depot', 'waterworks', 'foundry']))
      await click('btnSpeed')
      await expect(page.locator('#btnSpeed')).toHaveText('2x')
      await click('btnPause')
      await expect(page.locator('#pauseBanner')).toHaveClass(/show/)
      await menuAction(page, 'btnCreative')
      expect((await saved()).creativeMode).toBe(true)
      await menuAction(page, 'btnSave')
      await expect(page.locator('#exportBox')).toHaveValue(/^PF/)
      const code = await page.locator('#exportBox').inputValue()
      await click('closeSave')
      await menuAction(page, 'btnCreative')
      expect((await saved()).creativeMode).toBe(false)
      await menuAction(page, 'btnSave')
      await page.locator('#importBox').fill(code)
      await click('btnImportSave')
      await expect(page.locator('#saveModal')).toBeHidden()
      expect((await saved()).creativeMode).toBe(true)
      await page.reload()
      const restored = await saved()
      expect(restored.mapVersion).toBe(2)
      expect(sites(restored.buildings)).toEqual(sites(initial.buildings))
      await menuAction(page, 'btnSeed')
      await expect(page.locator('#currentSeedLabel')).toHaveText(initial.mapSeed)
      await expect(page.locator('#btnCreative')).toHaveClass(/active/)
      expect(errors).toEqual([])
    },
  )
}
