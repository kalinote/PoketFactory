import { expect, test, type Page } from '@playwright/test'
import { serializeGame } from '@/persistence/json/serialize'
import { encodeSaveString } from '@/persistence/codec/encode'
import { bindProbe } from '@/simulation/fluid/probes'
import { stepHydraulics } from '@/simulation/hydraulics/solve'
import { startStudy } from '@/progression/engineering'
import { panelAt, siteOf } from '@/world/space/geometry'
import { charge, pipeAt, siphon } from '../integration/hyd-helpers'
import { at, build, place } from '../../scripts/z-labs'
import { metricSite } from '../../scripts/metric-sites'
import { committed, openEmptyFactory, menuAction } from './game'
import { exportCode, loadCode, savedSpace, site } from './site'

test.use({ actionTimeout: 11000, trace: { mode: 'retain-on-failure', screenshots: false, snapshots: true } })
const shot = async (page: Page, name: string) => {
  if (process.env.HYD_SHOTS)
    await page.screenshot({ path: process.env.HYD_SHOTS + '/' + name + page.viewportSize()!.width + '.png' })
}
const button = (p: Page, name: string) => p.locator('#signalDock').getByRole('button', { name, exact: true })
async function fitScreen(page: Page, sel: string) {
  const result = await page.locator(sel).evaluate((e) => {
    const b = e.getBoundingClientRect()
    return {
      left: b.left >= -0.1,
      right: b.right <= innerWidth + 0.1,
      top: b.top >= -0.1,
      bottom: b.bottom <= innerHeight + 0.1,
      width: e.scrollWidth <= e.clientWidth + 1,
    }
  })
  expect(result, sel).toEqual({ left: true, right: true, top: true, bottom: true, width: true })
}
async function normalFactory(page: Page) {
  const g = metricSite()
  g.runtime.creativeMode = false
  g.economy.coins = 250
  await page.addInitScript(
    (raw) => localStorage.setItem('pocket_factory_v1', raw),
    JSON.stringify(serializeGame(g)),
  )
  return openEmptyFactory(page)
}
for (const [width, height] of [
  [320, 568],
  [375, 667],
  [568, 320],
  [1280, 800],
] as const) {
  const touch = width < 1000
  test.describe('水工 ' + width, () => {
    test.use({ viewport: { width, height }, isMobile: touch, hasTouch: touch })
    test('H10 普通地图手建闸门，跨层接线、接管、测点失效、重新接线与工程追踪', async ({ page }) => {
      test.setTimeout(155000)
      const errors = await normalFactory(page)
      const b = site(page, touch)
      const { pan, hit, layer, close, mark, edge, fit, level } = b
      const dock = page.locator('#signalDock')
      const flow = page.locator('#zFlow')
      const gate = page.locator('#gateLift')
      const wire = () => hit('#zFlow button')
      const pick = () => hit('#signalDock .map-pick')
      const confirm = () => hit('#signalDock .wire-confirm')
      const guides = async () => {
        if (await page.locator('#structureHelp').isVisible()) return hit('#structureHelp')
        await menuAction(page, 'btnRecipes')
        await hit('#readStructures')
      }
      const before = await savedSpace(page)
      await guides()
      await hit('#waterIndex')
      await hit('[data-article="8"]')
      await shot(page, 'guides')
      await hit('#closeRecipes')
      expect(await savedSpace(page)).toEqual(before)
      await pan()
      await layer('dig', 1, 0)
      await layer('rim')
      await fit(0, 0, 1, 'valve', 50, 0, 10)
      await close()
      await hit('#favorites [data-tool=terminal]')
      await mark(0, -1)
      await hit('#favorites [data-tool=solar]')
      await shot(page, 'build')
      await mark(-1, -1)
      await shot(page, 'power')
      await hit('[data-cat=pan]')
      await edge(0, 0, 1)
      await expect(gate).toHaveValue('50')
      await expect(flow).toContainText('浸液')
      await expect(flow).toContainText('绝压')
      await shot(page, 'gate')
      await fitScreen(page, '#zFlow')
      await gate.fill('47')
      await expect(flow.locator('output')).toHaveText('47%')
      const manual = await savedSpace(page)
      expect(manual.space?.panels.find((p) => p.fitting === 'valve')?.opening).toBeCloseTo(0.47, 5)
      await wire()
      await shot(page, 'wire')
      await fitScreen(page, '#signalDock')
      await fitScreen(page, '.wire-editor')
      await pick()
      await level(-1)
      if (touch) await button(page, '返回').tap()
      else await page.mouse.click(500, 300, { button: 'right' })
      await expect(dock.locator('.wire-editor')).toBeVisible()
      if (touch) await button(page, '关闭选点').tap()
      else await page.keyboard.press('Escape')
      await expect(dock).toBeHidden()
      await expect(gate).toHaveValue('47')
      expect(await savedSpace(page)).toEqual(manual)
      await wire()
      await pick()
      await level(-1)
      await shot(page, 'pick')
      await mark(1, 0)
      await expect(page.getByLabel('监测位置')).toHaveValue('0')
      await expect(dock.locator('output')).toContainText('0 m')
      const signal = page.getByLabel('信号', { exact: true })
      await signal.selectOption('liquidFlow')
      await page.getByLabel('测量面').selectOption('3')
      await page.getByLabel('流量采样').selectOption('on')
      await expect(dock.locator('output')).toContainText('L/s')
      await signal.selectOption('depth')
      await page.getByLabel('下限').fill('0.2')
      await page.getByLabel('上限').fill('0.7')
      await hit('#signalDock summary')
      await page.getByLabel('失电或失联开度 (%)').fill('25')
      await page.getByLabel('越限延时 (秒)').fill('0.5')
      await expect(page.locator('#zRail')).toBeHidden()
      await expect(dock.locator('details')).toContainText('失效后移至 25%')
      await shot(page, 'wiring')
      await confirm()
      await expect(gate).toBeDisabled()
      await expect(flow).toContainText('关闸')
      const setup = await savedSpace(page)
      expect(setup.space?.panels.find((p) => p.fitting === 'valve')).toMatchObject({
        control: {
          probe: { kind: 'cell', z: -1 },
          x: 15,
          y: 20,
          signal: 'depth',
          delay: 0.5,
          failOpen: 0.25,
        },
      })
      await wire()
      await button(page, '手动接管').click()
      await expect(gate).toBeEnabled()
      await gate.fill('68')
      await wire()
      await button(page, '恢复自动').click()
      await expect(gate).toBeDisabled()
      await close()
      await layer('fill', 1, 0)
      await close()
      await edge(0, 0, 1)
      await expect(flow).toContainText('测点已失效')
      await expect(flow.locator('[data-act=wire]')).toHaveText('检查测点')
      await expect(page.locator('#powerDisplay')).toContainText('100W')
      expect(await page.locator('#coinDisplay').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(
        true,
      )
      await hit('#btnPause')
      await expect(gate).toHaveValue('25', { timeout: 28000 })
      await hit('#btnPause')
      await shot(page, 'fault')
      await wire()
      await pick()
      await mark(1, 0)
      await confirm()
      await expect(flow).not.toContainText('测点已失效')
      await close()
      await guides()
      await hit('[data-article="9"]')
      await hit('#trackProject')
      await mark(1, 0)
      await confirm()
      await expect(page.locator('#engineeringCard')).toBeVisible()
      await shot(page, 'project')
      await hit('#engineeringCard')
      await expect(dock).toContainText('自流')
      await fitScreen(page, '#signalDock')
      await shot(page, 'inspect')
      await button(page, '取消追踪').click()
      await expect(page.locator('#engineeringCard')).toBeHidden()
      expect(errors).toEqual([])
    })
  })
}

function factoryWithCrest() {
  const { g, ids } = siphon(metricSite())
  for (const id of ids) charge(g, id)
  const crest = at(2, 0, 1)
  const point = { ...siteOf(crest), kind: 'device' as const, face: 1 as const }
  build(g, [
    {
      action: 'panel',
      cell: at(3, 1),
      dir: 1,
      fitting: 'valve',
      height: 0.5,
      span: 1,
      opening: 0.5,
      material: 'iron',
    },
  ])
  panelAt(g.world.space, at(3, 1), 1)!.control = {
    probe: bindProbe(g, point),
    x: point.x,
    y: point.y,
    signal: 'liquidFlow',
    low: 2,
    high: 100,
    running: true,
    above: true,
    failOpen: 0.25,
    delay: 2,
    latch: true,
    changes: 3,
  }
  g.runtime.creativeMode = false
  g.economy.coins = 250
  stepHydraulics(g, 1 / 30)
  return { g, crest }
}

test('H9 半开闸、跨层测点、虹吸和积气在网页与断网单文件间往返十轮', async ({ page, browser }) => {
  test.setTimeout(360000)
  const errors = await openEmptyFactory(page)
  const offline = await browser.newPage()
  const state = (p: Page) =>
    committed(p).evaluate(() => {
      const { coins, buildings, space, studies } = JSON.parse(localStorage.getItem('pocket_factory_v1')!)
      return { coins, buildings, space, studies }
    })
  try {
    const issues = await openEmptyFactory(offline, true)
    const { g, crest } = factoryWithCrest()
    startStudy(g, 'gravity', [at(4)])
    expect(pipeAt(g, crest).head?.filled).toBe(true)
    for (const broken of [false, true]) {
      if (broken) {
        g.runtime.creativeMode = true
        place(g, 2, -1, 1, 'vent')
        g.runtime.creativeMode = false
        stepHydraulics(g, 1 / 30)
        expect(pipeAt(g, crest).head?.filled).toBe(false)
      }
      await loadCode(page, await encodeSaveString(g))
      const initial = await state(page)
      expect(initial.space.panels).toContainEqual(
        expect.objectContaining({
          fitting: 'valve',
          opening: 0.5,
          control: expect.objectContaining({ probe: expect.objectContaining({ z: 1 }), latch: true }),
        }),
      )
      expect(initial.studies[0].kind).toBe('gravity')
      for (let i = 0; i < 10; i++) {
        await loadCode(offline, await exportCode(page))
        expect(await state(offline)).toEqual(initial)
        await loadCode(page, await exportCode(offline))
        expect(await state(page)).toEqual(initial)
      }
    }
    expect(errors.concat(issues)).toEqual([])
  } finally {
    await offline.close()
  }
})

for (const [width, height] of [
  [375, 667],
  [1280, 800],
] as const) {
  const touch = width === 375
  test.describe('高点排气 ' + width, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('H10 在运行中的真实管路手建排气支路、定位气塞、供电灌注与恢复自流', async ({ page }) => {
      test.setTimeout(150000)
      const errors = await openEmptyFactory(page)
      const { g } = factoryWithCrest()
      await loadCode(page, await encodeSaveString(g))
      const { pan, mark, hit, level } = site(page, touch)
      const advice = page.locator('#advice')
      const inspect = async (z: number, x = 0, y = 0) => {
        await pan(16, 20)
        await level(z)
        await mark(x, y)
        await shot(page, `inspect-level${z}-${x}-${y}-`)
        await expect(page.locator('#inspectorBar')).toBeVisible()
      }
      await hit('#btnPause')
      await inspect(1)
      await expect(advice).toContainText('自流', { timeout: 25000 })
      await hit('#btnPause')
      await hit('#inspClose')
      await hit('#allTools')
      await hit('[data-cat="fluid"]')
      await hit('[data-tool="vent"]:visible')
      await mark(0, -1)
      await hit('[data-cat=pan]')
      await hit('#btnPause')
      await inspect(0, -1, 0)
      await expect(advice).toContainText('积气', { timeout: 22000 })
      await hit('#btnPause')
      await shot(page, 'air-lock')
      await hit('#fixIssue')
      await expect(page.locator('#zHome')).toHaveAttribute('data-level', '1')
      await expect(page.locator('#signalDock')).toContainText('排气口')
      await shot(page, 'trace')
      await button(page, '返回管段').click()
      await expect(page.locator('#zHome')).toHaveAttribute('data-level', '0')
      await hit('#inspClose')
      await pan(16, 20)
      await hit('#favorites [data-tool=solar]')
      await mark(0, 2)
      await hit('[data-cat=pan]')
      await hit('#btnPause')
      await inspect(1)
      await expect(advice).toContainText('泵送', { timeout: 35000 })
      await hit('#btnPause')
      await hit('#inspClose')
      await inspect(1, 0, -1)
      await hit('#removeDevice')
      await inspect(0, -1, 1)
      await hit('#params')
      await page.getByRole('button', { name: '手动停机', exact: true }).click()
      await expect(page.getByRole('button', { name: '手动启动', exact: true })).toBeVisible()
      await hit('#inspClose')
      await hit('#btnPause')
      await inspect(1)
      await expect(advice).toContainText('自流', { timeout: 22000 })
      await hit('#btnPause')
      await hit('#params')
      await expect(page.locator('#wallReading')).toContainText('管损')
      await expect(page.locator('#lineTrace')).toContainText('最高点')
      await hit('#lineTrace')
      await expect(page.locator('#signalDock')).toContainText('净压差')
      await expect(page.locator('#signalDock')).toContainText('高点绝压')
      await shot(page, 'recovered')
      expect(errors).toEqual([])
    })
  })
}

