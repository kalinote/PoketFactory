import { metricSite } from '../../scripts/metric-sites'
import { at, build, place } from '../../scripts/z-labs'
import { serializeGame } from '@/persistence/json/serialize'
import { addLiquid } from '@/simulation/space/matter'
import { test, expect, type Page } from '@playwright/test'
import { openEmptyFactory, readFactory } from './game'
import { site } from './site'

type Point = { x: number; y: number }

// Observe the real copper tile at (17,18) in F-2026. Both the initial direct
// draw and subsequent cache fills must use the intended artwork. No special
// diagnostic functions or global game state are exposed by the shipped page.
async function observeOre(page: Page) {
  await page.addInitScript(() => {
    const p = CanvasRenderingContext2D.prototype
    p.drawImage = new Proxy(p.drawImage, {
      apply(fn, receiver, args) {
        const [source, x, y, w, h] = args
        if (source instanceof HTMLCanvasElement && x === 17 * 38 && y === 18 * 38 && w === 38 && h === 38) {
          const data = document.documentElement.dataset
          data.oreSize = String(source.width)
          // Read the uncomposited sprite once. A broad translucent drop
          // shadow used to cover roughly a third of the close-up tile.
          if (source.width >= 192 && !data.oreFringe) {
            const { width, height } = source
            const pixels = source.getContext('2d')!.getImageData(0, 0, width, height).data
            let fringe = 0
            for (let i = 3; i < pixels.length; i += 4) {
              if (pixels[i]! > 0 && pixels[i]! < 70) fringe++
            }
            data.oreFringe = String(fringe / (width * height))
          }
        }
        return Reflect.apply(fn, receiver, args)
      },
    })
  })
}

async function zoom(page: Page, point: Point, touch: boolean, inward: boolean) {
  if (!touch) {
    await page.mouse.move(point.x, point.y)
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, inward ? -60 : 60)
    await page.mouse.move(0, 0)
    return
  }
  const client = await page.context().newCDPSession(page)
  const contacts = (radius: number) =>
    [-1, 1].map((d, i) => ({ x: point.x + d * radius, y: point.y, id: i + 1 }))
  try {
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: contacts(inward ? 45 : 120),
    })
    for (const r of inward ? [70, 92, 120] : [95, 65, 45]) {
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: contacts(r) })
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally {
    await client.detach()
  }
}

async function sample(page: Page, point: Point) {
  return page.locator('#gameCanvas').evaluate(async (el, p) => {
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
    const c = el as HTMLCanvasElement
    const rect = c.getBoundingClientRect()
    const dpr = c.width / rect.width
    const side = Math.round(dpr * 28)
    const pixels = c
      .getContext('2d')!
      .getImageData(
        Math.round((p.x - rect.x - 14) * dpr),
        Math.round((p.y - rect.y - 14) * dpr),
        side,
        side,
      ).data
    const colors = new Set<number>()
    let copper = 0,
      hash = 0
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i]!,
        g = pixels[i + 1]!,
        b = pixels[i + 2]!
      const v = r * 65536 + g * 256 + b
      if (r - g > 38 && g - b > 10) copper++
      colors.add(v)
      hash = Math.imul(hash, 31) + v
    }
    return { colors: colors.size, copper: copper / (side * side), hash }
  }, point)
}

