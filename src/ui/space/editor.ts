import { game } from '@/app/session'
import { sfxDemolish, sfxPlace } from '@/audio/effects'
import type { Position } from '@/core/types/building'
import { faceNames, formatLevel } from '@/data/structure'
import { readAir } from '@/simulation/environment/air'
import type { Face } from '@/core/types/space'
import { aperture, submerged } from '@/world/space/links'
import { facePressure, injectWater } from '@/simulation/space/water'
import {
  cellId,
  ground,
  inside,
  solid,
  adjacent,
  opposite,
  panelAt,
  siteOf,
  FACES,
} from '@/world/space/geometry'
import { editSpace, shell, type Edit } from '@/world/space/edit'
import { showToast } from '../hud'
import { workshop as ws, type Preview } from './state'

export function editing() {
  return ws.open && (ws.page === 'ground' || ws.page === 'parts')
}

function commands(start: Position, end: Position) {
  const w = game.world
  const x = Math.min(start.x, end.x),
    y = Math.min(start.y, end.y)
  const width = Math.abs(start.x - end.x) + 1,
    depth = Math.abs(start.y - end.y) + 1
  const edits: Edit[] = []
  const step = ws.tool === 'dig' ? -1 : 1
  const last = w.level + (ws.layers - 1) * step
  if (!inside(w.space, { x, y, z: last })) return null
  if (ws.tool === 'shell') return shell(cellId(x, y, w.level), width, depth, ws.layers, ws.material)
  for (let i = 0; i < ws.layers; i++)
    for (let u = x; u < x + width; u++)
      for (let v = y; v < y + depth; v++) {
        const cell = cellId(u, v, w.level + step * i)
        const { tool: action, dir, material, fitting, height, opening, thickness } = ws
        if (action === 'panel')
          edits.push({ action, cell, dir, material, fitting, height, opening, thickness })
        if (action === 'remove') edits.push({ action, cell, dir })
        if (action === 'fill' || action === 'dig') edits.push({ action, cell })
      }
  return edits
}

// A pour uses the same finite, pressure-limited admission as a feed
// port. Its preview is entirely detached, including the displaced air.
function pour(at: Position, preview: boolean) {
  const base = ground(game.world)
  const s = base.space
  const cell = cellId(at.x, at.y, game.world.level)
  if (!game.runtime.creativeMode || solid(base, cell)) return 0
  const w = {
    ...base,
    media: new Map(base.media),
    space: { ...s, enabled: true, water: new Map(s.water), ledger: { ...s.ledger } },
  }
  const result = injectWater({ ...game, world: w }, cell, ws.water, 25, 12)
  if (!preview && result) {
    s.enabled = true
    s.revision++
    s.water = w.space.water
    Object.assign(s.ledger, w.space.ledger)
    base.media.clear()
    for (const [id, p] of w.media) base.media.set(id, p)
    game.emit({ type: 'save' })
  }
  return result
}

