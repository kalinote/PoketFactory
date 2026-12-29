import type { GameState } from '@/core/types/game'
import type { ScaleTransfer } from '@/core/types/space'
import { AREA } from '@/data/atmosphere'
import { METRIC, CELL_L } from '@/data/scale'
import { plateCapacity } from '@/data/structure'
import {
  adjacent,
  buildingAt,
  cellId,
  cellVolume,
  FACES,
  gasVolume,
  solidVolume,
  liquidAt,
  siteOf,
  solid,
} from '@/world/space/geometry'
import { gasLink, submerged } from '@/world/space/links'
import { unsupported } from '@/world/space/support'
import { atLevel } from '@/world/space/levels'
import { wetTrack } from '@/world/space/lines'
import { watershedProfile } from '@/world/watershed'
import { pumpSample } from '@/simulation/space/matter'
import { readAir, storeAir } from '@/simulation/environment/air'
import { fluidEnthalpy } from '@/simulation/fluid/balance'
import { serializeGame } from './json/serialize'
import { restoreJson } from './json/restore'
import { SAVE_KEY } from './version'
import { applyCandidate } from './apply'
import { backupKeys, METRIC_BACKUP_KEY, saveOriginal } from './backups'

const staging = SAVE_KEY + '_metric_staging'
type Store = NonNullable<GameState['storage']>

export function metricBackups(store: Store) {
  return backupKeys(store, METRIC_BACKUP_KEY)
}

