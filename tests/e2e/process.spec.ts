import { expect, test } from '@playwright/test'
import { serializeGame } from '@/persistence/json/serialize'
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
  test.describe('工艺面 ' + width, () => {
    test.use({ viewport: { width, height }, isMobile: touch, hasTouch: touch })
    test('普通模式从墙面依次安装导流板、滤网和多孔板，编辑粒径并恢复存档', async ({ page }) => {
      test.setTimeout(90000)
      const g = metricSite()
      g.runtime.creativeMode = false
      g.economy.coins = 250
      await page.addInitScript(
        (raw) => {
          if (!localStorage.getItem('pocket_factory_v1')) localStorage.setItem('pocket_factory_v1', raw)
        },
        JSON.stringify(serializeGame(g)),
      )
      const errors = await openEmptyFactory(page)
      const { pan, layer, fit, edge, field, hit, confirm } = site(page, touch)
      await pan()
      await layer('dig', 1, 0)
      await layer('rim')
      await fit(0, 0, 1, 'baffle')
      const state = async () => (await savedSpace(page)).space?.panels
      expect((await state())?.some((p) => p.fitting === 'baffle')).toBe(true)
      await fit(0, 0, 1, 'sieve')
      await edge(0, 0, 1)
      await expect(page.locator('#zLocation')).toContainText('滤网')
      await expect(page.locator('#zFlow')).toBeVisible()
      await hit('#zConfirm')
      await field('zPore', 75)
      await field('zPorosity', 40)
      await expect(page.locator('#zMedia')).toContainText('净开口')
      for (const selector of ['#zBody', '#zBar']) {
        const good = await page.locator(selector).evaluate((el) => {
          const b = el.getBoundingClientRect()
          return (
            b.top >= -1 &&
            b.bottom <= innerHeight + 1 &&
            b.left >= -1 &&
            b.right <= innerWidth + 1 &&
            el.scrollWidth <= el.clientWidth + 1
          )
        })
        expect(good, selector).toBe(true)
      }
      if (process.env.PROC_SHOTS)
        await page.screenshot({ path: process.env.PROC_SHOTS + '/' + width + '.png' })
      await confirm()
      expect((await state())?.find((p) => p.fitting === 'sieve')).toMatchObject({ pore: 75, porosity: 0.4 })
      await fit(0, 0, 1, 'diffuser')
      expect((await state())?.find((p) => p.fitting === 'diffuser')).toMatchObject({
        pore: 1500,
        porosity: 0.3,
      })
      await page.reload()
      await expect(page.locator('#favorites button').first()).toBeVisible()
      expect((await state())?.filter((p) => p.fitting === 'diffuser')).toHaveLength(1)
      expect(errors).toEqual([])
    })
  })
}