for (const [width, height, density] of [
  [1280, 800, 1],
  [390, 844, 3],
] as const) {
  const touch = width < 1000
  test.describe('ART ' + width + ' × ' + height, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: density })
    test('铜矿保持高分辨率，缩放、转屏与重绘不改变矿位或选格', async ({ page }, info) => {
      test.setTimeout(65000)
      await observeOre(page)
      const errors = await openEmptyFactory(page)
      const { pan, pos, hit, mark } = site(page, touch)
      await pan(17, 18)
      const p = pos()
      const canvas = page.locator('#gameCanvas')
      await expect(canvas).toHaveAttribute('width', String(width * density))
      await expect(page.locator('html')).toHaveAttribute('data-ore-size', touch ? '128' : '64')
      const start = await sample(page, p)
      expect(start.copper).toBeGreaterThan(0.12)
      await zoom(page, p, touch, true)
      await expect(page.locator('#btnRecenter')).toHaveText('220%')
      await expect(page.locator('html')).toHaveAttribute('data-ore-size', touch ? '256' : '192')
      const fringe = await page.locator('html').getAttribute('data-ore-fringe')
      expect(Number(fringe ?? NaN)).toBeLessThan(0.06)
      const close = await sample(page, p)
      expect(close.copper).toBeGreaterThan(0.12)
      expect(close.colors).toBeGreaterThan(30)
      if (process.env.ART_RECORD) await page.screenshot({ path: info.outputPath('copper.png') })
      await pan(17, 18)
      expect(await sample(page, p)).toEqual(start)
      await zoom(page, p, touch, false)
      await expect(page.locator('html')).toHaveAttribute('data-ore-size', touch ? '64' : '32')
      await pan(17, 18)
      expect(await sample(page, p)).toEqual(start)
      expect((await readFactory(page)).buildings).toEqual([])
      await zoom(page, p, touch, true)
      await expect(page.locator('#btnRecenter')).toHaveText('220%')
      await hit('#favorites [data-tool=miner]')
      await mark()
      expect((await readFactory(page)).buildings).toMatchObject([{ x: 17, y: 18, t: 'miner' }])
      if (touch) {
        await page.setViewportSize({ width: height, height: width })
        await expect(canvas).toHaveAttribute('width', String(height * density))
        await expect(canvas).toHaveAttribute('height', String(width * density))
        if (process.env.ART_RECORD) await page.screenshot({ path: info.outputPath('landscape.png') })
      }
      expect(errors).toEqual([])
    })
  })
}

test.describe('手机动态清晰度', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true })
  test('持续掉帧只改变画布，暂停恢复原生密度，选中同一处铜矿', async ({ page }) => {
    test.setTimeout(60000)
    await page.clock.install()
    const errors = await openEmptyFactory(page)
    const canvas = page.locator('#gameCanvas')
    const { pan, hit, mark } = site(page, true)
    await pan(17, 18)
    const box = await canvas.boundingBox()
    await expect(canvas).toHaveAttribute('width', '1170')
    await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000))
    await hit('#btnPause')
    await page.clock.fastForward(1500)
    for (let i = 0; i < 6; i++) await page.clock.fastForward(200)
    await expect(canvas).toHaveAttribute('width', '1170')
    for (let i = 0; i < 6; i++) await page.clock.fastForward(200)
    await expect(canvas).toHaveAttribute('width', '780')
    await expect(canvas).toHaveAttribute('height', '1688')
    expect(await canvas.boundingBox()).toEqual(box)
    await hit('#favorites [data-tool=miner]')
    await mark()
    expect((await readFactory(page)).buildings).toMatchObject([{ x: 17, y: 18, t: 'miner' }])
    await hit('#btnPause')
    await page.clock.fastForward(20)
    await expect(canvas).toHaveAttribute('width', '1170')
    await expect(canvas).toHaveAttribute('height', '2532')
    expect(await canvas.boundingBox()).toEqual(box)
    await page.clock.resume()
    expect(errors).toEqual([])
  })
})

test.describe('跨屏显示', () => {
  test.use({ viewport: { width: 900, height: 560 }, deviceScaleFactor: 1 })
  test('窗口尺寸不变时也跟随屏幕像素比，保持地图显示尺寸', async ({ page }) => {
    const errors = await openEmptyFactory(page)
    const canvas = page.locator('#gameCanvas')
    const box = await canvas.boundingBox()
    const client = await page.context().newCDPSession(page)
    try {
      for (const [deviceScaleFactor, width, height] of [
        [1.25, 1125, 700],
        [2, 1800, 1120],
        [3.5, 2596, 1615], // Pixel budget limits the backing store on this screen.
        [1, 900, 560],
      ] as const) {
        await client.send('Emulation.setDeviceMetricsOverride', {
          width: 900,
          height: 560,
          deviceScaleFactor,
          mobile: false,
        })
        await expect(canvas).toHaveAttribute('width', String(width))
        await expect(canvas).toHaveAttribute('height', String(height))
        expect(await canvas.boundingBox()).toEqual(box)
      }
    } finally {
      await client.detach()
    }
    expect(errors).toEqual([])
  })
})

