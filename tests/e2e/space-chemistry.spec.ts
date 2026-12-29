import { expect, test } from '@playwright/test'
import { serializeGame } from '@/persistence/json/serialize'
import { metricSite } from '../../scripts/metric-sites'
import { build, at } from '../../scripts/z-labs'
import { shell } from '@/world/space/edit'
import { openEmptyFactory } from './game'
import { site, savedSpace } from './site'
for (const [width, height] of [
  [320, 568],
  [375, 667],
  [568, 320],
  [1280, 800],
] as const) {
  const touch = width < 1000
  test.describe('空间反应 ' + width, () => {
    test.use({ viewport: { width, height }, isMobile: touch, hasTouch: touch })
    test('开穿板料口、选择反应、定位缺料与计量', async ({ page }) => {
      test.setTimeout(90000)
      const g = metricSite()
      build(g, shell(at(), 1, 1, 1))
      g.runtime.creativeMode = false
      g.runtime.paused = true
      await page.addInitScript(
        (raw) => localStorage.setItem('pocket_factory_v1', raw),
        JSON.stringify(serializeGame(g)),
      )
      const errors = await openEmptyFactory(page)
      const { pan, hit, edge, fit, select, probe } = site(page, touch)
      await pan()
      await fit(0, 0, 1, 'charge')
      expect((await savedSpace(page)).space?.panels.some((p) => p.fitting === 'charge')).toBe(true)
      await edge(0, 0, 1)
      await probe()
      await hit('#zChem summary')
      await select('zRoute', 'water_gas_reaction')
      await expect(page.locator('#zReact')).toContainText('料床缺')
      await hit('[data-act="chemMeter"]')
      await expect(page.locator('#zReact')).toContainText('转化率')
      expect(await page.locator('#zBody').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      await hit('[data-act="locateChem"]')
      await expect(page.locator('#zLocation')).toContainText('穿板料口')
      expect(errors).toEqual([])
    })
  })
}
