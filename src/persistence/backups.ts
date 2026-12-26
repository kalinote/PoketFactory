import type { GameState } from '@/core/types/game'
import { SAVE_KEY } from './version'

type Store = NonNullable<GameState['storage']>

export const SPACE_BACKUP_KEY = SAVE_KEY + '_before_space'
export const TERRAIN_BACKUP_KEY = SAVE_KEY + '_before_terrain'
export const METRIC_BACKUP_KEY = SAVE_KEY + '_before_metric_0'

// Retain the original keys for the first legacy backups. Each additional
// factory gets its own slot. Reimporting the same raw file is idempotent.
function slot(first: string, index: number) {
  if (!index) return first
  return first === METRIC_BACKUP_KEY ? first.slice(0, -1) + index : first + '_' + index
}

function* entries(store: Store, first: string) {
  let previous: string | undefined
  for (let i = 0; ; i++) {
    const key = slot(first, i)
    const value = store.getItem(key)
    if (value === null) return
    if (value === previous) throw Error('备份槽读取异常')
    previous = value
    yield { key, value }
  }
}

export function backupKeys(store: Store, first: string) {
  return Array.from(entries(store, first), (item) => item.key)
}

export function saveOriginal(store: Store, first: string, raw: string) {
  let index = 0
  for (const { key, value } of entries(store, first)) {
    if (value === raw) return key
    index++
  }
  const key = slot(first, index)
  store.setItem(key, raw)
  if (store.getItem(key) !== raw) throw Error('备份未能保存，已保留当前工厂')
  return key
}