test('同一管道透过不同液体呈现不同颜色，墙影随相邻地面落差延长', async ({ page }, info) => {
  test.setTimeout(60000)
  const g = metricSite()
  for (const x of [1, 3, 5]) {
    const id = at(x, 0, -1)
    build(g, [{ action: 'dig', cell: id }])
    place(g, x, 0, -1, 'pipe')
    if (x === 3) addLiquid(g.world.space, id, { molten_copper: 1900 }, 1120)
    else addLiquid(g.world.space, id, { water: x === 1 ? 1900 : 460 }, 25)
  }
  build(g, [
    { action: 'fill', cell: at(4, 2) },
    { action: 'panel', cell: at(0, 2), dir: 1, material: 'iron', fitting: 'wall' },
    { action: 'panel', cell: at(4, 2, 1), dir: 1, material: 'iron', fitting: 'wall' },
  ])
  await page.addInitScript(
    (raw) => localStorage.setItem('pocket_factory_v1', raw),
    JSON.stringify(serializeGame(g)),
  )
  const errors = await openEmptyFactory(page)
  const { pan, pos, level } = site(page)
  await pan(17, 20)
  await page.mouse.move(0, 0)
  const read = () =>
    page.locator('#gameCanvas').evaluate(
      (node, points) => {
        const ctx = (node as HTMLCanvasElement).getContext('2d')!
        return points.map(({ x, y }) => {
          const patch = ctx.getImageData(Math.round(x) - 2, Math.round(y) - 2, 5, 5).data
          const mean = (c: number) => patch.reduce((n, v, i) => n + (i % 4 === c ? v : 0), 0) / 25
          return { r: mean(0), g: mean(1), b: mean(2) }
        })
      },
      [pos(-2), pos(), pos(2), pos(-3 + 43 / 38, 2.24), pos(1 + 43 / 38, 2.24)],
    )
  const surface = await read()
  expect(surface[0]!.b).toBeGreaterThan(surface[0]!.r + 24)
  expect(surface[1]!.r).toBeGreaterThan(surface[1]!.b + 25)
  expect(surface[0]!.b).toBeGreaterThan(surface[2]!.b + 10)
  expect(surface[3]!.g).toBeGreaterThan(surface[4]!.g + 12)
  if (process.env.ART_RECORD) await page.screenshot({ path: info.outputPath('lighting.png') })
  await level(-1)
  await expect
    .poll(async () => {
      const [a, b, c] = await read()
      return Math.abs(a!.r - b!.r) + Math.abs(c!.b - a!.b)
    })
    .toBeLessThan(3)
  expect(errors).toEqual([])
})

for (const [width, height, dpr] of [
  [1280, 800, 1],
  [375, 667, 2],
] as const) {
  const touch = dpr > 1
  test.describe('层间底图 ' + width, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: dpr })
    test('往返同一坐标，地下没有地表矿石残影，返回后矿石纹理一致', async ({ page }) => {
      const errors = await openEmptyFactory(page)
      const { pan, pos, level } = site(page, touch)
      await pan(17, 18)
      const p = pos()
      await level(-1)
      const bed = await sample(page, p)
      await level(0)
      const surface = await sample(page, p)
      expect(surface.copper).toBeGreaterThan(0.12)
      expect(surface.hash).not.toBe(bed.hash)
      for (let i = 0; i < 2; i++) {
        await level(-1)
        expect(await sample(page, p)).toEqual(bed)
        await level(0)
        expect(await sample(page, p)).toEqual(surface)
      }
      expect((await readFactory(page)).buildings).toEqual([])
      expect(errors).toEqual([])
    })
  })
}
