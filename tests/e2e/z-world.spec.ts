import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { openEmptyFactory, menuAction, offlineURL } from './game'

type Liquids = [number, [Record<string, number>, number][]][]
const total = (cells: Liquids) =>
  cells.reduce(
    (sum, [, layers]) => sum + layers.reduce((v, [f]) => v + Object.values(f).reduce((a, b) => a + b, 0), 0),
    0,
  )

function readSpace(page: Page) {
  return page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('pocket_factory_v1')!)
    return {
      coins: raw.coins,
      space: raw.space as
        | undefined
        | {
            changed: number[]
            panels: { cell: number; dir: number; opening: number; fitting: string }[]
            liquids: Liquids
            deposits: [number, Record<string, number>, number][]
            levels: { z: number }[]
            elapsed: number
          },
    }
  })
}

async function aim(page: Page, dx = 0, dy = 0) {
  const p = await page.evaluate(() => {
    const bounds = document.querySelector('#zWorkshop')!.getBoundingClientRect()
    const left = document.querySelector('#zRail')!.getBoundingClientRect().right
    const bottom = bounds.width > innerWidth * 0.7
    return {
      x: (left + (bottom ? innerWidth : bounds.left)) / 2,
      y: (70 + (bottom ? bounds.top : innerHeight)) / 2,
    }
  })
  return { x: p.x + dx * 38, y: p.y + dy * 38 }
}

for (const [width, height] of [
  [320, 568],
  [375, 667],
  [568, 320],
  [844, 390],
  [1280, 800],
] as const) {
  const touch = width !== 1280
  test.describe('分层建造 ' + width + '×' + height, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('切片对齐、选面铺板、撤销、剖面跳转与预览取消', async ({ page }) => {
      const errors = await openEmptyFactory(page)
      const hit = async (selector: string) => {
        const loc = page.locator(selector)
        if (touch) await loc.tap()
        else await loc.click()
      }
      await hit('#zOpen')
      const target = await aim(page, 2, 0)
      const mark = () =>
        touch ? page.touchscreen.tap(target.x, target.y) : page.mouse.click(target.x, target.y)
      await hit('[data-tab=ground]')
      await hit('#zDown')
      await mark()
      await expect(page.locator('#zStatus')).toContainText('Z-1')
      expect((await readSpace(page)).space).toBeUndefined()
      await hit('#zUp')
      await expect(page.locator('#zConfirm')).toBeDisabled()
      await hit('#zDown')
      await mark()
      await hit('#zConfirm')
      const dug = await readSpace(page)
      expect(dug.space!.changed).toHaveLength(1)
      const col = dug.space!.changed[0]! % (48 * 48)
      await hit('#zUndo')
      expect((await readSpace(page)).space?.changed ?? []).toHaveLength(0)
      await hit('#zHome')
      await hit('[data-tab=parts]')
      await hit('[data-face="1"]')
      await mark()
      await expect(page.locator('#zStatus')).toContainText('东面')
      await hit('#zConfirm')
      const built = await readSpace(page)
      expect(built.space!.panels).toMatchObject([{ cell: col, dir: 1 }])
      expect(built.coins).toBeLessThan(250)
      await hit('#zUp')
      await hit('[data-tool=remove]')
      await mark()
      await expect(page.locator('#zConfirm')).toBeDisabled()
      await hit('#zGhost')
      await expect(page.locator('#zGhost')).toHaveAttribute('aria-pressed', 'false')
      await hit('[data-tool=panel]')
      await mark()
      await hit('#zConfirm')
      const upper = await readSpace(page)
      expect(upper.space!.panels).toHaveLength(2)
      expect(upper.space!.panels[1]!.cell % (48 * 48)).toBe(col)
      await hit('#zUndo')
      expect((await readSpace(page)).coins).toBe(built.coins)
      await hit('[data-tab=section]')
      await hit('[data-axis=y]')
      const slice = page.locator('#zSlice')
      await expect(slice).toBeVisible()
      const box = await slice.boundingBox()
      if (!box) throw Error('剖面未出现')
      const pos = { position: { x: box.width * 0.57, y: (box.height * 8.5) / 17 } }
      if (touch) await slice.tap(pos)
      else await slice.click(pos)
      await expect(page.locator('#zHome')).toHaveText('Z0')
      expect((await readSpace(page)).space!.panels).toEqual(built.space!.panels)
      for (const name of ['zWorkshop', 'zBody', 'zRail']) {
        const bounds = await page.locator('#' + name).evaluate((el) => {
          const r = el.getBoundingClientRect()
          return [
            r.left,
            r.top,
            innerWidth - r.right,
            innerHeight - r.bottom,
            el.clientWidth - el.scrollWidth,
          ]
        })
        expect(Math.min(...bounds)).toBeGreaterThanOrEqual(-1)
      }
      await hit('#zClose')
      expect(errors).toEqual([])
    })
  })
}

