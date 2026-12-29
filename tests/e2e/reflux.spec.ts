import { expect, test } from '@playwright/test'
import { serializeGame } from '@/persistence/json/serialize'
import { column, C } from '../../scripts/column'
import { metricSite } from '../../scripts/metric-sites'
import { openEmptyFactory } from './game'
import { site, savedSpace } from './site'

for (const [width, height] of [
  [320, 568],
  [375, 667],
  [568, 320],
  [1280, 800],
] as const) {
  const touch = width < 1000
  test.describe('回流 ' + width, () => {
    test.use({ viewport: { width, height }, isMobile: touch, hasTouch: touch })
    test('集液面调节、边界计量与剖面', async ({ page }) => {
      test.setTimeout(70000)
      const g = column(0, 0, 'ch3oh', 'water', 3000, metricSite())
      g.runtime.creativeMode = false
      g.runtime.paused = true
      await page.addInitScript(
        (raw) => {
          if (!localStorage.getItem('pocket_factory_v1')) localStorage.setItem('pocket_factory_v1', raw)
        },
        JSON.stringify(serializeGame(g)),
      )
      const errors = await openEmptyFactory(page)
      const { pan, level, hit, edge, field, confirm, probe, menu } = site(page, touch)
      await pan()
      await level(2)
      await edge(1, 0, 3)
      await expect(page.locator('#zLocation')).toContainText('降液口')
      await hit('#zConfirm')
      await field('zOpening', 1.5)
      await confirm()
      expect((await savedSpace(page)).space?.panels.find((p) => p.cell === C && p.dir === 3)?.opening).toBe(
        0.015,
      )
      await edge(1, 0, 1)
      await probe()
      await hit('#zProcess summary')
      await hit('[data-act="meter"]')
      await expect(page.locator('#zYield')).toContainText('未采出')
      expect(await page.locator('#zBody').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      await hit('#zTarget')
      await menu('section')
      await expect(page.locator('#zStage')).toContainText('bar')
      expect(errors).toEqual([])
    })
  })
}
