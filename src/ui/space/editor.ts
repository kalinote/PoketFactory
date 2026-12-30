import { ui } from '../state'
import { game } from '@/app/session'
import { sfxDemolish, sfxPlace } from '@/audio/effects'
import type { Position } from '@/core/types/building'
import { formatLevel } from '@/data/structure'
import { gasMeter } from '@/simulation/space/meter'
import { injectSolid } from '@/simulation/space/fusion'
import { feed, describeFeed } from './materials'
import { emitGas } from '@/simulation/environment/air'
import { exposure } from '@/world/space/exposure'
import { injectLiquid } from '@/simulation/space/liquid'
import { cellId, ground, solid, siteOf } from '@/world/space/geometry'
import { isEarth, plan } from '@/world/space/plan'
import { editSpace } from '@/world/space/edit'
import { showToast } from '../hud'
import { holdTime, releaseTime, stamp, workshop as ws, type Preview } from './state'

export function editing() {
  return ws.open && ws.page === 'edit'
}

// A pour uses the same finite, pressure-limited admission as a feed
// port. Its preview is entirely detached, including the displaced air.
function pour(at: Position, preview: boolean) {
  const base = ground(game.world)
  const s = base.space
  const cell = cellId(at.x, at.y, ws.z)
  if (!game.runtime.creativeMode || solid(base, cell)) return 0
  const w = {
    ...base,
    media: new Map(base.media),
    level: ws.z,
    space: {
      ...s,
      enabled: true,
      liquids: new Map(s.liquids),
      deposits: new Map(s.deposits),
      materials: { ...s.materials, in: { ...s.materials.in }, solidIn: { ...s.materials.solidIn } },
      ledger: { ...s.ledger },
    },
  }
  const model = { ...game, world: w }
  const f = feed()
  const stock = { [f.key]: ws.liters }
  const result =
    f.kind === 'gas'
      ? emitGas(model, at.x, at.y, stock, ws.liters, ws.temperature, preview, 0, 100)
      : f.kind === 'solid'
        ? injectSolid(model, cell, f.key, ws.liters, ws.temperature)
        : injectLiquid(model, cell, stock, ws.temperature, 12)
  if (!preview && result) {
    for (const p of s.projects ?? []) if (!p.done && !p.recorded) p.invalid = true
    s.enabled = true
    s.revision++
    if (f.kind === 'gas') {
      gasMeter(w.space, 'in', { [f.key]: 1 }, result, ws.temperature)
    }
    s.deposits = w.space.deposits
    s.liquids = w.space.liquids
    s.materials = w.space.materials
    Object.assign(s.ledger, w.space.ledger)
    base.media.clear()
    for (const [id, p] of w.media) base.media.set(id, p)
    game.emit({ type: 'save' })
  }
  return result
}

export function previewEdit(start: Position, end: Position, trace?: Preview['trace']) {
  if (!editing()) return
  const level = game.world.level
  holdTime()
  if (ws.tool === 'wall' && !trace) end = ws.dir % 2 ? { x: start.x, y: end.y } : { x: end.x, y: start.y }
  if (['panel', 'remove', 'pour'].includes(ws.tool)) start = end
  const p: Preview = {
    trace,
    start,
    end,
    level,
    stamp: stamp(),
    commands: [],
    cost: 0,
    count: 0,
    message: '',
    error: false,
    blocked: new Set(),
    skipped: new Set(),
    risk: new Set(),
  }
  ws.preview = p
  ws.focus = end
  const stop = (message: string, cell?: number) => {
    if (cell !== undefined) p.blocked.add(cell)
    p.error = true
    const first = p.blocked.values().next().value
    const point = first != null && first >= 0 ? siteOf(first) : null
    p.message = point
      ? (p.blocked.size > 1 ? p.blocked.size + ' 处受阻 · ' : '') +
        '(' +
        point.x +
        ', ' +
        point.y +
        ') ' +
        formatLevel(point.z) +
        ' · ' +
        message
      : message
    if (!ui.isPointerDown) releaseTime()
  }
  if (ws.tool === 'pour') {
    const n = pour(end, true)
    if (!n) return stop(!game.runtime.creativeMode ? '投料仅限创造模式' : '空间不足或背压过高')
    p.count = 1
    p.message = describeFeed(n)
    return
  }
  const job = plan(game.world, { ...ws, trace, level: ws.z, start, end, tool: ws.tool })
  const { edits, blocked, skipped } = job
  p.skipped = skipped
  p.commands = edits
  p.blocked = new Set(blocked.keys())
  if (blocked.size) return stop(blocked.values().next().value!)
  const result = editSpace(game, edits, true)
  if (!result.ok) {
    if (result.blocked) p.blocked = new Set(result.blocked.keys())
    return stop(result.reason, result.cell)
  }
  if (!result.count)
    return stop(
      ws.tool === 'dig' && ws.toHeight
        ? '已达到或低于目标标高'
        : ws.tool === 'remove'
          ? '请点选要拆除的板面'
          : ws.tool === 'panel'
            ? '请调整接口或材料参数'
            : '这里已有板材，请选择空面',
    )
  p.count = result.count
  p.cost = result.cost
  p.draft =
    !level || !result.draft
      ? result.draft
      : { ...game.world, surface: result.draft, space: result.draft.space, media: result.draft.media }
  if (!isEarth(ws.tool)) {
    p.arrows = new Map()
    p.message = exposure(game, edits, ws.tool === 'remove' || ws.tool === 'panel' ? p : undefined)
    p.warning = !!p.message
  }
  if (!p.message && skipped.size)
    p.message = skipped.size + (ws.tool === 'dig' && ws.toHeight ? ' 格已达标或偏低' : ' 处已跳过')
}

export function submitEdit() {
  const p = ws.preview
  if (!p || !editing()) return false
  previewEdit(p.start, p.end, p.trace)
  const fresh = ws.preview!
  if (
    p.stamp !== fresh.stamp ||
    p.count !== fresh.count ||
    p.cost !== fresh.cost ||
    p.message !== fresh.message ||
    JSON.stringify(p.commands) !== JSON.stringify(fresh.commands)
  ) {
    showToast('现场已变化，请核对新预览')
    return false
  }
  if (fresh.error || !fresh.count) return false
  if (ws.tool === 'pour') {
    const n = pour(p.end, false)
    if (!n) return false
    ws.undo = null
    showToast('注入 ' + describeFeed(n))
  } else {
    const r = editSpace(game, p.commands)
    if (!r.ok) {
      showToast(r.reason)
      return false
    }
    ws.undo = r.undo ? { run: r.undo, stamp: stamp() } : null
  }
  if (ws.tool === 'remove' || ws.tool === 'dig') sfxDemolish()
  else sfxPlace()
  ws.preview = null
  return true
}
export function undoEdit() {
  const ok = ws.undo?.stamp === stamp() && ws.undo.run()
  ws.undo = null
  ws.preview = null
  if (!ok) showToast('工厂已运行或发生变化，无法撤销')
  return !!ok
}