test('编辑中用键盘切层会取消整笔施工，跨层框选只收一次费用', async ({ page }) => {
  const errors = await openEmptyFactory(page)
  await page.keyboard.press('z')
  await page.locator('[data-tab=parts]').click()
  await page.locator('[data-tool=shell]').click()
  const pos = await aim(page, -9, -4)
  await page.mouse.move(pos.x, pos.y)
  await page.mouse.down()
  await page.mouse.move(pos.x + 76, pos.y + 76, { steps: 4 })
  await page.keyboard.press('PageUp')
  await page.mouse.up()
  await expect(page.locator('#zConfirm')).toBeDisabled()
  expect((await readSpace(page)).coins).toBe(250)
  await page.keyboard.press('Home')
  await page.locator('#zLayers').fill('4')
  await page.locator('#zLayers').blur()
  await page.mouse.move(pos.x, pos.y)
  await page.mouse.down()
  await page.mouse.move(pos.x + 76, pos.y + 76, { steps: 4 })
  await page.mouse.up()
  await expect(page.locator('#zStatus')).toContainText('66')
  await page.locator('#zConfirm').click()
  const after = await readSpace(page)
  expect(after.space!.panels).toHaveLength(66)
  expect(after.coins).toBe(250 - 66 * 2)
  await page.locator('#zUndo').click()
  expect((await readSpace(page)).coins).toBe(250)
  expect(errors).toEqual([])
})