// Construction decisions use the same occupied cells from either side
// of a face. These warnings are advisory; the transaction is checked again
// at confirmation, including support, water displacement and refund rules.
function exposure(edits: Edit[]) {
  const w = game.world,
    s = w.space
  let pressure = 0,
    hot = 0,
    wet = false
  function inspect(id: number, dir: Face, height = 0) {
    if (solid(w, id)) return
    const liquid = s.water.get(id)
    const air = readAir(game, id)
    if (liquid && submerged(w, id, dir, height)) wet = true
    hot = Math.max(hot, liquid?.temp ?? 0, air.temp)
    pressure = Math.max(pressure, facePressure(game, id, dir, height))
  }
  for (const e of edits) {
    if (e.action === 'dig' && solid(w, e.cell)) {
      for (const d of FACES) if (!panelAt(s, e.cell, d)) inspect(adjacent(s, e.cell, d), opposite[d])
    }
    if (!('dir' in e)) continue
    const old = panelAt(s, e.cell, e.dir)
    if (!old) continue
    if (e.action === 'remove' || old.material !== e.material) hot = Math.max(hot, old.temp)
    const removing = e.action === 'remove'
    const release = !removing && (e.fitting === 'valve' || e.fitting === 'outlet')
    const before = old.fitting === 'outlet' ? old.opening : aperture(old)
    if (removing || (release && (e.opening ?? 1) > (old.fitting === e.fitting ? before : 0))) {
      const height = removing ? 0 : (e.height ?? 0.05)
      inspect(e.cell, e.dir, height)
      if (removing || e.fitting === 'valve') inspect(adjacent(s, e.cell, e.dir), opposite[e.dir], height)
    }
  }
  return [
    pressure > 1.15 ? '泄压 ' + pressure.toFixed(2) + ' bar' : '',
    hot >= 80 ? '高温 ' + Math.round(hot) + ' °C' : '',
    wet ? '可能泄水' : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

export function previewEdit(start: Position, end: Position) {
  const level = game.world.level
  const prev: Preview = { start, end, level, count: 0, error: false, message: '', commands: [] }
  ws.preview = prev
  ws.focus = end
  ws.changed = true
  if (ws.tool === 'pour') {
    prev.start = end
    const actual = pour(end, true)
    prev.message = !game.runtime.creativeMode
      ? '试验注水只在创造模式开放'
      : actual
        ? '注入 ' + Number(actual.toFixed(2)) + ' L · 25 °C'
        : '无可用容积或背压过高'
    prev.error = !actual
    prev.count = actual ? 1 : 0
    return
  }
  const edits = commands(start, end)
  if (!edits) {
    prev.message = '跨层范围越界，请减少层数'
    prev.error = true
    return
  }
  prev.commands = edits
  const result = editSpace(game, edits, true)
  if (!result.ok) {
    prev.error = true
    const at = result.cell === undefined ? null : siteOf(result.cell)
    prev.message =
      (at ? formatLevel(at.z) + ' (' + (at.x + 1) + ', ' + (at.y + 1) + ') · ' : '') + result.reason
    return
  }
  prev.count = result.count
  const last = level + (ws.layers - 1) * (ws.tool === 'dig' ? -1 : 1)
  const span = formatLevel(level) + (ws.layers > 1 ? ' 至 ' + formatLevel(last) : '')
  const target =
    ws.tool === 'panel' || ws.tool === 'remove'
      ? faceNames[ws.dir] + '面'
      : ws.tool === 'shell'
        ? '围合'
        : '地形'
  prev.message = result.count
    ? span +
      ' · ' +
      target +
      ' × ' +
      result.count +
      ' · ' +
      (result.cost < 0 ? '返还 ' : '') +
      '$' +
      Math.abs(result.cost)
    : '没有变化'
  if (result.count && game.world.space.enabled) {
    const risk = exposure(edits)
    if (risk) {
      prev.warning = true
      prev.message += ' · ' + risk
    }
  }
}

export function submitEdit() {
  const preview = ws.preview
  if (!preview || preview.error || !preview.count || preview.level !== game.world.level) return
  if (ws.tool === 'pour') {
    const n = pour(preview.end, false)
    if (!n) return showToast('注水受阻，检查水位和压力')
    ws.undo = null
    showToast('注入 ' + Number(n.toFixed(2)) + ' L 水')
  } else {
    const r = editSpace(game, preview.commands)
    if (!r.ok) return showToast(r.reason)
    ws.undo = r.undo ? { run: r.undo, elapsed: game.world.space.elapsed } : null
    showToast('完成 ' + r.count + ' 处施工' + (game.runtime.paused ? ' · 可撤销' : ''))
  }
  if (ws.tool === 'remove' || ws.tool === 'dig') sfxDemolish()
  else sfxPlace()
  ws.preview = null
  ws.changed = true
}

export function undoEdit() {
  const ok = ws.undo?.run()
  ws.undo = null
  ws.preview = null
  ws.changed = true
  showToast(ok ? '施工已撤销' : '工厂已运行或发生变化，无法撤销')
}
