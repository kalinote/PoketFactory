import { expect, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const offlineURL = pathToFileURL(resolve('release', '口袋自动化工厂.html')).href

export async function openEmptyFactory(page: Page, offline = false, coins = 250) {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  if (offline) {
    await page.context().setOffline(true)
    page.on('request', (req) => {
      if (/^https?:/.test(req.url())) errors.push(req.url())
    })
  }
  // Read storage after parsing, just before the deferred game module runs.
  // An early file:// init script in Chromium can see a temporary empty store.
  // Seed only the first navigation so reloads exercise the real saved game.
  const seed = await page.addInitScript((startingCoins) => {
    document.addEventListener(
      'readystatechange',
      () => {
        const key = 'pocket_factory_v1'
        if (!localStorage.getItem(key))
          localStorage.setItem(
            key,
            JSON.stringify({ mapSeed: 'F-2026', coins: startingCoins, buildings: [] }),
          )
      },
      { once: true },
    )
  }, coins)
  await page.addInitScript(() => {
    // 记录真实 Web Audio 节点启动次数，保持音频引擎运行。
    const start = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (when) {
      start.call(this, when)
      const root = document.documentElement
      root.dataset.tones = String(Number(root.dataset.tones ?? 0) + 1)
    }
  })
  await page.goto(offline ? offlineURL : '/')
  await seed.dispose()
  await page.locator('#btnPause').click()
  await expect(page.locator('#pauseBanner')).toHaveClass(/show/)
  await expect(page.locator('#storageNotice')).toBeHidden()
  return errors
}

// A committed save follows its asynchronous simulation receipt. Do not
// read an earlier transaction from storage while a draft is pending.
export function committed(page: Page) {
  return page.locator('#stageWrap:not([aria-busy="true"])')
}
export function readFactory(page: Page) {
  return committed(page).evaluate(
    (): { coins: number; buildings: { x: number; y: number; t: string; d: number }[] } => {
      const raw = localStorage.getItem('pocket_factory_v1')
      if (!raw) throw new Error('缺少已写入的本地存档')
      return JSON.parse(raw)
    },
  )
}

// 视图以 4×4 枢纽的中心为原点，右边第一列的中心在 +2.5 格处。
export async function locateTiles(page: Page) {
  await menuAction(page, 'btnRecenter')
  const box = await page.locator('#gameCanvas').boundingBox()
  if (!box) throw new Error('画布未显示')
  return (dx: number, dy: number) => ({
    x: box.x + box.width / 2 + dx * 38,
    y: box.y + box.height / 2 + dy * 38,
  })
}

export async function menuAction(page: Page, id: string) {
  const menu = page.locator('#systemMenu')
  if (await menu.isHidden()) await page.locator('#menuToggle').click()
  await page.locator('#' + id).click()
  if (await menu.isVisible()) await page.locator('#menuToggle').click()
}