for (const [width, height] of [
  [320, 568],
  [375, 667],
  [568, 320],
  [667, 375],
  [1280, 800],
] as const) {
  const touch = width !== 1280
  test.describe('工坊 ' + width, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('空气切层、跨层排放定位与监测退出', async ({ page }) => {
      const errors = await openEmptyFactory(page, width === 667)
      const hit = (s: string) => (touch ? page.locator(s).tap() : page.locator(s).click())
      page.on('dialog', (d) => d.accept())
      await hit('#zOpen')
      await hit('#zLabs')
      await hit('[data-sample="6"]')
      await expect(page.locator('#zHome')).toHaveText('Z+2')
      await expect(page.locator('#zReading')).toContainText('55%')
      expect(Math.round((await readSpace(page)).space!.elapsed)).toBe(77)
      await hit('#zClose')
      await hit('#zHome')
      await hit('#btnPause')
      await menuAction(page, 'btnAirView')
      await hit('[data-air=flow]')
      await hit('#zUp')
      await expect(page.locator('#airPlace')).toContainText('Z+1')
      await hit('#zDown')
      await hit('#zDown')
      await expect(page.locator('#airPlace')).toContainText('Z-1')
      await hit('#zHome')
      await expect(page.locator('#airPlace')).toContainText('Z0')
      await hit('#airFind')
      await expect(page.locator('#airPlace')).toContainText('Z+2 排气口')
      await hit('#airMore')
      await expect(page.locator('#airFlow')).toContainText(/[上下]行/)
      await hit('#airClose')
      await hit('#zOpen')
      await expect(page.locator('#zReading [data-plane="2"]')).toContainText('/ 10 kW')
      expect(errors).toEqual([])
    })

    test('实测立体与物质实验、读出压力、修改并恢复阀门、返回原工厂', async ({ page }) => {
      const errors = await openEmptyFactory(page, width === 667)
      page.on('dialog', (d) => d.accept())
      const hit = async (selector: string) => {
        if (touch) await page.locator(selector).tap()
        else await page.locator(selector).click()
      }
      await hit('#zOpen')
      const load = async (i: number) => {
        await hit('#zLabs')
        await hit('[data-sample="' + i + '"]')
        // PF decompression is asynchronous. The sample menu is replaced by
        // the inspector only after the selected world was saved and applied.
        if (i === 3) await expect(page.locator('#zWorkshop')).toBeHidden()
        else await expect(page.locator('#zReading')).toBeVisible()
      }
      await load(0)
      await expect(page.locator('#zReading')).toContainText('7,500 / 10,000 L')
      await expect(page.locator('#zReading')).toContainText('1.5 格')
      const pond = (await readSpace(page)).space!
      const p = await aim(page)
      await hit('[data-tab=ground]')
      await hit('[data-tool=pour]')
      await page.locator('#zLiters').fill('75')
      if (touch) await page.touchscreen.tap(p.x, p.y)
      else await page.mouse.click(p.x, p.y)
      await hit('#zConfirm')
      expect(total((await readSpace(page)).space!.liquids) - total(pond.liquids)).toBeCloseTo(75)
      await load(1)
      for (let i = 0; i < 3; i++) await hit('#zUp')
      await hit('[data-face="4"]')
      const read = page.locator('#zReading')
      await expect(read).toContainText('开孔阀')
      await expect(read).toContainText('2.026')
      const before = await readSpace(page)
      await hit('#zAdjust')
      await hit('[data-open="1"]')
      await expect(page.locator('#zStatus')).toContainText('泄压 2.03 bar')
      await hit('#zConfirm')
      const valve = async () => (await readSpace(page)).space!.panels.find((p) => p.fitting === 'valve')
      expect((await valve())?.opening).toBe(1)
      await hit('#zUndo')
      expect((await valve())?.opening).toBe(0)
      expect((await readSpace(page)).space!.liquids).toEqual(before.space!.liquids)
      if (width === 375 || width === 1280) {
        await hit('[data-tab=inspect]')
        const outlet = read.locator('[data-go]').filter({ hasText: '出料口' }).first()
        if (touch) await outlet.tap()
        else await outlet.click()
        await expect(page.locator('#zHome')).toHaveText('Z0')
        await expect(read).toContainText('孔位绝压 2.218 bar')
        await hit('#zAdjust')
        await hit('[data-open="1"]')
        await expect(page.locator('#zStatus')).toContainText('泄压 2.22 bar · 可能泄液')
        await hit('#zCancel')
        expect((await readSpace(page)).space!.liquids).toEqual(before.space!.liquids)
      }
      await load(2)
      await hit('#zUp')
      await hit('#zUp')
      await hit('[data-face="1"]')
      await expect(read).toContainText('出料口')
      await expect(read).toContainText('55%')
      await expect(read.locator('[data-plane="-1"]')).toContainText('25 / 20 kW')
      await expect(read.locator('[data-plane="0"]')).toContainText('25 / 15 kW')
      await expect(read.locator('[data-plane="2"]')).toContainText('0 / 10 kW')
      const snapshot = await readSpace(page)
      expect(snapshot.space!.levels.map((p) => p.z).sort()).toEqual([-1, 2])
      await hit('#zAdjust')
      await page.locator('#zOpening').fill('22.5')
      await hit('#zHeight')
      await expect(page.locator('#zHeight')).toBeFocused()
      await page.locator('#zHeight').fill('41')
      await hit('#zConfirm')
      const socket = (await readSpace(page)).space!.panels.find((p) => p.fitting === 'outlet')
      expect(socket).toMatchObject({ opening: 0.225, height: 0.41 })
      await hit('#zUndo')
      expect((await readSpace(page)).space!.panels).toEqual(snapshot.space!.panels)
      await hit('[data-tab=inspect]')
      await hit('[data-plane="-1"]')
      await expect(page.locator('#zHome')).toHaveText('Z-1')
      await expect(page.locator('#zDevice')).toBeVisible()
      // Switching between the 1,000 L and 100 L examples must keep the
      // original factory backup intact. Read the real player-facing saves.
      for (const [index, key, volume] of [
        [7, 'hexadecane', 300],
        [8, 'ch3oh', (90 * 32.04) / 792],
        [9, 'molten_lead', 5],
        [10, 'feso4', 6],
      ] as const) {
        await load(index)
        const entries = (await readSpace(page)).space!.liquids
        expect(entries.flatMap(([, ls]) => ls).reduce((n, [f]) => n + (f[key] ?? 0), 0)).toBeCloseTo(
          volume,
          2,
        )
      }
      await load(3)
      expect(await readSpace(page)).toEqual({ coins: 250, space: undefined })
      expect(errors).toEqual([])
    })
  })
}

