import { test, expect } from '@playwright/test'
import { emptySite, site, savedSpace } from './site'

for (const [width, height] of [
  [320, 568],
  [568, 320],
  [1280, 800],
] as const) {
  const touch = width < 1000
  test.describe('现场工具 ' + width, () => {
    test.use({ viewport: { width, height }, isMobile: touch, hasTouch: touch })
    test('切换工具不施工，选中部件后可改装或拆除', async ({ page }) => {
      test.setTimeout(90000)
      const errors = await emptySite(page)
      const { pan, mark, hit, confirm } = site(page, touch)
      await pan()
      await mark()
      const body = page.locator('#zBody')
      const checkFit = async () => {
        const fits = await body.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth &&
            el.scrollHeight <= el.clientHeight &&
            [...el.querySelectorAll('button')].every(
              (b) =>
                !b.offsetWidth ||
                (b.offsetWidth >= 44 && b.offsetHeight >= 44 && b.scrollWidth <= b.clientWidth + 1),
            ),
        )
        expect(fits).toBe(true)
      }
      await hit('#zTarget')
      await expect(page.locator('.z-tools:visible button')).toHaveCount(3)
      await checkFit()
      const before = await savedSpace(page)
      if (touch) {
        const c = await page.context().newCDPSession(page)
        const r = (await page.locator('#kit-earth').boundingBox())!
        const y = r.y + r.height / 2
        await c.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: r.x + r.width * 0.8, y }],
        })
        await c.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: r.x + r.width * 0.2, y }],
        })
        await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await c.detach()
      } else {
        await page.keyboard.press('ArrowRight')
        await expect(page.locator('[data-kit="build"]')).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(page.locator('#zTarget')).toBeFocused()
        await page.keyboard.press('Enter')
        await page.keyboard.press('ArrowRight')
      }
      await expect(page.locator('.z-tools:visible button')).toHaveCount(5)
      await checkFit()
      await hit('[data-act="floor"]')
      await expect(body).toBeHidden()
      expect(await savedSpace(page)).toEqual(before)
      await confirm()
      await hit('#zTarget')
      await expect(page.locator('[data-kit="part"]')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.locator('[data-act="panel"]')).toBeVisible()
      await expect(page.locator('[data-act="reveal"]')).toBeVisible()
      await expect(page.locator('[data-act="pour"]')).toBeVisible()
      await checkFit()
      await hit('[data-act="remove"]')
      await hit('#zCancel')
      expect((await savedSpace(page)).space!.panels).toHaveLength(1)
      expect(errors).toEqual([])
    })
  })
}
