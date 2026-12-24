import { expect, test } from '@playwright/test'
import { at, build, lab, place, injectWater } from '../../scripts/z-labs'
import { serializeGame } from '@/persistence/json/serialize'
import { shell } from '@/world/space/edit'
import { openEmptyFactory, readFactory } from './game'
import { site, savedSpace } from './site'

for (const [width, height] of [
  [1280, 800],
  [375, 667],
  [568, 320],
  [320, 568],
] as const) {
  const touch = width < 1000
  test.describe('统一拆除 ' + width, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('单面预览、撤回选区、按类型过滤及同层混拆', async ({ page }, info) => {
      test.setTimeout(65000)
      page.setDefaultTimeout(6000)
      const g = lab()
      g.economy.coins = 300
      g.runtime.creativeMode = false
      build(g, shell(at(), 2, 1, 1))
      place(g, 1, 0, 0, 'belt')
      injectWater(g, at(), 200, 99, 12)
      await page.addInitScript(
        (raw) => {
          if (!localStorage.getItem('pocket_factory_v1')) localStorage.setItem('pocket_factory_v1', raw)
        },
        JSON.stringify(serializeGame(g)),
      )
      const errors = await openEmptyFactory(page)
      const { hit, mark, drag, pan, level } = site(page, touch)
      await pan()
      const shot = async (name: string) => {
        if (process.env.ZUX_RECORD) await page.screenshot({ path: info.outputPath(name + '.png') })
      }
      await mark()
      await expect(page.locator('#zRemove')).toBeVisible()
      await shot('inspect')
      await hit('#zRemove')
      await expect(page.locator('#zConfirm')).toContainText('拆除')
      await hit('#zCancel')
      await hit('#zCancel')
      await hit('[data-cat="demolish"]')
      const ok = '#btnConfirmBatchDemolish'
      await mark(1, 0)
      await expect(page.locator('#batchTitle')).toContainText('顶盖')
      await hit('#btnCancelBatchDemolish')
      expect((await readFactory(page)).buildings).toHaveLength(1)
      await drag(1, 0, -1, 0)
      await expect(page.locator(ok)).toHaveText('批量拆除 (11)')
      await expect(page.locator('#batchRisk')).toContainText('可能泄液')
      expect((await savedSpace(page)).space?.panels).toHaveLength(10)
      await shot('mixed')
      const bar = page.locator('#batchDemolishBar')
      expect(
        await bar.evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight),
      ).toBe(true)
      await level(-1)
      await expect(bar).toBeHidden()
      await level(0)
      await drag(0, 0, 1, 0)
      for (const group of ['building', 'wall', 'floor'])
        await hit('#batchGroups label:has([value="' + group + '"])')
      await expect(page.locator(ok)).toHaveText('批量拆除 (2)')
      await expect(page.locator('#batchInfo')).toHaveText('退还 +$4')
      await shot('roof')
      await hit(ok)
      expect((await savedSpace(page)).space?.panels).toHaveLength(8)
      expect((await readFactory(page)).buildings).toHaveLength(1)
      await mark(0, -0.4)
      await expect(page.locator('#batchTitle')).toContainText('墙体')
      await expect(page.locator('#batchRisk')).toContainText('可能泄液')
      await hit(ok)
      await mark()
      await expect(page.locator('#batchTitle')).toContainText('底板')
      await hit(ok)
      await drag(0, 0, 1, 0)
      await expect(page.locator(ok)).toHaveText('批量拆除 (7)')
      await hit(ok)
      expect(await readFactory(page)).toMatchObject({ buildings: [], coins: 300 })
      expect((await savedSpace(page)).space?.panels).toHaveLength(0)
      await page.reload()
      await expect(page.locator('#gameCanvas')).toBeVisible()
      expect(await readFactory(page)).toMatchObject({ buildings: [], coins: 300 })
      expect(errors).toEqual([])
    })
  })
}
