import { expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { initializeWatershed } from '@/world/watershed'
import { sandbox } from '../../scripts/empty-site'
import { serializeGame } from '@/persistence/json/serialize'
import { committed, menuAction, openEmptyFactory } from './game'

export async function savedSpace(page: Page) {
  return committed(page).evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('pocket_factory_v1')!)
    return {
      coins: raw.coins,
      space: raw.space as
        | undefined
        | {
            changed: number[]
            panels: {
              cell: number
              dir: number
              opening: number
              material: string
              fitting: string
              height: number
            }[]
            liquids: [number, [Record<string, number>, number][]][]
            deposits: [number, Record<string, number>, number][]
            levels: { z: number; buildings: { t: string }[] }[]
            elapsed: number
          },
    }
  })
}
export async function loadCode(page: Page, code: string) {
  await menuAction(page, 'btnSave')
  await page.locator('#importBox').fill(code)
  await page.locator('#btnImportSave').click()
  await expect(page.locator('#saveModal')).toBeHidden()
}
export function loadArchive(page: Page, name: string) {
  return loadCode(page, readFileSync('docs/examples/' + name + '.txt', 'utf8').trim())
}
export async function exportCode(page: Page) {
  await menuAction(page, 'btnSave')
  const box = page.locator('#exportBox')
  await expect(box).toHaveValue(/^PF/)
  const result = await box.inputValue()
  await page.locator('#closeSave').click()
  return result
}
export async function emptySite(
  page: Page,
  creative = true,
  liters = 1000,
  bank = false,
  coins = bank ? 350 : 250,
) {
  // A blank map at a known physical scale. No prebuilt panels, machines,
  // deposits, pressurised gas, production or forced time steps.
  const g = sandbox(liters)
  g.runtime.creativeMode = creative
  if (bank) initializeWatershed(g, 'new')
  g.economy.coins = coins
  g.world.space.enabled = true
  await page.addInitScript(
    (d) => {
      const key = 'pocket_factory_v1'
      if (!localStorage.getItem(key)) localStorage.setItem(key, d)
    },
    JSON.stringify(serializeGame(g)),
  )
  return openEmptyFactory(page)
}