test('网页与断网单文件双向导入 PF 10 和历史工厂', async ({ page, context }) => {
  const errors = await openEmptyFactory(page)
  const load = async (code: string) => {
    await menuAction(page, 'btnSave')
    await page.locator('#importBox').fill(code)
    await page.locator('#btnImportSave').click()
    await expect(page.locator('#saveModal')).toBeHidden()
  }
  const exportCode = async () => {
    await menuAction(page, 'btnSave')
    const box = page.locator('#exportBox')
    await expect(box).toHaveValue(/^PF/)
    const code = await box.inputValue()
    await page.locator('#closeSave').click()
    return code
  }
  const old = await exportCode()
  await load(readFileSync('docs/examples/z-boiler.txt', 'utf8').trim())
  const web = await exportCode()
  const space = (await readSpace(page)).space
  expect(space?.levels).toHaveLength(2)
  await context.setOffline(true)
  await page.goto(offlineURL)
  await page.locator('#btnPause').click()
  await load(old)
  expect((await readSpace(page)).space).toBeUndefined()
  const oldOffline = await exportCode()
  await load(web)
  expect((await readSpace(page)).space).toEqual(space)
  const newer = await exportCode()
  await context.setOffline(false)
  await page.goto('/')
  await page.locator('#btnPause').click()
  await load(oldOffline)
  expect((await readSpace(page)).space).toBeUndefined()
  await load(newer)
  expect((await readSpace(page)).space).toEqual(space)
  expect(errors).toEqual([])
})

async function freshBench(page: Page) {
  const errors = await openEmptyFactory(page)
  page.on('dialog', (d) => d.accept())
  const click = (selector: string) => page.locator(selector).click()
  await click('#zOpen')
  await click('#zLabs')
  await click('[data-sample="5"]')
  await expect(page.locator('#zLocation')).toContainText('15 , 21')
  const origin = await aim(page)
  const paint = async (x: number, y: number, dx = 0, dy = 0) => {
    const px = origin.x + 38 * x,
      py = origin.y + 38 * y
    if (dx || dy) {
      await page.mouse.move(px, py)
      await page.mouse.down()
      await page.mouse.move(px + 38 * dx, py + 38 * dy, { steps: 4 })
      await page.mouse.up()
    } else await page.mouse.click(px, py)
    await expect(page.locator('#zConfirm'), [x, y, dx, dy].join(',')).toBeEnabled()
    await click('#zConfirm')
  }
  const field = async (name: string, n: number) => {
    const input = page.locator('#' + name)
    await input.fill(String(n))
    await input.blur()
  }
  const pour = async (n: number) => {
    await click('[data-tab=ground]')
    await click('[data-tool=pour]')
    await field('zLiters', n)
  }
  return { errors, click, paint, field, pour, origin }
}

test('空白场手挖两层缺角水池，逐列计量注水', async ({ page }) => {
  const { click, paint, field, pour, errors } = await freshBench(page)
  await click('#zDown')
  await click('[data-tab=ground]')
  await field('zLayers', 2)
  await paint(0, 0, 2, 0)
  await paint(0, 1, 1, 0)
  expect((await readSpace(page)).space?.changed).toHaveLength(10)
  await click('#zDown')
  await pour(1000)
  const shape = [
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 1],
    [1, 1],
  ] as const
  for (const [x, y] of shape) await paint(x, y)
  await click('#zUp')
  await field('zLiters', 500)
  for (const [x, y] of shape) await paint(x, y)
  await click('[data-tab=inspect]')
  await expect(page.locator('#zReading')).toContainText('7,500 / 10,000 L')
  await expect(page.locator('#zReading')).toContainText('1.5 格')
  expect(errors).toEqual([])
})

