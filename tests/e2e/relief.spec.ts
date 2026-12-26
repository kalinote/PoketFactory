import { expect, test } from '@playwright/test'
import { sandbox } from '../../scripts/empty-site'
import { build, injectWater } from '../../scripts/z-labs'
import { dig } from '../../scripts/watershed-sites'
import type { Edit } from '@/world/space/edit'
import { cellId } from '@/world/space/geometry'
import { serializeGame } from '@/persistence/json/serialize'
import { openEmptyFactory } from './game'
import { site } from './site'

// Side-by-side perception control. Geometry alone must work after all
// selection, depth and crosshair overlays have been dismissed.
for (const [width, height] of [
  [375, 667],
  [1280, 800],
] as const) {
  const touch = width === 375
  test.describe('无标注地形 ' + width, () => {
    test.use({ viewport: { width, height }, isMobile: touch, hasTouch: touch })
    test('单格井、浅坑、深坑、连续台阶、窄沟、积液和剖面复位', async ({ page }, info) => {
      test.setTimeout(75000)
      const g = sandbox()
      const edits: Edit[] = []
      const excavate = (x: number, y: number, depth: number) => {
        for (let z = 1; z <= depth; z++) edits.push(dig(17 + x, 22 + y, -z))
      }
      for (let j = 0; j < 2; j++)
        for (let i = 0; i < 2; i++) {
          excavate(-3 + i, -2 + j, 1)
          excavate(i, -2 + j, 3)
          excavate(2 + i, 1 + j, 2)
        }
      excavate(3, -2, 6)
      for (let x = 0; x < 4; x++) {
        excavate(x - 3, 1, x + 1)
        excavate(x - 3, 3, 2)
      }
      build(g, edits)
      for (let y = 23; y <= 24; y++)
        for (let x = 19; x <= 20; x++) {
          injectWater(g, cellId(x, y, -2), 1000, 25, 12)
          injectWater(g, cellId(x, y, -1), 300, 25, 12)
        }
      await page.addInitScript(
        (raw) => localStorage.setItem('pocket_factory_v1', raw),
        JSON.stringify(serializeGame(g)),
      )
      const errors = await openEmptyFactory(page)
      const { pan, mark, hit, menu, pos } = site(page, touch)
      await pan(17, 22)
      await expect(page.locator('#zWorkshop')).toBeHidden()
      const points = [pos(-3, -1), pos(0, -1), pos(3, -2), pos(2, 2), pos(-2, 3)]
      const sample = async () =>
        page.locator('#gameCanvas').evaluate((node, points) => {
          const c = node as HTMLCanvasElement
          const ctx = c.getContext('2d')!
          const rect = c.getBoundingClientRect()
          return points.map(({ x, y }) => {
            const px = ((x - rect.left) * c.width) / rect.width,
              py = ((y - rect.top) * c.height) / rect.height
            const data = ctx.getImageData(px - 4, py + 5, 8, 6).data
            const avg = (k: number) => data.filter((_, i) => i % 4 === k).reduce((a, b) => a + b, 0) / 48
            return { r: avg(0), g: avg(1), b: avg(2) }
          })
        }, points)
      await expect
        .poll(async () => {
          const [one, deep] = await sample()
          return one!.r - deep!.r
        })
        .toBeGreaterThan(12)
      const before = await sample()
      for (const i of [0, 1, 2, 4]) expect(before[i]!.r).toBeGreaterThan(before[i]!.b)
      expect(before[3]!.b).toBeGreaterThan(before[3]!.r)
      if (process.env.ZUX_RECORD) await page.screenshot({ path: info.outputPath('terrain.png') })
      for (const [x, y, n] of [
        [-3, -1, 1],
        [0, -1, 3],
        [3, -2, 6],
        [-2, 3, 2],
      ] as const) {
        await mark(x, y)
        await expect(page.locator('#zLocation')).toContainText('地面 -' + n + ' 层')
      }
      await menu('section')
      const slice = page.locator('#zSlice')
      await expect(slice).toBeVisible()
      const rect = (await slice.boundingBox())!
      const x = rect.x + rect.width * 0.55,
        y = rect.y + rect.height * 0.78
      if (touch) await page.touchscreen.tap(x, y)
      else await page.mouse.click(x, y)
      await expect(page.locator('#zLevel')).toContainText('地下')
      await hit('#zConfirm')
      await expect(page.locator('#zLevel')).toHaveText('地貌')
      await hit('#zCancel')
      await expect.poll(sample).toEqual(before)
      expect(errors).toEqual([])
    })
  })
}
