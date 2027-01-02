import { createGame } from '@/core/state'
import { applyCandidate } from '@/persistence/apply'
import { restoreJson } from '@/persistence/json/restore'
import { stepSimulation } from '@/simulation/step'
import { atLevel } from '@/world/space/levels'
import { buildingAt, cellId, heightOf } from '@/world/space/geometry'
import { test, expect } from '@playwright/test'
import { emptySite, site, loadCode, loadArchive, exportCode, savedSpace as readSpace } from './site'
import { committed, openEmptyFactory, menuAction, offlineURL } from './game'

type Liquids = [number, [Record<string, number>, number][]][]
const total = (cells: Liquids) =>
  cells.reduce(
    (sum, [, layers]) => sum + layers.reduce((v, [f]) => v + Object.values(f).reduce((a, b) => a + b, 0), 0),
    0,
  )
test.use({ actionTimeout: 9000 })
if (process.env.ZUX_RECORD) {
  test.use({
    video: {
      mode: 'on',
      size: process.env.ZUX_RECORD === 'phone' ? { width: 376, height: 668 } : { width: 1280, height: 800 },
    },
    trace: 'off',
  })
} else {
  // Trace settings change the Playwright worker and must be file-scoped.
  // Keep action snapshots without a second capture of long-running flow.
  test.use({ trace: { mode: 'retain-on-failure', screenshots: false, snapshots: true } })
}

test('三个独立工序建造 66 面容器，按实际用量计费，共享面只付一次', async ({ page }) => {
  test.setTimeout(75000)
  const errors = await emptySite(page, false)
  const { pan, layer, level, hit } = site(page)
  await pan()
  await layer('floor', 0, 0, 2, 2)
  expect((await readSpace(page)).space?.panels).toHaveLength(9)
  await layer('rim', 0, 0, 2, 2, { layers: 4 })
  expect((await readSpace(page)).space?.panels).toHaveLength(57)
  await level(3)
  await layer('roof', 0, 0, 2, 2, { z: 3 })
  const built = await readSpace(page)
  expect(built.coins).toBe(250 - 66 * 2)
  expect(built.space?.panels).toHaveLength(66)
  await hit('#zCancel')
  expect((await readSpace(page)).coins).toBe(250 - 57 * 2)
  expect(errors).toEqual([])
})
test('网页与断网单文件双向导入历史工厂', async ({ page, context }) => {
  const errors = await openEmptyFactory(page)
  const old = await exportCode(page)
  const initial = await readSpace(page)
  await loadArchive(page, 'z-boiler')
  const web = await exportCode(page)
  const installed = await readSpace(page)
  expect(installed.space?.levels).toHaveLength(2)
  await context.setOffline(true)
  await page.goto(offlineURL)
  await page.locator('#btnPause').click()
  await loadCode(page, old)
  expect(await readSpace(page)).toEqual(initial)
  const oldOffline = await exportCode(page)
  await loadCode(page, web)
  expect(await readSpace(page)).toEqual(installed)
  const newest = await exportCode(page)
  await context.setOffline(false)
  await page.goto('/')
  await page.locator('#btnPause').click()
  await loadCode(page, oldOffline)
  expect(await readSpace(page)).toEqual(initial)
  await loadCode(page, newest)
  expect(await readSpace(page)).toEqual(installed)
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
  test.describe('物质测量 ' + width + ' × ' + height, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('MAT-7 选料、三相投料、孔高、堵塞、剖面、网页与单文件互导', async ({ page, context }, info) => {
      test.setTimeout(115000)
      const errors = await emptySite(page)
      const { pan, layer, hit, level, edge, probe, menu, fit, pour } = site(page, touch)
      await pan()
      await layer('floor')
      await layer('rim')
      await layer('roof')
      await fit(0, 0, 1, 'outlet', 100, 3, 2)
      await pour(0, 0, 250, trial.liquid, 28, trial.name)
      await pour(0, 0, 40, trial.gas, 85, trial.name)
      await pour(0, 0, 50, 'solid:' + trial.liquid, -125, trial.name)
      const snapshot = await readSpace(page)
      expect(snapshot.space!.panels[0]!.cell).toBe(20 * 48 + 14)
      expect(snapshot.space!.liquids.map((x) => x[0])).toContain(20 * 48 + 14)
      expect(snapshot.space!.liquids.find(([id]) => id === 20 * 48 + 14)?.[1][0]).toEqual([
        { [trial.liquid]: 250 },
        28,
      ])
      expect(snapshot.space!.deposits[0]![1][trial.liquid]).toBeGreaterThan(0)
      await menu('section')
      await expect(page.locator('#zSlice')).toBeVisible()
      await level(1)
      await level(0)
      await hit('#zConfirm')
      await edge(0, 0, 1)
      await probe()
      const read = page.locator('#zReading')
      for (const msg of [trial.name, '畅通截面 0%', '250 L', '28 °C']) await expect(read).toContainText(msg)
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
      await hit('#zCancel')
      const web = await exportCode(page)
      await context.setOffline(true)
      await page.goto(offlineURL)
      await hit('#btnPause')
      await loadCode(page, web)
      expect(await readSpace(page)).toEqual(snapshot)
      const exported = await exportCode(page)
      await context.setOffline(false)
      await page.goto('/')
      await hit('#btnPause')
      await loadCode(page, exported)
      expect(await readSpace(page)).toEqual(snapshot)
      await hit('#btnPause')
      await expect(page.locator('#pauseBanner')).not.toHaveClass(/show/)
      await page.waitForFunction(() => document.querySelector('#gameCanvas') !== null)
      await hit('#btnPause')
      expect(errors).toEqual([])
    })
  })
}
async function install(b: ReturnType<typeof site>, group: string, key: string, x: number, y: number) {
  await b.hit('#allTools')
  await b.hit('[data-cat="' + group + '"]')
  await b.hit('[data-tool="' + key + '"]:visible')
  await b.mark(x, y)
}
async function terminal(b: ReturnType<typeof site>, x: number, y: number, withSolar = true) {
  await b.hit('#favorites [data-tool=terminal]')
  await b.mark(x, y)
  if (withSolar) {
    await b.hit('#favorites [data-tool=solar]')
    await b.mark(x + 1, y)
  }
}