test('空白场手建 66 面容器，注入 18,000 L，气相达到两倍绝压', async ({ page }) => {
  test.setTimeout(60000)
  const { click, paint, field, pour, errors } = await freshBench(page)
  await click('[data-tab=parts]')
  await click('[data-tool=shell]')
  await field('zLayers', 4)
  await paint(0, 0, 2, 2)
  await pour(1000)
  for (let z = 0; z < 2; z++) {
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) await paint(i, j)
    await click('#zUp')
  }
  const snapshot = await readSpace(page)
  expect(total(snapshot.space!.liquids)).toBeCloseTo(18000)
  await click('[data-tab=inspect]')
  await expect(page.locator('#zReading')).toContainText('18,000 / 36,000 L')
  await click('#btnPause')
  await expect(page.locator('#zReading')).toContainText(/2\.0[12]\d.*bar/, { timeout: 17000 })
  await click('#btnPause')
  expect(errors).toEqual([])
})

test('空白场从铜底、绝热板与开放供水池开始，接通锅炉和轮机', async ({ page }) => {
  test.setTimeout(110000)
  const { click, paint, field, pour, origin, errors } = await freshBench(page)
  const tab = (name: string) => click('[data-tab="' + name + '"]')
  const tool = (name: string) => click('[data-tool="' + name + '"]')
  const face = (d: number) => click('[data-face="' + d + '"]')
  const select = (id: string, v: string) => page.locator('#' + id).selectOption(v)
  await click('#zDown')
  await tab('ground')
  await paint(0, 0, 2, 0)
  await click('#zHome')
  await tab('parts')
  await tool('shell')
  await select('zMaterial', 'insulated')
  await field('zLayers', 3)
  await paint(0, 0)
  await field('zLayers', 1)
  await paint(-2, 0)
  await tool('remove')
  await face(4)
  await paint(-2, 0)
  await tool('panel')
  await face(1)
  await select('zFitting', 'pipe')
  await paint(-2, 0)
  await face(5)
  await select('zFitting', 'heat')
  await select('zMaterial', 'copper')
  await paint(0, 0)
  await face(3)
  await select('zFitting', 'inlet')
  await select('zMaterial', 'insulated')
  await field('zOpening', 0.65)
  await paint(0, 0)
  await click('#zUp')
  await click('#zUp')
  await face(5)
  await select('zFitting', 'wall')
  await paint(1, 0, 1, 0)
  await paint(0, 1, 2, 0)
  await face(1)
  await select('zFitting', 'outlet')
  await field('zOpening', 55)
  await paint(0, 0)
  await face(4)
  await select('zFitting', 'valve')
  await click('[data-open="0"]')
  await paint(0, 0)
  await click('#zHome')
  await pour(650)
  await paint(-2, 0)
  await field('zLiters', 12)
  await paint(0, 0)
  await click('#zClose')
  const tile = (x: number, y: number) => page.mouse.click(origin.x + 38 * x, origin.y + 38 * y)
  const build = async (group: string, id: string, x: number, y: number) => {
    await click('#allTools')
    await click('[data-cat="' + group + '"]')
    await click('[data-tool="' + id + '"]:visible')
    await tile(x, y)
  }
  const supply = async (x: number, y: number) => {
    await click('#favorites [data-tool=terminal]')
    await tile(x, y)
    await click('#favorites [data-tool=solar]')
    await tile(x + 1, y)
  }
  await build('prod', 'pump', -2, 0)
  await build('fluid', 'pipe', -1, 0)
  await supply(-2, 1)
  await click('#zDown')
  await build('craft', 'smelter', 0, 0)
  await supply(1, 0)
  await click('[data-cat=pan]')
  await tile(0, 0)
  await click('#params')
  const heat = page.locator('input[type=number][aria-label="设定温度"]')
  await heat.fill('430')
  await heat.blur()
  await click('#inspClose')
  await click('#zHome')
  await click('#zUp')
  await click('#zUp')
  await build('power', 'turbine', 1, 0)
  await build('fluid', 'vent', 2, 0)
  await click('#favorites [data-tool=terminal]')
  await tile(0, 1)
  await build('prod', 'intake', 1, 1)
  await build('fluid', 'vent', 2, 1)
  const snap = (await readSpace(page)).space!
  expect(snap.levels.map((p) => p.z).sort()).toEqual([-1, 2])
  expect(snap.panels.find((p) => p.fitting === 'inlet')?.opening).toBeCloseTo(0.0065, 7)
  expect(snap.panels.find((p) => p.fitting === 'outlet')?.opening).toBe(0.55)
  expect(snap.panels.filter((p) => p.fitting === 'heat')).toHaveLength(1)
  expect(total(snap.liquids)).toBe(662)
  await click('[data-cat=pan]')
  await tile(0, 0)
  await click('#zOpen')
  await face(1)
  await click('#btnPause')
  await expect(page.locator('#zReading')).toContainText(/蒸汽 [1-9][0-9,.]+ SL\/s/, { timeout: 40000 })
  await click('#btnPause')
  expect(errors).toEqual([])
})
const trial = process.env.MAT_TRIAL
  ? (JSON.parse(process.env.MAT_TRIAL) as { liquid: string; gas: string; name: string })
  : { liquid: 'ch3oh', gas: 'ch3oh_vapor', name: '甲醇' }