export function site(page: Page, touch = false) {
  const size = page.viewportSize()!
  const origin = {
    x: Math.floor(size.width / 2) - 19,
    y: Math.floor(size.height / 2) - (size.height <= 375 ? 6 : 36),
  }
  const hit = (sel: string) => (touch ? page.locator(sel).tap() : page.locator(sel).click())
  const pos = (x = 0, y = 0) => ({ x: origin.x + x * 38, y: origin.y + y * 38 })
  const mark = async (x = 0, y = 0) => {
    const p = pos(x, y)
    if (touch) await page.touchscreen.tap(p.x, p.y)
    else await page.mouse.click(p.x, p.y)
  }
  async function drag(x: number, y: number, dx: number, dy: number) {
    const a = pos(x, y),
      b = pos(x + dx, y + dy)
    if (touch) {
      const c = await page.context().newCDPSession(page)
      await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] })
      await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [b] })
      await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await c.detach()
    } else {
      await page.mouse.move(a.x, a.y)
      await page.mouse.down()
      await page.mouse.move(b.x, b.y, { steps: 4 })
      await page.mouse.up()
    }
  }
  const level = async (z: number) => {
    await hit('#zHome')
    await hit('#zScale [data-level="' + z + '"]')
    await expect(page.locator('#zHome')).toHaveAttribute('data-level', String(z))
  }
  async function pan(x = 14, y = 20) {
    // F-2026 hub centre is (23,24). Recenter resets the zoom to 38px per tile.
    await menuAction(page, 'btnRecenter')
    const dx = Math.round(origin.x - size.width / 2 + (23 - x - 0.5) * 38)
    const dy = Math.round(origin.y - size.height / 2 + (24 - y - 0.5) * 38)
    if (touch) {
      // Keep each swipe fully inside the real touch viewport. Split long
      // traversals so the status bar and build ribbon stay clear.
      const count = Math.ceil(
        Math.max(1, Math.abs(dx) / (0.54 * size.width), Math.abs(dy) / (0.35 * size.height)),
      )
      const client = await page.context().newCDPSession(page)
      try {
        for (let i = 0; i < count; i++) {
          const travel = (d: number) => Math.round(((i + 1) * d) / count) - Math.round((i * d) / count)
          const sx = travel(dx),
            sy = travel(dy)
          const from = { x: Math.round(size.width / 2 - sx / 2), y: Math.round(size.height / 2 - sy / 2) }
          const to = { x: from.x + sx, y: from.y + sy }
          await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
          await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] })
          await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        }
      } finally {
        await client.detach()
      }
      return
    }
    await page.mouse.move(size.width / 2, size.height / 2)
    await page.mouse.down({ button: 'middle' })
    await page.mouse.move(size.width / 2 + dx, size.height / 2 + dy, { steps: 4 })
    await page.mouse.up({ button: 'middle' })
  }
  async function menu(name: string) {
    if (name === 'close') return hit('#zDone')
    await hit('#zTarget')
    await hit('[data-act="' + name + '"]')
  }
  async function equip(tool: 'dig' | 'fill' | 'floor' | 'wall' | 'rim' | 'roof' | 'post') {
    if (await page.locator('#zWorkshop').isVisible()) await close()
    await hit('#allTools')
    await hit('[data-cat="' + (tool === 'dig' || tool === 'fill' ? 'earth' : 'build') + '"]')
    await hit('[data-site="' + tool + '"]')
    await expect(page.locator('#zWorkshop')).toHaveAttribute('data-tool', tool)
    await expect(page.locator('#catalog')).toBeHidden()
  }
  const params = async () => {
    if (!(await page.locator('#zBody[data-sheet=params]').isVisible())) await hit('#zParameter')
  }
  const field = async (name: string, n: number) => {
    const input = page.locator('#' + name)
    await input.fill(String(n))
    await input.blur()
  }
  const select = (key: string, value: string) => page.locator('#' + key).selectOption(value)
  const confirm = async () => {
    await expect(page.locator('#zConfirm')).toBeEnabled()
    await hit('#zConfirm')
    await expect(page.locator('#zCancel')).not.toHaveText('取消')
  }
  async function layer(
    tool: 'floor' | 'rim' | 'roof' | 'wall' | 'dig' | 'fill',
    x = 0,
    y = 0,
    dx = 0,
    dy = 0,
    options: { layers?: number; material?: string; z?: number } = {},
  ) {
    await equip(tool)
    if (Object.keys(options).length) {
      await params()
      if (options.material) await select('zMaterial', options.material)
      if (options.z !== undefined) await field('zPlane', options.z)
      if (options.layers) await field('zLayers', options.layers)
      await hit('#zParameter')
    }
    if (dx || dy) await drag(x, y, dx, dy)
    else await mark(x, y)
    if (dx || dy || (options.layers ?? 1) > 1 || tool === 'rim') await confirm()
    await expect(page.locator('#zConfirm')).toBeHidden()
    await expect(page.locator('#zWorkshop')).toHaveAttribute('data-tool', tool)
  }
  const edge = async (x: number, y: number, d: number) => {
    if (await page.locator('#zInventory').isVisible()) await close()
    await mark(x + [0, 0.41, 0, -0.41, 0, 0][d]!, y + [-0.41, 0, 0.41, 0, 0, 0][d]!)
    if (await page.locator('#zBody[data-sheet=faces]').isVisible()) await hit('[data-act="face0"]')
  }
  async function fit(
    x: number,
    y: number,
    d: number,
    part: string,
    opening?: number,
    height?: number,
    span?: number,
  ) {
    await edge(x, y, d)
    await expect(page.locator('#zDetail')).toContainText('北东南西顶底'[d] + '面')
    await hit('#zConfirm')
    await params()
    await select('zFitting', part)
    if (opening !== undefined) await field('zOpening', opening)
    if (height !== undefined) await field('zHeight', height)
    if (span !== undefined) await field('zSpan', span)
    await confirm()
  }
  async function pour(x: number, y: number, n: number, key = 'water', temp = 25, expected?: string) {
    if (await page.locator('#zInventory').isVisible()) await close()
    await mark(x, y)
    await menu('pour')
    await select('zLiquid', key)
    await field('zLiters', n)
    await field('zTemp', temp)
    if (expected) await expect(page.locator('#zStatus')).toContainText(expected)
    await confirm()
    await expect(page.locator('#zCancel')).not.toHaveText('撤销')
  }
  const probe = () => menu('probe')
  const close = async () => {
    if (await page.locator('#zDone').isVisible()) return hit('#zDone')
    if (await page.locator('#zCancel.is-close').isVisible()) await hit('#zCancel')
    else if (await page.locator('#zWorkshop').isVisible()) {
      if (await page.locator('#zBody').isVisible()) await hit('#zTarget')
      await menu('close')
    }
  }
  return {
    pan,
    pos,
    mark,
    edge,
    probe,
    level,
    menu,
    equip,
    params,
    confirm,
    hit,
    layer,
    fit,
    pour,
    select,
    field,
    close,
    drag,
  }
}
