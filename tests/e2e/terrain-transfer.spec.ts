import { expect, test, type Page } from '@playwright/test'
import { serializeGame } from '@/persistence/json/serialize'
import { TERRAIN_BACKUP_KEY } from '@/persistence/local'
import { SAVE_KEY } from '@/persistence/version'
import { original } from '../../scripts/watershed-sites'
import { openEmptyFactory } from './game'
import { exportCode, loadCode } from './site'

function state(page: Page) {
  return page.evaluate(
    ([key, backup]) => {
      const data = JSON.parse(localStorage.getItem(key!)!)
      return {
        coins: data.coins,
        buildings: data.buildings,
        space: data.space,
        delivered: data.deliveredFluids,
        media: data.media,
        backup: localStorage.getItem(backup!),
      }
    },
    [SAVE_KEY, TERRAIN_BACKUP_KEY],
  )
}
test('旧厂本地存档经 PF 在网页与断网单文件间连续往返十轮，备份、泵、坑道与库存一致', async ({
  page,
  browser,
}) => {
  test.setTimeout(180000)
  const raw = JSON.stringify(serializeGame(original(true)))
  await page.addInitScript(
    ({ raw, key }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, raw)
    },
    { raw, key: SAVE_KEY },
  )
  const errors = await openEmptyFactory(page)
  const offline = await browser.newPage()
  try {
    await offline.context().setOffline(true)
    const other = await openEmptyFactory(offline, true)
    const home = await state(page)
    expect(home.coins).toBe(217)
    expect(home.backup).toBe(raw)
    expect(home.buildings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ t: 'placeholder', missing: ['removed_v1'] }),
        expect.objectContaining({ t: 'pump', x: 19, y: 34 }),
      ]),
    )
    expect(home.space.hydrology.origin).toBe('legacy')
    expect(home.space.changed).toHaveLength(1)
    expect(home.space.liquids.length).toBeGreaterThan(0)
    const saved = (await state(offline)).backup
    for (let i = 0; i < 10; i++) {
      await loadCode(offline, await exportCode(page))
      expect(await state(offline)).toEqual({ ...home, backup: saved })
      await loadCode(page, await exportCode(offline))
      expect(await state(page)).toEqual(home)
    }
    expect(errors.concat(other)).toEqual([])
  } finally {
    await offline.close()
  }
})