for (const [width, height] of [
  [320, 568],
  [375, 667],
  [568, 320],
  [1280, 800],
] as const) {
  const touch = width !== 1280
  test.describe('物质实验 ' + width + '×' + height, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('MAT-7 选料、三相投料、孔高、堵塞、剖面、网页与单文件互导', async ({ page, context }, info) => {
      test.setTimeout(70000)
      const errors = await openEmptyFactory(page)
      page.on('dialog', (d) => d.accept())
      const hit = (selector: string) =>
        touch ? page.locator(selector).tap() : page.locator(selector).click()
      await hit('#zOpen')
      await hit('#zLabs')
      await hit('[data-sample="5"]')
      const origin = await aim(page)
      const mark = () =>
        touch ? page.touchscreen.tap(origin.x, origin.y) : page.mouse.click(origin.x, origin.y)
      await hit('[data-tab=parts]')
      await hit('[data-tool=shell]')
      await mark()
      await hit('#zConfirm')
      await hit('[data-tool=panel]')
      await hit('[data-face="1"]')
      await page.locator('#zFitting').selectOption('outlet')
      await page.locator('#zHeight').fill('3')
      await page.locator('#zHeight').blur()
      await page.locator('#zSpan').fill('2')
      await page.locator('#zSpan').blur()
      if (await page.locator('#zConfirm').isDisabled()) await mark()
      await hit('#zConfirm')
      const pour = async (key: string, n: number, t: number) => {
        const before = await readSpace(page)
        await page.locator('#zLiquid').selectOption(key)
        await page.locator('#zLiters').fill(String(n))
        await page.locator('#zTemp').fill(String(t))
        await page.locator('#zTemp').blur()
        await mark()
        await expect(page.locator('#zStatus')).toContainText(trial.name)
        expect(await readSpace(page)).toEqual(before)
        await hit('#zConfirm')
        await expect(page.locator('#zUndo')).toBeHidden()
      }
      await hit('[data-tab=ground]')
      await hit('[data-tool=pour]')
      await pour(trial.liquid, 250, 28)
      await pour(trial.gas, 40, 85)
      await pour('solid:' + trial.liquid, 50, -125)
      const snapshot = await readSpace(page)
      expect(snapshot.space!.liquids[0]![1][0]).toEqual([{ [trial.liquid]: 250 }, 28])
      expect(snapshot.space!.deposits[0]![1][trial.liquid]).toBeGreaterThan(0)
      await hit('[data-tab=section]')
      await expect(page.locator('#zSlice')).toBeVisible()
      await hit('#zUp')
      await hit('#zDown')
      await hit('[data-tab=inspect]')
      await hit('[data-face="1"]')
      const read = page.locator('#zReading')
      await expect(read).toContainText(trial.name)
      await expect(read).toContainText('固体封堵')
      await expect(read).toContainText('畅通截面 0%')
      await expect(read).toContainText('250 L')
      await expect(read).toContainText('28 °C')
      await hit('#zBalance summary')
      await expect(page.locator('#zBalance')).toContainText('40 SL')
      expect(
        await page.locator('#zBody').evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
      expect(await readSpace(page)).toEqual(snapshot)
      if (process.env.MAT_SCREENS) {
        await page.locator('.z-stratum').first().scrollIntoViewIfNeeded()
        await page.screenshot({ path: info.outputPath('probe.png') })
      }
      await hit('#zClose')
      const exportCode = async () => {
        await menuAction(page, 'btnSave')
        const box = page.locator('#exportBox')
        await expect(box).toHaveValue(/^PF/)
        const code = await box.inputValue()
        await hit('#closeSave')
        return code
      }
      const load = async (code: string) => {
        await menuAction(page, 'btnSave')
        await page.locator('#importBox').fill(code)
        await hit('#btnImportSave')
        await expect(page.locator('#saveModal')).toBeHidden()
        expect(await readSpace(page)).toEqual(snapshot)
      }
      const web = await exportCode()
      await context.setOffline(true)
      await page.goto(offlineURL)
      await hit('#btnPause')
      await load(web)
      const exported = await exportCode()
      await context.setOffline(false)
      await page.goto('/')
      await hit('#btnPause')
      await load(exported)
      await hit('#btnPause')
      await expect(page.locator('#pauseBanner')).not.toHaveClass(/show/)
      await page.waitForFunction(() => document.querySelector('#gameCanvas') !== null)
      await hit('#btnPause')
      expect(errors).toEqual([])
    })
  })
}
test('MAT-7 玩家从空场搭建跨层供液，用原泵、管和排放口取回试验物质', async ({ page }) => {
  test.setTimeout(75000)
  const { click, paint, field, pour, origin, errors } = await freshBench(page)
  await click('[data-tab=parts]')
  await click('[data-tool=shell]')
  await field('zLayers', 2)
  await paint(0, 0)
  await click('[data-tool=panel]')
  await click('[data-face="1"]')
  await page.locator('#zFitting').selectOption('pipe')
  await paint(0, 0)
  await click('#zUp')
  await pour(40)
  await page.locator('#zLiquid').selectOption(trial.liquid)
  await paint(0, 0)
  await click('#zDown')
  await click('[data-tab=inspect]')
  const read = page.locator('#zReading')
  await click('#btnPause')
  await expect(read.locator('.z-stratum').first()).toContainText(trial.name)
  await click('#btnPause')
  await click('#zClose')
  const tile = (x: number, y: number) => page.mouse.click(origin.x + 38 * x, origin.y + 38 * y)
  for (const [cat, key, x] of [
    ['prod', 'pump', 0],
    ['fluid', 'pipe', 1],
  ] as const) {
    await click('#allTools')
    await click('[data-cat="' + cat + '"]')
    await click('[data-tool="' + key + '"]:visible')
    await tile(x, 0)
  }
  await click('#favorites [data-tool=terminal]')
  await tile(0, 1)
  await click('#favorites [data-tool=solar]')
  await tile(1, 1)
  await click('[data-cat=pan]')
  await tile(1, 0)
  await click('#zOpen')
  await click('#btnPause')
  await expect(page.locator('#zDrain')).toBeVisible({ timeout: 12000 })
  await click('#btnPause')
  await click('#zDrain')
  await expect(read.locator('.z-stratum')).toContainText(trial.name)
  await click('#zBalance summary')
  await expect(page.locator('#zBalance')).toContainText('出料　' + trial.name)
  await click('#zClose')
  await menuAction(page, 'btnRecipes')
  await click('#guideTabs [data-tab=wiki]')
  await page.locator('#wikiSearch').fill(trial.liquid)
  await click('[data-wid="fl_' + trial.liquid + '"]')
  await expect(page.locator('#wikiDetail')).toContainText(trial.name)
  await expect(page.locator('#wikiDetail')).toContainText('动力黏度')
  expect(errors).toEqual([])
})
