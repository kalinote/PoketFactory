import { test, expect } from '@playwright/test'
import { committed, menuAction, openEmptyFactory } from './game'
import { site } from './site'
import { metricSite } from '../../scripts/metric-sites'
import { build, at } from '../../scripts/z-labs'
import { panel } from '../../scripts/column'
import { serializeGame } from '@/persistence/json/serialize'
for (const [width, height] of [
  [320, 568],
  [375, 667],
  [568, 320],
  [1280, 800],
] as const) {
  const touch = width < 1000
  test.describe('控制与工艺指南 ' + width, () => {
    test.use({ viewport: { width, height }, isMobile: touch, hasTouch: touch })
    test('反查氢气、旋转、查看工程、接线并保存热桥保护', async ({ page }) => {
      test.setTimeout(90000)
      const g = metricSite()
      build(g, [panel(at(), 1, 'heat')])
      g.runtime.creativeMode = false
      await page.addInitScript(
        (raw) => localStorage.setItem('pocket_factory_v1', raw),
        JSON.stringify(serializeGame(g)),
      )
      const errors = await openEmptyFactory(page)
      const { hit, pan, edge } = site(page, touch)
      await menuAction(page, 'btnRecipes')
      await hit('#guideTabs [data-tab=wiki]')
      await page.locator('#wikiSearch').fill('H2')
      await hit('[data-wid=fl_h2]')
      const details = page.locator('#wikiDetail .route-entry').first()
      await expect(details).toContainText('分极集气')
      await expect(details).toContainText('东收H₂')
      await hit('#wikiDetail .route-guide > .route-entry [data-turn=cell]')
      await expect(details).toContainText('南收H₂')
      await expect(details).toContainText('西收O₂')
      await hit('#guideTabs [data-tab=goals]')
      await hit('.process-projects summary')
      await expect(page.locator('#processGoals [data-project]')).toHaveCount(5)
      await hit('#processGoals [data-to-structure=guard]')
      await expect(page.locator('#structureDetail h2')).toHaveText('组合控制与联锁')
      await expect(page.locator('#structureDetail [data-project=guard]')).toBeVisible()
      await hit('#guideTabs [data-tab=wiki]')
      await expect(details).toContainText('南收H₂')
      await expect(page.locator('#wikiSearch')).toHaveValue('H2')
      await hit('#closeRecipes')
      await pan()
      await edge(0, 0, 1)
      await hit('#zFlow button')
      const dock = page.locator('#signalDock')
      const btn = async (name: string) => {
        const b = dock.getByRole('button', { name, exact: true })
        if (touch) await b.tap()
        else await b.click()
      }
      await page.getByLabel('信号', { exact: true }).selectOption('airTemp')
      await btn('添加条件')
      await hit('#signalDock .logic-form > details:first-of-type > summary')
      await page.getByLabel('组合方式').selectOption('not')
      await btn('加入逻辑')
      await page.getByLabel('保护锁定条件').selectOption('1')
      await expect(dock).toContainText('保护始终有效')
      expect(await dock.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      await btn('应用控制')
      await expect(dock).toBeHidden()
      const data = await committed(page).evaluate(() =>
        JSON.parse(localStorage.getItem('pocket_factory_v1')!),
      )
      expect(data.nodes).toHaveLength(2)
      expect(data.space.panels.find((p: { fitting: string }) => p.fitting === 'heat').control).toMatchObject({
        logic: 2,
        trip: 1,
      })
      expect(errors).toEqual([])
    })
  })
}