// A flood from the exterior distinguishes implicit atmosphere from actual
// gas trapped in roofs, liquid seals and closed legacy rooms. No per-cell BFS.
function outdoor(game: GameState, cells: number[]) {
  const w = game.world
  const open = new Set<number>()
  const queue: number[] = []
  for (const id of cells) {
    for (const d of FACES) {
      if (adjacent(w.space, id, d) < 0 && gasLink(w, id, d, -1) > 0) {
        queue.push(id)
        open.add(id)
        break
      }
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!
    for (const d of FACES) {
      const next = adjacent(w.space, id, d)
      if (next >= 0 && !open.has(next) && gasLink(w, id, d, next) > 0) {
        open.add(next)
        queue.push(next)
      }
    }
  }
  return open
}

function location(id: number) {
  const { x, y, z } = siteOf(id)
  return '(' + x + ', ' + y + ', Z' + z + ')'
}
function snapshot(game: GameState) {
  return JSON.stringify(serializeGame(game))
}

/** Prepare an isolated copy. Never settle fluids, reseed terrain or vent
 * pressure to make a save fit. Every original parcel keeps its temperature. */
export function previewMetricCopy(game: GameState) {
  const old = atLevel(game, 0)
  const source = old.world
  if (!game.runtime.paused || game.runtime.saveStatus === 'protected')
    throw Error('请先暂停游戏并检查存档状态')
  if (source.space.scale === METRIC) throw Error('当前已经是米制世界')
  if (!source.space.hydrology) throw Error('请先载入完整的旧工厂')
  const active = game.storage?.getItem(SAVE_KEY)
  const original = snapshot(old)
  const copy = restoreJson(original)
  const w = copy.world,
    s = w.space
  const report: ScaleTransfer = {
    elapsed: s.elapsed,
    liquidL: 0,
    solidL: 0,
    gasSL: 0,
    backgroundSL: {},
    backgroundHeat: 0,
    plateHeat: 0,
  }
  let conflicts = 0,
    largest = '',
    needL = 0,
    maxExcess = 0
  for (const id of new Set([...s.liquids.keys(), ...s.deposits.keys(), ...s.grains.keys()])) {
    const liquid = liquidAt(s, id),
      bed = solidVolume(s, id)
    report.liquidL += liquid
    report.solidL += bed
    const excess = liquid + bed - CELL_L
    if (excess > 1e-8) {
      if (excess > maxExcess) {
        largest = location(id) + ' 超出 ' + Number(excess.toFixed(4)) + ' L'
        maxExcess = excess
      }
      conflicts++
      needL += excess
    }
  }
  if (conflicts)
    throw Error(
      largest + '。共 ' + conflicts + ' 格超容，需腾出 ' + Number(needL.toFixed(3)) + ' L，原档未变。',
    )
  for (const b of s.hydrology!.boundaries) {
    const ratio =
      b.kind === 'headwater' ? watershedProfile.inflow : b.kind === 'outflow' ? watershedProfile.discharge : 0
    if (ratio && Math.abs(b.limit - cellVolume(source, b.xy) * ratio) < 1e-7) b.limit = CELL_L * ratio
  }
  s.scale = METRIC
  delete s.liters
  delete s.momentum
  s.revision++
  const problem = unsupported(w)
  if (problem !== null) throw Error(location(problem) + ' 支撑冲突，保留原厂')
  const cells: number[] = []
  for (let z = s.minZ; z <= s.maxZ; z++) {
    const base = cellId(0, 0, z)
    for (let i = 0; i < AREA; i++) if (!solid(w, base + i)) cells.push(base + i)
  }
  const wasOpen = outdoor(old, cells)
  const nowOpen = outdoor(copy, cells)
  let maxDelta = 0,
    changedPorts = 0,
    wetBelts = 0
  for (const id of cells) {
    const air = readAir(old, id)
    if (!source.media.has(id) && (!wasOpen.has(id) || !nowOpen.has(id)))
      storeAir(copy, id, air.amountSL, air.fractions, air.temp)
    const after = readAir(copy, id)
    if (after.amountSL > 0 && !gasVolume(w, id)) throw Error(location(id) + ' 无空间容纳原有气体')
    if (after.pressure > 12 + 1e-8)
      throw Error(location(id) + ' 转换后绝压 ' + after.pressure.toFixed(2) + ' bar，超过 12 bar 安全上限')
    report.gasSL += after.amountSL
    maxDelta = Math.max(maxDelta, Math.abs(after.pressure - air.pressure))
    const change = after.amountSL - air.amountSL
    if (change) {
      for (const [key, f] of Object.entries(air.space.fractions))
        report.backgroundSL[key] = (report.backgroundSL[key] ?? 0) + change * f
      report.backgroundHeat += change * fluidEnthalpy(air.space.fractions, air.space.tempC)
    }
    const b = buildingAt(w, id)
    if (b?.type === 'belt' && !wetTrack(source, id) && wetTrack(w, id)) wetBelts++
    if (b?.type === 'pump' && pumpSample(source, id).sample && !pumpSample(w, id).sample) changedPorts++
  }
  for (const p of s.panels.values()) {
    if (
      p.fitting !== 'wall' &&
      submerged(source, p.cell, p.dir, p.height) !== submerged(w, p.cell, p.dir, p.height)
    )
      changedPorts++
    report.plateHeat += (plateCapacity(METRIC, p) - plateCapacity('legacy', p)) * (p.temp - 25)
  }
  s.transfer = report
  const metric = snapshot(copy)
  return { original, active, metric, maxDelta, changedPorts, wetBelts, report }
}

/** The active key is the final, atomic localStorage write. An interruption
 * before that point leaves the old game playable. Never reuse a backup slot. */
export function activateMetricCopy(game: GameState, preview: ReturnType<typeof previewMetricCopy>) {
  const store = game.storage
  if (
    !store ||
    !game.runtime.paused ||
    game.runtime.saveStatus === 'protected' ||
    snapshot(game) !== preview.original
  )
    throw Error('工厂已变化或无法保存，请重新检查')
  const active = store.getItem(SAVE_KEY)
  if (active !== preview.active && active !== preview.original) throw Error('本地存档已更新，请重新读取')
  const key = saveOriginal(store, METRIC_BACKUP_KEY, preview.original)
  let candidate: GameState
  try {
    store.setItem(staging, preview.metric)
    const check = store.getItem(staging)
    if (check !== preview.metric) throw Error('米制副本校验失败')
    candidate = restoreJson(check)
    if (
      candidate.world.space.scale !== METRIC ||
      JSON.stringify(candidate.world.space.transfer) !== JSON.stringify(preview.report)
    )
      throw Error('副本转换记录不一致')
  } finally {
    store.removeItem?.(staging)
  }
  if (store.getItem(SAVE_KEY) !== active) throw Error('本地存档已更新，请重新读取')
  store.setItem(SAVE_KEY, preview.metric)
  applyCandidate(game, candidate)
  game.emit({ type: 'hud' })
  game.emit({ type: 'restored' })
  return key
}
