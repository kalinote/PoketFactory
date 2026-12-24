import { game } from '@/app/session'
import { sfxDemolish, sfxPlace } from '@/audio/effects'
import type { Position } from '@/core/types/building'
import { formatLevel } from '@/data/structure'
import { gasMeter } from '@/simulation/space/meter'
import { injectSolid } from '@/simulation/space/fusion'
import { feed, describeFeed } from './materials'
import { emitGas, readAir } from '@/simulation/environment/air'
import type { Face } from '@/core/types/space'
import { aperture, submerged } from '@/world/space/links'
import { facePressure, injectLiquid } from '@/simulation/space/liquid'
import { cellId, ground, solid, adjacent, opposite, panelAt, siteOf, FACES } from '@/world/space/geometry'
import { plan } from '@/world/space/plan'
import { editSpace, type Edit } from '@/world/space/edit'
import { showToast } from '../hud'
import { holdTime, suspended, stamp, workshop as ws, type Preview } from './state'

export function editing() {
  return ws.open && ws.page === 'edit' && !suspended()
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

// Construction decisions use the same occupied cells from either side
// of a face. These warnings are advisory; the transaction is checked again
// at confirmation, including support, water displacement and refund rules.
function exposure(edits: Edit[], preview: Preview) {
  const w = game.world,
    s = w.space
  let pressure = 0,
    hot = 0,
    wet = false
  function inspect(id: number, dir: Face, height = 0) {
    if (solid(w, id)) return
    const liquid = s.liquids.get(id)
    const air = readAir(game, id)
    const covered = !!liquid && submerged(w, id, dir, height)
    const t = Math.max(...(liquid?.layers.map((l) => l.temp) ?? []), s.deposits.get(id)?.temp ?? 0, air.temp)
    const absolute = facePressure(game, id, dir, height)
    if (covered) wet = true
    hot = Math.max(hot, t)
    pressure = Math.max(pressure, absolute)
    if ((ws.tool === 'remove' || ws.tool === 'panel') && (covered || t >= 80 || absolute > 1.15)) {
      // Highlight both sides of this actual opening. Show a transfer
      // direction only where the pressure head supports it.
      preview.risk.add(id)
      const other = adjacent(s, id, dir)
      if (other >= 0 && !solid(w, other)) {
        preview.risk.add(other)
        if (absolute > facePressure(game, other, opposite[dir], height) + 0.001)
          preview.arrows?.set(other, dir)
      }
    }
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
    wet ? '可能泄液' : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

export function previewEdit(start: Position, end: Position, trace?: Preview['trace']) {
  if (!editing()) return
  const level = game.world.level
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
    p.message = message
  }
  if (ws.tool === 'pour') {
    const n = pour(end, true)
    if (!n) return stop(!game.runtime.creativeMode ? '投料仅限创造模式' : '空间不足或背压过高')
    p.count = 1
    p.message = describeFeed(n)
    holdTime()
    return
  }
  const job = plan(game.world, { ...ws, trace, level: ws.z, start, end, tool: ws.tool })
  const { edits, blocked, skipped, wet, breach } = job
  p.skipped = skipped
  p.commands = edits
  p.blocked = new Set(blocked.keys())
  if (blocked.size)
    return stop((blocked.size > 1 ? blocked.size + ' 处受阻 · ' : '') + [...blocked.values()][0])
  const result = editSpace(game, edits, true)
  if (!result.ok) {
    const at = result.cell == null ? null : siteOf(result.cell)
    return stop((at ? formatLevel(at.z) + ' · ' : '') + result.reason, result.cell)
  }
  if (!result.count)
    return stop(
      ws.tool === 'grade'
        ? '已达到或低于目标标高'
        : ws.tool === 'tunnel'
          ? '选区已经挖空，请选岩壁'
          : ws.tool === 'remove'
            ? '请点选要拆除的板面'
            : ws.tool === 'panel'
              ? '请调整接口或材料参数'
              : '这里已有板材，请选择空面',
    )
  p.count = result.count
  p.cost = result.cost
  p.draft = result.draft
  p.water = !!wet.size
  p.risk = new Set([...wet, ...breach])
  p.arrows = job.arrows
  const risk = exposure(edits, p)
  if (p.water)
    p.message =
      ws.tool === 'dredge' ? '挖深后液体会下沉' : job.river ? '挖通后河水会流入' : '挖通后液体会流入'
  else if (risk) p.message = risk
  else if (breach.size) p.message = '将与邻近空腔贯通'
  p.warning = !!p.message
  if (!p.message && skipped.size)
    p.message = skipped.size + (ws.tool === 'grade' ? ' 格已达标或偏低' : ' 处已跳过')
  holdTime()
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
  if (['remove', 'dig', 'tunnel', 'grade', 'dredge'].includes(ws.tool)) sfxDemolish()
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