for (const [width, height] of [
  [375, 667],
  [1280, 800],
] as const) {
  const touch = width === 375
  test.describe('河岸取液 ' + width, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('H10 普通模式从天然河道手挖双池、贴底铺管，定位尾水背压并开闸泄流', async ({ page }) => {
      test.setTimeout(210000)
      const errors = await normalFactory(page)
      const { pan, hit, level, layer, mark, edge, fit, close, drag } = site(page, touch)
      await pan(24, 34)
      await layer('dig', -2, 0, 4, 0)
      await layer('dig', -2, -1)
      await layer('dig', 2, -1)
      await close()
      await level(-1)
      await layer('rim', -2, 0, 0, 0, { z: -1 })
      await close()
      await fit(-2, 0, 1, 'inlet', 100, 0)
      await fit(-2, 0, 2, 'valve', 100, 50, 100)
      await fit(-2, 0, 0, 'valve', 0, 50, 100)
      await close()
      await layer('rim', 2, 0, 0, 0, { z: -1 })
      await close()
      await fit(2, 0, 3, 'tap', 100, 0)
      await fit(2, 0, 0, 'valve', 0, 50, 100)
      await fit(2, 0, 2, 'valve', 100, 50, 100)
      await close()
      await hit('#allTools')
      await hit('[data-cat=fluid]')
      await hit('[data-tool=pipe]:visible')
      if ((await page.locator('#routeMode').innerText()) === '自动支架') await hit('#routeMode')
      await drag(1, 0, -2, 0)
      if (await page.locator('#routeConfirm').isVisible()) await hit('#routeConfirm')
      await hit('[data-cat=pan]')
      const installed = await savedSpace(page)
      expect(installed.coins).toBeLessThan(250)
      expect(
        installed.space?.levels.find((l) => l.z === -1)?.buildings.filter((b) => b.t === 'pipe'),
      ).toHaveLength(3)
      await shot(page, 'banks')
      await mark(0, 0)
      await hit('#btnSpeed')
      await hit('#btnPause')
      const advice = page.locator('#advice')
      await expect(advice).toContainText(/自流|背压/, { timeout: 65000 })
      await hit('#btnPause')
      await hit('#inspClose')
      // The river gradient can favour either bank. Isolate the source
      // and share its liquid with the empty upstream buffer.
      const gate = async (x: number, d: number, lift: number) => {
        await edge(x, 0, d)
        await page.locator('#gateLift').fill(String(lift))
        await close()
      }
      await gate(2, 2, 0)
      await gate(2, 0, 100)
      await mark(0, 0)
      await hit('#btnPause')
      await expect(advice).toContainText('背压', { timeout: 25000 })
      await hit('#btnPause')
      await hit('#fixIssue')
      await expect(page.locator('#signalDock')).toContainText('背压')
      await shot(page, 'tail')
      await button(page, '返回管段').click()
      await hit('#inspClose')
      await pan(24, 34)
      await level(-1)
      await gate(2, 0, 0)
      await gate(2, 2, 100)
      await gate(-2, 2, 0)
      await gate(-2, 0, 100)
      await mark(0, 0)
      await hit('#btnPause')
      await expect(advice).toContainText('自流', { timeout: 40000 })
      await hit('#btnPause')
      await shot(page, 'banks-recover')
      expect(errors).toEqual([])
    })
  })
}

