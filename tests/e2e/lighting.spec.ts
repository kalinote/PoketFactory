import { expect, test } from '@playwright/test'
import { sandbox } from '../../scripts/empty-site'
import { build } from '../../scripts/z-labs'
import { dig } from '../../scripts/watershed-sites'
import { shell, type Edit } from '@/world/space/edit'
import { cellId } from '@/world/space/geometry'
import { serializeGame } from '@/persistence/json/serialize'
import { openEmptyFactory } from './game'
import { site } from './site'

for (const width of [1280, 375]) {
  const touch = width === 375
  test.describe('光照 ' + width, () => {
    test.use({ viewport: { width, height: touch ? 667 : 800 }, isMobile: touch, hasTouch: touch })
    test('三级下挖与地上围护的光向、边缘及选面', async ({ page }, info) => {
      test.setTimeout(65000)
      const g = sandbox()
      const edits: Edit[] = []
      for (let y = 0; y < 6; y++)
        for (let x = 0; x < 5; x++) {
          const depth =
            x >= 2 && x <= 3 && y >= 2 && y <= 3 ? 3 : x >= 1 && x <= 3 && y >= 1 && y <= 4 ? 2 : 1
          for (let z = 1; z <= depth; z++) edits.push(dig(19 + x, 14 + y, -z))
        }
      for (let y = 0; y < 3; y++)
        for (let x = 0; x < 5; x++)
          for (let z = 1; z <= Math.min(y + 1, 5 - x); z++) edits.push(dig(10 + x, 18 + y, -z))
      edits.push(...shell(cellId(26, 15, 0), 5, 5, 1))
      for (let x = 25; x < 28; x++)
        edits.push({ action: 'panel', cell: cellId(x, 21, 0), dir: 0, material: 'iron', fitting: 'wall' })
      edits.push(...shell(cellId(29, 21, 0), 3, 1, 1))
      build(g, edits)
      await page.addInitScript(
        (raw) => localStorage.setItem('pocket_factory_v1', raw),
        JSON.stringify(serializeGame(g)),
      )
      const errors = await openEmptyFactory(page)
      const { pan, pos, mark, menu } = site(page, touch)
      let centerX = touch ? 21 : 24
      await pan(centerX, 17)
      // Probe a small patch of the actual game canvas, ignoring the HUD.
      const patch = (x: number, y: number, dx = 0, dy = 0) =>
        page.locator('#gameCanvas').evaluate(
          (el, p) => {
            const c = el as HTMLCanvasElement
            const rect = c.getBoundingClientRect()
            const bytes = c
              .getContext('2d')!
              .getImageData(
                Math.round(((p.x + p.dx - rect.left) * c.width) / rect.width) - 1,
                Math.round(((p.y + p.dy - rect.top) * c.height) / rect.height) - 1,
                3,
                3,
              ).data
            const avg = (k: number) => bytes.reduce((sum, v, i) => sum + (i % 4 === k ? v : 0), 0) / 9
            return { r: avg(0), g: avg(1), b: avg(2) }
          },
          { ...pos(x - centerX, y - 17), dx, dy },
        )
      await expect.poll(async () => (await patch(21, 14)).g - (await patch(21, 15)).g).toBeGreaterThan(18)
      const middle = await patch(21, 15)
      expect(middle.g - (await patch(21, 16)).g).toBeGreaterThan(18)
      expect((await patch(21, 15, 0, -16)).g).toBeLessThan(middle.g - 12)
      expect((await patch(20, 16, -16)).g).toBeLessThan((await patch(20, 16)).g - 7)
      expect((await patch(20, 15, 0, 0)).g).toBeCloseTo(middle.g, -1)

      if (!touch) await page.mouse.move(0, 0)
      const shot = async (name: string) => {
        if (process.env.ZUX_RECORD) await page.screenshot({ path: info.outputPath(name + '.png') })
      }
      await shot('pit')
      if (!touch && process.env.ZUX_RECORD) {
        const center = pos(0, 0)
        await page.screenshot({
          path: info.outputPath('steps.png'),
          clip: { x: center.x - 15 * 38, y: center.y, width: 7 * 38, height: 5 * 38 },
        })
        await page.screenshot({
          path: info.outputPath('scene.png'),
          clip: { x: center.x - 7 * 38, y: center.y - 5 * 38, width: 16 * 38, height: 11 * 38 },
        })
      }
      if (touch) {
        centerX = 28
        await pan(centerX, 17)
      }
      await expect.poll(async () => (await patch(28, 17)).r - (await patch(28, 17)).g).toBeGreaterThan(45)
      const lawn = await patch(31, 17)
      expect((await patch(31, 17, -13)).g).toBeLessThan(lawn.g - 28)
      expect((await patch(28, 20, 0, -13)).g).toBeLessThan(lawn.g - 28)
      expect((await patch(26, 21, 0, -19)).g).toBeGreaterThan(170)
      await shot('roof')
      await mark(touch ? 0 : 4, 0)
      await expect(page.locator('#zWorkshop')).toBeVisible()
      await menu('reveal')
      await expect.poll(async () => (await patch(27, 16)).r).toBeLessThan(160)
      await shot('opened')
      await menu('reveal')
      await expect.poll(async () => (await patch(27, 16)).r).toBeGreaterThan(160)
      expect(errors).toEqual([])
    })
  })
}