test('MAT-7 玩家从空场跨层供液，泵、管道和排放回收', async ({ page }) => {
  test.setTimeout(95000)
  const errors = await emptySite(page)
  page.on('dialog', (d) => d.accept())
  const b = site(page)
  const { pan, layer, level, hit, probe, fit, pour, mark, close } = b
  await pan()
  await layer('floor')
  await layer('rim', 0, 0, 0, 0, { layers: 2 })
  await fit(0, 0, 1, 'pipe')
  await level(1)
  await layer('roof', 0, 0, 0, 0, { z: 1 })
  await pour(0, 0, 40, trial.liquid)
  await level(0)
  await probe()
  const read = page.locator('#zReading')
  await hit('#btnPause')
  await expect(read.locator('.z-stratum').first()).toContainText(trial.name)
  await hit('#btnPause')
  await close()
  await install(b, 'prod', 'pump', 0, 0)
  await install(b, 'fluid', 'pipe', 1, 0)
  await terminal(b, 0, 1)
  await hit('[data-cat=pan]')
  await mark(1, 0)
  await hit('#deviceSite')
  await hit('#btnPause')
  await expect(page.locator('#zDrain')).toBeVisible({ timeout: 14000 })
  await hit('#btnPause')
  await hit('#zDrain')
  await expect(read.locator('.z-stratum')).toContainText(trial.name)
  await hit('#zBalance summary')
  await expect(page.locator('#zBalance')).toContainText('出料　' + trial.name)
  await close()
  await menuAction(page, 'btnRecipes')
  await hit('#guideTabs [data-tab=wiki]')
  await page.locator('#wikiSearch').fill(trial.liquid)
  await hit('[data-wid="fl_' + trial.liquid + '"]')
  await expect(page.locator('#wikiDetail')).toContainText(trial.name)
  await expect(page.locator('#wikiDetail')).toContainText('动力黏度')
  expect(errors).toEqual([])
})

