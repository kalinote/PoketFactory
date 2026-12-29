import { expect, test } from 'vitest'
import { metricSite } from '../../scripts/metric-sites'
import { at } from '../../scripts/z-labs'
import { loadGame, saveGame } from '@/persistence/local'
import { SAVE_KEY } from '@/persistence/version'
import { serializeGame } from '@/persistence/json/serialize'
import { setAirStock, readAir, airStock } from '@/simulation/environment/air'
test('PROC-5 旧档局部反应变更备份、暂停并列出影响点，加载自身不运行反应', () => {
  const g = metricSite()
  setAirStock(g, at(), { steam: 200, co: 100 }, 650)
  const raw = JSON.stringify(serializeGame(g), (k, v) => (k === 'chemistryModel' ? undefined : v))
  const store = new Map([[SAVE_KEY, raw]])
  g.storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v)
    },
  }
  const sites: string[] = []
  g.emit = (e) => {
    if (e.type === 'reaction-upgrade') sites.push(...e.sites)
  }
  g.runtime.paused = false
  expect(loadGame(g, true)).toBe(true)
  expect(sites.join()).toContain('水煤气变换')
  expect(g.runtime.paused).toBe(true)
  expect(store.get(SAVE_KEY + '_before_chemistry')).toBe(raw)
  expect(airStock(readAir(g, at())).h2).toBeUndefined()
  expect(saveGame(g)).toBe(true)
  g.runtime.paused = false
  expect(loadGame(g, true)).toBe(true)
  expect(g.runtime.paused).toBe(false)
  expect(sites).toHaveLength(1)
})