for (const [width, height] of [
  [375, 667],
  [1280, 800],
] as const) {
  const touch = width === 375
  test.describe('天然河道虹吸 ' + width, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
    test('H10 无注入从干管搭倒 U 形线路，接河水灌注、停机、自流、进气和复供', async ({ page }) => {
      test.setTimeout(300000)
      const errors = await normalFactory(page)
      const { pan, hit, level, layer, mark, fit, close } = site(page, touch)
      const advice = page.locator('#advice')
      const choose = async (key: string) => {
        await hit('#allTools')
        await hit('[data-cat=' + (key === 'pump' ? 'prod' : 'fluid') + ']')
        await hit('[data-tool=' + key + ']:visible')
      }
      const runUntil = async (re: RegExp) => {
        await mark(0, 0)
        await hit('#btnPause')
        await expect(advice).toContainText(re, { timeout: 45000 })
        await hit('#btnPause')
        await hit('#inspClose')
      }
      const switchPump = async (name: string) => {
        await mark(1, 1)
        await hit('#params')
        await page.getByRole('button', { name, exact: true }).click()
        await hit('#inspClose')
      }
      await pan(24, 34)
      await layer('dig', -2, 0, 4, 0)
      await close()
      await level(-1)
      await layer('rim', -2, 0, 0, 0, { z: -1 })
      await close()
      await fit(-2, 0, 1, 'inlet', 100, 0)
      await close()
      await layer('rim', 2, 0, 0, 0, { z: -1 })
      await close()
      await fit(2, 0, 3, 'outlet', 100, 0)
      await fit(2, 0, 2, 'valve', 100, 50, 100)
      await close()
      await choose('pipe')
      await mark(-1, 0)
      await mark(1, 0)
      await hit('[data-cat=pan]')
      await level(0)
      await layer('floor', -1, 0, 2, 0, { z: 0 })
      await close()
      await fit(-1, 0, 5, 'pipe')
      await fit(1, 0, 5, 'pipe')
      await close()
      await choose('pipe')
      for (const i of [-1, 0, 1]) await mark(i, 0)
      await hit('[data-cat=pan]')
      await shot(page, 'crest-empty')
      await runUntil(/未灌满|未充液|灌注/)
      await choose('pump')
      for (let i = 0; i < 3; i++) await hit('#btnQuickRotate')
      await mark(1, 1)
      await hit('#favorites [data-tool=terminal]')
      await mark(1, -1)
      await hit('#favorites [data-tool=solar]')
      await mark(1, -2)
      await hit('[data-cat=pan]')
      await shot(page, 'crest-power')
      await runUntil(/泵送/)
      await switchPump('手动停机')
      await runUntil(/自流/)
      await choose('vent')
      await mark(0, -1)
      await hit('[data-cat=pan]')
      await runUntil(/进气|积气/)
      await switchPump('手动启动')
      await runUntil(/泵送/)
      await mark(0, -1)
      await hit('#removeDevice')
      await switchPump('手动停机')
      await runUntil(/自流/)
      await shot(page, 'crest-finished')
      const final = await savedSpace(page)
      expect(final.coins).toBeGreaterThanOrEqual(0)
      expect(final.coins).toBeLessThan(250)
      expect(errors).toEqual([])
    })
  })
}