test('空白场手挖两层缺角水池，逐列计量注水', async ({ page }) => {
  test.setTimeout(100000)
  const errors = await emptySite(page)
  const { pan, layer, level, pour, probe } = site(page)
  await pan()
  await layer('dig', 0, 0, 2, 0, { layers: 2 })
  await layer('dig', 0, 1, 1, 0, { layers: 2 })
  expect((await readSpace(page)).space?.changed).toHaveLength(10)
  const shape = [
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 1],
    [1, 1],
  ] as const
  for (const z of [-2, -1]) {
    await level(z)
    for (const [x, y] of shape) await pour(x, y, z === -2 ? 1000 : 500)
  }
  await probe()
  await expect(page.locator('#zReading')).toContainText('7,500 / 10,000 L')
  await expect(page.locator('#zReading')).toContainText('1.5 格')
  expect(errors).toEqual([])
})
for (const [width, height] of [
  [375, 667],
  [1280, 800],
] as const) {
  const touch = width === 375
  test.describe('现场组装 ' + width, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('A · 地表挖池、开渠引水、封沟抽低、复通水源', async ({ page }, info) => {
      test.setTimeout(360000)
      const errors = await emptySite(page, false, 100, true)
      const b = site(page, touch)
      const { pan, hit, layer, mark, drag, confirm, menu, close, edge } = b
      const shot = async (name: string) => {
        if (process.env.ZUX_RECORD) await page.screenshot({ path: info.outputPath(name + '.png') })
      }
      await pan(26, 32)
      await layer('dig', -1, -2, 3, 2, { layers: 2 })
      await expect(page.locator('#zLevel')).toHaveText('地貌')
      expect((await readSpace(page)).coins).toBe(326)
      await shot('pit')
      await b.params()
      await b.field('zLayers', 1)
      await hit('#zParameter')
      await drag(0, 1, 0, 1)
      await expect(page.locator('#zStatus')).toBeHidden()
      await expect(page.locator('#zConfirm')).toHaveText('挖掘 $2')
      await shot('channel')
      await confirm()
      expect((await readSpace(page)).coins).toBe(324)
      await close()
      await mark(2, -2)
      await hit('#btnSpeed')
      await hit('#btnPause')
      await expect(page.locator('#zLocation')).toContainText(/深 1\.[2-9]/, { timeout: 160000 })
      await hit('#btnPause')
      await shot('water')
      await mark(0, 1)
      await hit('#zConfirm')
      await expect(page.locator('#zSlice')).toBeVisible()
      await shot('section')
      await hit('#zConfirm')
      await b.layer('wall', 0, 1 - 0.41, 0, 0, { z: -1 })
      const built = (await readSpace(page)).space!
      expect(built.panels).toContainEqual(expect.objectContaining({ cell: cellId(26, 33, -1), dir: 0 }))
      await close()
      await install(b, 'storage', 'tank', 3, -2)
      await install(b, 'prod', 'pump', 2, -2)
      await terminal(b, 2, -3)
      await hit('[data-cat=pan]')
      await mark(2, -2)
      await expect(page.locator('#inspName')).toHaveText('液体泵')
      await hit('#btnPause')
      await expect(page.locator('#inspRate')).toContainText(/[1-9][0-9]* L\/分/, { timeout: 18000 })
      // A recovering inlet may gulp intermittently. Require consecutive
      // dry strokes, not an instantaneous zero rounded by the flow gauge.
      let dry = 0
      await expect
        .poll(
          async () => {
            const zero = (await page.locator('#inspRate').innerText()) === '0 L/分'
            const lost = (await page.locator('#inspStateTag').innerText()) === '取液口缺液'
            dry = zero && lost ? dry + 1 : 0
            return dry
          },
          { timeout: 110000, intervals: [500, 600, 700] },
        )
        .toBeGreaterThanOrEqual(3)
      await hit('#btnPause')
      const stopped = (await readSpace(page)).space!
      const atIntake = total(stopped.liquids.filter(([id]) => id === cellId(28, 30, -1)))
      expect(atIntake).toBeLessThanOrEqual(10.2)
      expect(atIntake).toBeGreaterThan(0)
      await shot('dry')
      await hit('#inspClose')
      await edge(0, 1, 0)
      await menu('remove')
      await confirm()
      await close()
      await mark(2, -2)
      await hit('#btnPause')
      await expect(page.locator('#inspRate')).toContainText(/[1-9][0-9]* L\/分/, { timeout: 55000 })
      await hit('#btnPause')
      await shot('refill')
      expect(errors).toEqual([])
    })
    test('B · 手铺 66 面接河泵，密闭进水至一半、开阀泄压、拆板补漏', async ({ page }, info) => {
      test.setTimeout(610000)
      await page.clock.install()
      const errors = await emptySite(page, false, 100, true)
      const b = site(page, touch)
      const { pan, layer, level, fit, probe, hit, mark, menu, edge, confirm, close } = b
      const gauge = page.locator('#zReading')
      const pressure = gauge.locator('.z-stats strong').first()
      const stock = gauge.locator('.z-stats strong').nth(2)
      await pan(25, 33)
      await layer('floor', -1, -2, 2, 2)
      await layer('rim', -1, -2, 2, 2, { layers: 4 })
      await level(3)
      await layer('roof', -1, -2, 2, 2, { z: 3 })
      await fit(0, -1, 4, 'valve', 0)
      await level(0)
      await fit(0, 0, 2, 'inlet', 100)
      await close()
      await hit('#allTools')
      await hit('[data-cat=prod]')
      await hit('[data-tool=pump]:visible')
      for (let i = 0; i < 3; i++) await hit('#btnQuickRotate')
      await expect(page.locator('#dirChip')).toHaveText('↑')
      await mark(0, 2)
      await install(b, 'fluid', 'pipe', 0, 1)
      await terminal(b, -2, 1)
      const snapshot = await readSpace(page)
      expect(snapshot.space?.panels).toHaveLength(66)
      expect(total(snapshot.space!.liquids.filter(([id]) => heightOf(id) >= 0))).toBe(0)
      expect(snapshot.coins).toBe(80)
      await hit('[data-cat=pan]')
      await level(3)
      await mark(0, -1)
      await probe()
      await expect(gauge).toContainText('0 / 3,600 L')
      await expect(pressure).toContainText(/1\.013\d? bar/)
      // A continuously supplied inlet can pass the half-full window
      // between two Playwright polls. Advance one rendered frame at a
      // time. The game caps each at 100 ms (at most 8 L at this inlet),
      // and 300 ms on the browser clock refreshes the 240 ms gauge.
      await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000))
      await hit('#btnPause')
      for (let i = 0; i < 600; i++) {
        await page.clock.fastForward(300)
        const liters = Number((await stock.innerText()).split('/')[0]!.replaceAll(',', '').trim())
        if (liters >= 1797) break
      }
      await hit('#btnPause')
      await page.clock.resume()
      await expect(stock).toHaveText(/^1,(79[7-9]|80\d)(?:\.\d+)? \/ 3,600 L$/)
      await expect(pressure).toContainText(/2\.0[12]\d.*bar/)
      await expect(gauge).toContainText(/1,(79[7-9]|80\d)(?:\.\d+)? \/ 3,600 L/)
      if (process.env.ZUX_RECORD) {
        console.log(JSON.stringify({ width, halfFull: (await gauge.innerText()).split('气相空间')[0] }))
        await page.screenshot({ path: info.outputPath('pressure.png') })
      }
      // Close the low inlet, release pressure at the roof, and verify
      // inventory before and after venting. Re-open the inlet at ambient pressure.
      await close()
      await level(0)
      await fit(0, 0, 2, 'inlet', 0)
      const aboveGround = async () =>
        total((await readSpace(page)).space!.liquids.filter(([id]) => heightOf(id) >= 0))
      const half = await aboveGround()
      expect(half).toBeGreaterThan(1796)
      expect(half).toBeLessThan(1810)
      await level(3)
      await fit(0, -1, 4, 'valve', 100)
      await probe()
      await hit('#btnPause')
      await expect(pressure).toContainText(/1\.01\d.*bar/, { timeout: 270000 })
      await hit('#btnPause')
      await close()
      await level(0)
      await fit(0, 0, 2, 'inlet', 100)
      expect(await aboveGround()).toBeCloseTo(half, 2)
      await level(3)
      await mark(0, -1)
      await probe()
      await hit('#btnPause')
      await expect(stock).toContainText(/1,9\d\d(?:\.\d+)? \/ 3,600 L/, { timeout: 70000 })
      await hit('#btnPause')
      if (process.env.ZUX_RECORD) await page.screenshot({ path: info.outputPath('vented.png') })
      await close()
      await level(0)
      await fit(0, 0, 2, 'inlet', 0)
      await level(1)
      await edge(1, -1, 1)
      await menu('remove')
      await expect(page.locator('#zStatus')).toContainText('可能泄液')
      await confirm()
      expect((await readSpace(page)).space?.panels).toHaveLength(65)
      await hit('#btnPause')
      await mark(2, -1)
      await expect(page.locator('#zLocation')).toContainText('深', { timeout: 15000 })
      await hit('#btnPause')
      if (process.env.ZUX_RECORD) await page.screenshot({ path: info.outputPath('leak.png') })
      await b.layer('wall', 1.4, -1)
      const repaired = (await readSpace(page)).space!
      expect(repaired.panels).toHaveLength(66)
      expect(repaired.liquids.some(([id]) => id === cellId(27, 32, 1) || id === cellId(27, 32, 0))).toBe(true)
      expect(errors).toEqual([])
    })
    test('C · 从冷态手建铜底锅炉，接通供水、供热、轮机、泄压与独立负载', async ({ page }, info) => {
      test.setTimeout(420000)
      const errors = await emptySite(page, false, 1000, true, 600)
      const b = site(page, touch)
      const { pan, layer, fit, level, mark, hit, close, probe, edge } = b
      // Keep one bank between the river and the heater trench. The entire
      // cold network starts empty. Only a powered shore pump can supply it.
      await pan(21, 33)
      await layer('dig', 0, 0, 2, 0)
      // Leave room underneath for the heater. Ground the rim on the banks
      // first so the suspended copper floor shares an anchored edge.
      await layer('rim', 0, 0, 0, 0, { material: 'insulated', z: 0, layers: 3 })
      await layer('floor', 0, 0, 0, 0, { z: 0, material: 'copper' })
      await fit(0, 0, 5, 'heat')
      await fit(0, 0, 3, 'inlet', 0.65)
      await level(2)
      await layer('roof', 0, 0, 0, 0, { z: 2, material: 'insulated' })
      await fit(0, 0, 4, 'valve', 0)
      await layer('floor', 1, 0, 1, 0)
      await layer('floor', 0, 1, 2, 0)
      await fit(0, 0, 1, 'outlet', 55)
      await level(0)
      await close()
      await install(b, 'prod', 'pump', -2, 1)
      await install(b, 'fluid', 'pipe', -1, 1)
      await mark(-1, 0)
      await terminal(b, -3, 0)
      if (process.env.ZUX_RECORD) await page.screenshot({ path: info.outputPath('supply.png') })
      await level(-1)
      await install(b, 'craft', 'smelter', 0, 0)
      await terminal(b, 1, 0)
      await hit('[data-cat=pan]')
      await mark()
      await hit('#params')
      const heat = page.locator('input[type=number][aria-label="设定温度"]')
      await heat.fill('430')
      await heat.blur()
      await hit('#inspClose')
      await level(2)
      await install(b, 'power', 'turbine', 1, 0)
      await install(b, 'fluid', 'vent', 2, 0)
      await terminal(b, 0, 1, false)
      await install(b, 'prod', 'intake', 1, 1)
      await install(b, 'fluid', 'vent', 2, 1)
      const snap = (await readSpace(page)).space!
      expect(snap.levels.map((p) => p.z).sort()).toEqual([-1, 2])
      expect(snap.panels.find((p) => p.fitting === 'inlet')?.opening).toBeCloseTo(0.0065, 7)
      expect(snap.panels.find((p) => p.fitting === 'outlet')?.opening).toBe(0.55)
      expect(snap.panels.filter((p) => p.fitting === 'heat')).toHaveLength(1)
      expect(snap.panels.filter((p) => p.fitting === 'valve')).toHaveLength(1)
      expect(total(snap.liquids.filter(([id]) => heightOf(id) >= 0))).toBe(0)
      expect(
        snap.levels
          .find((p) => p.z === 2)
          ?.buildings.map((b) => b.t)
          .sort(),
      ).toEqual(['intake', 'terminal', 'turbine', 'vent', 'vent'])
      await hit('[data-cat=pan]')
      await edge(0, 0, 1)
      await probe()
      if (process.env.ZUX_RECORD) await page.screenshot({ path: info.outputPath('cold.png') })
      const cold = await committed(page).evaluate(() => localStorage.getItem('pocket_factory_v1')!)
      await hit('#btnPause')
      await expect(page.locator('#zReading')).toContainText(/蒸汽 [1-9][0-9,.]+ SL\/s/, { timeout: 55000 })
      await hit('#btnPause')
      if (process.env.ZUX_RECORD) {
        test.setTimeout(540000)
        await page.screenshot({ path: info.outputPath('steam.png') })
        // Record the independent turbine network coming on line. The
        // fixed-step replay below measures sustained delivery separately.
        await hit('#btnSpeed')
        await hit('#btnPause')
        await expect(page.locator('#powerDisplay')).toHaveText(/^[1-9]\d[.\d]* \/ 10\s*kW$/, {
          timeout: 210000,
        })
        await hit('#btnPause')
        await page.screenshot({ path: info.outputPath('power.png') })
      }
      await page.close()
      // Replay the actual, hand-built save at a fixed step so a slow browser
      // cannot mask a momentary outage in the 30-second load test.
      await info.attach('cold.json', { body: cold, contentType: 'application/json' })
      const g = createGame({ random: () => 0.5 })
      applyCandidate(g, restoreJson(cold))
      expect(g.runtime.creativeMode).toBe(false)
      expect(g.world.space.ledger.pipeIn).toBe(0)
      expect(g.economy.coins).toBeGreaterThan(0)
      expect(g.economy.coins).toBeLessThan(600)
      for (let t = 0; t < 54 * 30; t++) stepSimulation(g, 1 / 30)
      expect(g.world.space.ledger.pipeIn).toBeGreaterThan(20)
      expect(g.world.space.ledger.pipeOut).toBeGreaterThanOrEqual(g.world.space.ledger.pipeIn)
      const turbine = buildingAt(g.world, cellId(22, 33, 2))
      const load = buildingAt(g.world, cellId(22, 34, 2))
      const tail = buildingAt(g.world, cellId(23, 33, 2))
      if (turbine?.type !== 'turbine' || load?.type !== 'intake' || tail?.type !== 'vent')
        throw Error('未接好负载')
      const pump = buildingAt(g.world, cellId(19, 34, 0))
      const heater = buildingAt(g.world, cellId(21, 33, -1))
      if (pump?.type !== 'pump' || heater?.type !== 'smelter') throw Error('缺少独立供水与热源')
      let minLoad = 1,
        minExhaust = Infinity,
        minGeneration = Infinity,
        minSupply = Infinity,
        generation = 0,
        delivered = 0,
        pumpKW = 0,
        heaterKW = 0
      for (let t = 0; t < 30 * 30; t++) {
        stepSimulation(g, 1 / 30)
        minLoad = Math.min(minLoad, load.powerRatio, load.actualRpm / 1200)
        minExhaust = Math.min(minExhaust, (tail.dischargedSL ?? 0) * 30)
        minGeneration = Math.min(minGeneration, turbine.genKW)
        minSupply = Math.min(minSupply, 10 * load.powerRatio)
        generation += turbine.genKW / 900
        delivered += (10 * load.powerRatio) / 900
        pumpKW += (15 * pump.powerRatio) / 900
        heaterKW += (20 * heater.powerRatio) / 900
      }
      if (process.env.ZUX_RECORD)
        console.log(
          JSON.stringify({
            width,
            loadSeconds: 30,
            minGeneration,
            minSupply,
            minExhaust,
            generation,
            delivered,
            pumpKW,
            heaterKW,
          }),
        )
      expect(minLoad).toBeGreaterThan(0.9)
      expect(minSupply).toBeCloseTo(10, 5)
      expect(minExhaust).toBeGreaterThan(100)
      expect(atLevel(g, 2).world.powerState.networks[0]?.supply).toBe(turbine.genKW)
      expect([2, 0, -1].map((z) => atLevel(g, z).world.powerState.totalDemand)).toEqual([10, 15, 20])
      expect(errors).toEqual([])
    })
  })
}
for (const [width, height] of [
  [320, 568],
  [375, 667],
  [568, 320],
  [667, 375],
  [1280, 800],
] as const) {
  const touch = width !== 1280
  test.describe('历史工厂 ' + width, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('空气切层、跨层排放定位与监测退出', async ({ page }) => {
      test.setTimeout(66000)
      const errors = await openEmptyFactory(page, width === 667)
      const { pan, level, hit, probe, edge, close } = site(page, touch)
      await loadArchive(page, 'z-running')
      await pan()
      await level(2)
      await edge(0, 0, 1)
      await probe()
      await expect(page.locator('#zReading')).toContainText('55%')
      expect(Math.round((await readSpace(page)).space!.elapsed)).toBe(77)
      await close()
      await level(0)
      await hit('#btnPause')
      await menuAction(page, 'btnAirView')
      await hit('[data-air=flow]')
      for (const z of [1, -1, 0]) {
        await level(z)
        await expect(page.locator('#airPlace')).toContainText('Z' + (z === 1 ? '+1' : z))
      }
      await hit('#airFind')
      await expect(page.locator('#airPlace')).toContainText('Z+2 排气口')
      await hit('#airMore')
      await expect(page.locator('#airFlow')).toContainText(/[上下]行/)
      await hit('#airClose')
      await page.keyboard.press('z')
      await probe()
      await expect(page.locator('#zReading [data-plane="2"]')).toContainText('/ 10 kW')
      expect(errors).toEqual([])
    })

    test('历史水池、带压储罐、阀门预警、锅炉支路和物质存档恢复', async ({ page }) => {
      test.setTimeout(150000)
      const errors = await openEmptyFactory(page, width === 667)
      const { pan, level, hit, probe, edge, pour, mark, field, confirm } = site(page, touch)
      const old = await exportCode(page)
      const initial = await readSpace(page)
      const read = page.locator('#zReading')
      await loadArchive(page, 'z-pool')
      await pan()
      await level(-1)
      await mark()
      await probe()
      await expect(read).toContainText('7,500 / 10,000 L')
      await expect(read).toContainText('1.5 格')
      const pond = (await readSpace(page)).space!
      await hit('#zTarget')
      await pour(0, 0, 75)
      expect(total((await readSpace(page)).space!.liquids) - total(pond.liquids)).toBeCloseTo(75)
      await loadArchive(page, 'z-tank')
      await pan(15, 21)
      await level(3)
      await mark()
      await probe()
      await expect(read).toContainText('开孔阀')
      await expect(read).toContainText('2.026')
      const before = await readSpace(page)
      await hit('#zConfirm')
      await field('zOpening', 100)
      await expect(page.locator('#zStatus')).toContainText('泄压 2.03 bar')
      await confirm()
      const valve = async () => (await readSpace(page)).space!.panels.find((p) => p.fitting === 'valve')
      expect((await valve())?.opening).toBe(1)
      await hit('#zCancel')
      expect((await valve())?.opening).toBe(0)
      expect((await readSpace(page)).space!.liquids).toEqual(before.space!.liquids)
      if (width === 375 || width === 1280) {
        await probe()
        const outlet = read.locator('[data-go]').filter({ hasText: '出料口' }).first()
        if (touch) await outlet.tap()
        else await outlet.click()
        await expect(page.locator('#zLevel')).toHaveText('Z0')
        await probe()
        await expect(read).toContainText('孔位绝压 2.218 bar')
        await hit('#zConfirm')
        await field('zOpening', 100)
        await expect(page.locator('#zStatus')).toContainText('泄压 2.22 bar · 可能泄液')
        await hit('#zCancel')
        expect((await readSpace(page)).space!.liquids).toEqual(before.space!.liquids)
      }
      await loadArchive(page, 'z-boiler')
      await pan()
      await level(2)
      await edge(0, 0, 1)
      await probe()
      await expect(read).toContainText('出料口')
      await expect(read).toContainText('55%')
      await expect(read.locator('[data-plane="-1"]')).toContainText('25 / 20 kW')
      await expect(read.locator('[data-plane="0"]')).toContainText('25 / 15 kW')
      await expect(read.locator('[data-plane="2"]')).toContainText('0 / 10 kW')
      const snapshot = await readSpace(page)
      expect(snapshot.space!.levels.map((p) => p.z).sort()).toEqual([-1, 2])
      await hit('#zConfirm')
      await page.locator('#zOpening').fill('22.5')
      await hit('#zHeight')
      await expect(page.locator('#zHeight')).toBeFocused()
      await field('zHeight', 41)
      await confirm()
      const socket = (await readSpace(page)).space!.panels.find((p) => p.fitting === 'outlet')
      expect(socket).toMatchObject({ opening: 0.225, height: 0.41 })
      await hit('#zCancel')
      expect((await readSpace(page)).space!.panels).toEqual(snapshot.space!.panels)
      await probe()
      await hit('[data-plane="-1"]')
      await expect(page.locator('#zHome')).toHaveAttribute('data-level', '-1')
      await probe()
      await expect(page.locator('#zDevice')).toBeVisible()
      for (const [name, key, volume] of [
        ['mat-layers', 'hexadecane', 300],
        ['mat-distil', 'ch3oh', (90 * 32.04) / 792],
        ['mat-casting', 'molten_lead', 5],
        ['mat-salt', 'feso4', 6],
      ] as const) {
        await loadArchive(page, name)
        const entries = (await readSpace(page)).space!.liquids
        expect(entries.flatMap(([, ls]) => ls).reduce((n, [f]) => n + (f[key] ?? 0), 0)).toBeCloseTo(
          volume,
          2,
        )
      }
      await loadCode(page, old)
      expect(await readSpace(page)).toEqual(initial)
      expect(errors).toEqual([])
    })
  })
}
