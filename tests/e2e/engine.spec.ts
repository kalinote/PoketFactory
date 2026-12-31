import { test, expect, type Page } from '@playwright/test'
import { committed, locateTiles, menuAction, openEmptyFactory, readFactory } from './game'
import { loadCode, savedSpace } from './site'

type Mode = 'worker' | 'blocked' | 'crash' | 'delay'
type Trace = {
  starts: number
  ack: number
  steps: number
  fired: boolean
  armed: boolean
  resume?: () => void
}
declare global {
  interface Window {
    __trace: Trace
  }
}

// Instrument the browser boundary, never the game bundle. In the crash
// case the worker really executes a paid edit before losing its receipt.
async function intercept(page: Page, mode: Mode) {
  await page.addInitScript((mode) => {
    const trace: Trace = (window.__trace = { starts: 0, ack: 0, steps: 0, fired: false, armed: false })
    const Native = window.Worker
    window.Worker = class extends Native {
      constructor(url: URL | string, opts?: WorkerOptions) {
        trace.starts++
        if (mode === 'blocked') throw new DOMException('Worker disabled', 'SecurityError')
        super(url, opts)
        this.addEventListener(
          'message',
          (event) => {
            const msg = event.data
            if (msg.kind !== 'accepted') return
            if (
              (mode === 'delay' || mode === 'crash') &&
              trace.armed &&
              !trace.fired &&
              msg.receipts.length
            ) {
              event.stopImmediatePropagation()
              trace.fired = true
              if (mode === 'crash') {
                this.dispatchEvent(new ErrorEvent('error', { cancelable: true }))
              } else {
                trace.resume = () => this.dispatchEvent(new MessageEvent('message', { data: msg }))
              }
            } else {
              trace.ack += msg.receipts.length
              trace.steps += msg.step - msg.target
            }
          },
          true,
        )
      }
    }
  }, mode)
}
for (const offline of [false, true])
  for (const mode of ['worker', 'blocked', 'crash', 'delay'] as const) {
    test(
      (offline ? '断网单文件' : '网页') + ' · 模拟线程 ' + mode + ' 暂停施工只结算一次并继续生产',
      async ({ page }) => {
        test.setTimeout(70000)
        await intercept(page, mode)
        const errors = await openEmptyFactory(page, offline)
        const position = (await locateTiles(page))(-1.5, -2.5)
        await page.locator('#favorites [data-tool="belt"]').click()
        const initial = (await savedSpace(page)).space!.elapsed
        const before = await page.evaluate(() => {
          window.__trace.armed = true
          return window.__trace.ack
        })
        expect(await page.evaluate(() => window.__trace.starts)).toBeGreaterThan(0)
        await page.mouse.click(position.x, position.y)
        if (mode === 'delay') {
          const waiting = page.locator('.engine-waiting')
          await expect(waiting).toBeVisible()
          await expect(waiting).toContainText('等待')
          const check = await page.evaluate(async () => {
            const raw = JSON.parse(localStorage.getItem('pocket_factory_v1')!)
            const canvas = document.querySelector<HTMLCanvasElement>('#gameCanvas')!
            const ctx = canvas.getContext('2d')!
            const sample = () =>
              new Uint32Array(
                ctx.getImageData(canvas.width / 2 - 80, canvas.height / 2 - 80, 160, 160).data.buffer,
              )
            const next = () => new Promise(requestAnimationFrame)
            const first = sample()
            const t = performance.now()
            const move = (name: string, clientX: number) => {
              canvas.dispatchEvent(
                new PointerEvent('pointer' + name, {
                  pointerId: 29,
                  pointerType: 'mouse',
                  clientX,
                  clientY: 360,
                  button: 1,
                  buttons: name === 'up' ? 0 : 4,
                }),
              )
            }
            move('down', 440)
            move('move', 550)
            move('up', 550)
            let frames = 0
            do {
              await next()
              frames++
            } while (performance.now() - t < 200 || frames < 2)
            const after = sample()
            const changed = first.some((v, i) => after[i] !== v)
            const pending = document.querySelector('#stageWrap')?.getAttribute('aria-busy')
            window.__trace.resume!()
            return { changed, pending, coins: raw.coins }
          })
          expect(check).toEqual({ changed: true, pending: 'true', coins: 250 })
          await expect(waiting).toBeHidden()
        }
        const built = await readFactory(page)
        expect(built).toMatchObject({ coins: 248, buildings: [{ t: 'belt' }] })
        expect((await savedSpace(page)).space!.elapsed).toBe(initial)
        const trace = await page.evaluate(() => window.__trace)
        if (mode === 'crash' || mode === 'delay') expect(trace.fired).toBe(true)
        if (mode === 'worker' || mode === 'delay') expect(trace.ack).toBeGreaterThan(before)
        else expect(trace.ack).toBe(before)
        await page.locator('#btnPause').click()
        await expect(page.locator('#pauseBanner')).not.toHaveClass(/show/)
        if (mode === 'worker' || mode === 'delay')
          await expect.poll(() => page.evaluate(() => window.__trace.steps)).toBeGreaterThan(trace.steps)
        else
          await page.evaluate(
            () =>
              new Promise<void>((resolve) => {
                const start = performance.now()
                function tick() {
                  if (performance.now() - start > 200) resolve()
                  else requestAnimationFrame(tick)
                }
                requestAnimationFrame(tick)
              }),
          )
        await page.locator('#btnPause').click()
        expect((await savedSpace(page)).space!.elapsed).toBeGreaterThan(initial)
        expect(await readFactory(page)).toMatchObject({ coins: 248, buildings: [{ t: 'belt' }] })
        await expect(page.locator('#storageNotice')).toBeHidden()
        await page.reload()
        expect(await readFactory(page)).toMatchObject({ coins: 248, buildings: [{ t: 'belt' }] })
        expect(errors).toEqual([])
      },
    )
  }

test('网页与断网单文件连续互导十轮，暂停时资金、设备和液体不漂移', async ({ page, browser }) => {
  test.setTimeout(180000)
  const other = await browser.newPage()
  try {
    const errors = await openEmptyFactory(page)
    const issues = await openEmptyFactory(other, true)
    const pos = (await locateTiles(page))(-1.5, -2.5)
    await page.locator('#favorites [data-tool="belt"]').click()
    await page.mouse.click(pos.x, pos.y)
    const original = await readFactory(page)
    const site = (await savedSpace(page)).space!
    expect(site.liquids.length).toBeGreaterThan(0)
    for (let i = 0; i < 10; i++)
      for (const [from, to] of [
        [page, other],
        [other, page],
      ] as const) {
        await menuAction(from, 'btnSave')
        const box = from.locator('#exportBox')
        await expect(box).toHaveValue(/^PF/)
        const code = await box.inputValue()
        await from.locator('#closeSave').click()
        await loadCode(to, code)
        await expect(committed(to)).toBeVisible()
        const now = await readFactory(to)
        expect(now.coins).toBe(original.coins)
        expect(now.buildings).toEqual(original.buildings)
        const restored = (await savedSpace(to)).space!
        expect(restored.elapsed).toBe(site.elapsed)
        expect(restored.liquids).toEqual(site.liquids)
      }
    expect([...errors, ...issues]).toEqual([])
  } finally {
    await other.close()
  }
})
