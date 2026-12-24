import { expect, test } from '@playwright/test'
import { cellId } from '@/world/space/geometry'
import { emptySite, site, savedSpace } from './site'

for (const [width, height] of [
  [375, 667],
  [1280, 800],
] as const) {
  const touch = width === 375
  test.describe('折线围墙 ' + width, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('画出缺角轮廓，调墙高，按实际边计价，不补板，整批可撤销', async ({ page }, info) => {
      test.setTimeout(90000)
      const errors = await emptySite(page, false)
      const { pan, pos, mark, menu, params, field, confirm, hit } = site(page, touch)
      await pan()
      await mark(0, -0.4)
      await menu('wall')
      // An L with three cells on the first row, one on the second. Move
      // back one edge, skip an event in a straight run and turn within a cell.
      const points = [
        [0, -0.4],
        [1, -0.4],
        [0, -0.4],
        [2, -0.4],
        [2.4, 0],
        [2, 0.4],
        [1, 0.4],
        [0.4, 1],
        [0, 1.4],
        [-0.4, 1],
        [-0.4, 0],
      ] as const
      const path = points.map(([x, y]) => pos(x, y))
      if (touch) {
        const client = await page.context().newCDPSession(page)
        for (const [i, p] of path.entries())
          await client.send('Input.dispatchTouchEvent', {
            type: i ? 'touchMove' : 'touchStart',
            touchPoints: [p],
          })
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await client.detach()
      } else {
        const start = path[0]!
        await page.mouse.move(start.x, start.y)
        await page.mouse.down()
        for (const p of path.slice(1)) await page.mouse.move(p.x, p.y)
        await page.mouse.up()
      }
      await expect(page.locator('#zDetail')).toContainText('10 块')
      await expect(page.locator('#zConfirm')).toContainText('$20')
      if (process.env.ZUX_RECORD) await page.screenshot({ path: info.outputPath('perimeter.png') })
      await params()
      await field('zLayers', 2)
      await expect(page.locator('#zConfirm')).toContainText('$40')
      expect((await savedSpace(page)).coins).toBe(250)
      await confirm()
      const result = await savedSpace(page)
      expect(result.coins).toBe(210)
      const panels = result.space!.panels
      expect(panels).toHaveLength(20)
      for (const z of [0, 1]) {
        for (const [x, y, dir] of [
          [0, 0, 0],
          [1, 0, 0],
          [2, 0, 0],
          [2, 0, 1],
          [2, 0, 2],
          [1, 0, 2],
          [0, 1, 1],
          [0, 1, 2],
          [0, 1, 3],
          [0, 0, 3],
        ] as const) {
          expect(panels).toContainEqual(
            expect.objectContaining({ cell: cellId(14 + x, 20 + y, z), dir, fitting: 'wall' }),
          )
        }
      }
      await hit('#zCancel')
      const restored = await savedSpace(page)
      expect(restored.coins).toBe(250)
      expect(restored.space?.panels ?? []).toHaveLength(0)
      expect(errors).toEqual([])
    })
  })
}
