import { logicSnapshot } from '@/simulation/fluid/logic'
import { inserts } from '@/data/interfaces'
import { game, command } from '@/app/session'
import { isContainer } from '@/buildings/guards'
import type { Amounts } from '@/core/types/material'
import type { Face, Panel } from '@/core/types/space'
import { FLUIDS } from '@/data/fluids'
import { BUILDING_NAMES } from '@/data/buildings'
import { sampleLiquid, sampleSlit } from '@/simulation/space/matter'
import { readAir } from '@/simulation/environment/air'
import { submerged, slot, clearance } from '@/world/space/links'
import { faceNames, formatLevel } from '@/data/structure'
import { freeLevel, portView, spillView } from '@/simulation/hydraulics/inspection'
import { controlPoint, measure, readingText } from '@/simulation/fluid/probes'
import {
  adjacent,
  buildingAt,
  cellVolume,
  DOWN,
  opposite,
  panelAt,
  siteOf,
  heightOf,
  solid,
  UP,
} from '@/world/space/geometry'
import { element } from '../dom'
import { workshop as ws } from './state'
import { num } from './readings'

// Read the same height interval as the actual connection. A submerged
// pipe is sealed from the water around it, so show its own contents.
export function portMedia(
  cell: number,
  dir: Face,
  p: Pick<Panel, 'height' | 'span' | 'opening' | 'fitting'>,
) {
  const w = game.world,
    s = w.space
  const geometry = { height: p.height, span: p.span, opening: p.opening, fitting: p.fitting, dir }
  const { lo, hi } = slot(geometry)
  function main(stock: Amounts | undefined) {
    if (!stock) return ''
    const keys = Object.keys(stock)
      .filter((k) => stock[k]! > 0)
      .sort((a, b) => stock[b]! - stock[a]!)
    const first = keys[0]
    if (!first) return ''
    return (FLUIDS[first]?.name ?? '未知介质') + (keys.length > 1 ? '为主' : '')
  }
  function medium(id: number, d: Face, line: boolean) {
    if (id < 0) return '外界'
    if (solid(w, id)) return '地层'
    if (line) {
      const b = buildingAt(w, id)
      if (!b) return '未接管'
      if (isContainer(b)) return '管内' + (main(b.fluids) || main(b.held) || '空')
      return BUILDING_NAMES[b.type]
    }
    if (!clearance(w, id, d, geometry) && p.opening) return '已封堵'
    const cap = cellVolume(w, id)
    if (d < UP && p.span && hi > lo) {
      const parts = sampleSlit(s, id, lo * cap, hi * cap)
      const names = [...new Set(parts.map((v) => main(v.part.fluids)))]
      if (names.length) {
        if (!submerged(w, id, d, hi - 1e-9)) names.push('气相')
        return names.join('/')
      }
    }
    const raised = d === DOWN && p.fitting === 'riser'
    if (submerged(w, id, raised ? 0 : d, lo)) {
      const fluid = sampleLiquid(s, id, d >= UP && !raised ? 0 : lo * cap, d === UP)
      if (fluid) return main(fluid.fluids)
    }
    return main(readAir(game, id).fractions) || '无气体'
  }
  if (p.fitting === 'spill')
    return (
      '液体单向下落 · ' +
      (sampleLiquid(s, cell, p.height * cellVolume(w, cell)) ? '液位已过堰' : '等待液位过堰')
    )
  const src = medium(cell, dir, p.fitting === 'pipe')
  const dst = medium(adjacent(s, cell, dir), opposite[dir], p.fitting !== 'valve' && !inserts[p.fitting])
  const way = p.fitting === 'inlet' ? ' ← ' : p.fitting === 'outlet' ? ' → ' : ' ⇄ '
  return '内侧 ' + src + way + '外侧 ' + dst
}

export function portDetail(p: Panel, id = p.cell) {
  const v = portView(game, p)
  if (id !== p.cell && v.outside !== undefined) {
    const inside = v.inside
    v.inside = v.outside
    v.outside = inside
    v.liquid *= -1
    v.gas *= -1
  }
  const direction = (n: number) => (n > 0 ? '向外 ' : n < 0 ? '向内 ' : '')
  const flow = direction(v.liquid) + num(Math.abs(v.liquid), 2) + ' L/s'
  const gas = direction(v.gas) + num(Math.abs(v.gas), 2) + ' SL/s'
  const wet =
    v.wetArea === undefined
      ? v.wet
        ? '已浸没'
        : '孔口干燥'
      : '浸液 ' + num(v.wetArea, 3) + ' / ' + num(v.area!, 3) + ' m²'
  const outside = v.outside === undefined ? '无通路' : num(v.outside, 4)
  const diff = v.outside === undefined ? '' : ' · 压差 ' + num(v.inside - v.outside, 4) + ' bar'
  const bar = '绝压 · 内 ' + num(v.inside, 4) + '　外 ' + outside + ' bar'
  return { bar, flow, gas, wet, diff, v }
}
function panelMessage(p: Panel, id: number) {
  if (p.fitting === 'charge')
    return { label: '整件进出', rate: '料床', message: p.message ?? '面外接传送带', action: '' }
  const { bar, flow, gas, wet, v } = portDetail(p, id)
  if (p.fitting === 'spill')
    return { label: bar, rate: flow, message: p.message ?? '等待液位过堰', action: '' }
  const spec = inserts[p.fitting]
  if (spec) {
    const reason =
      !v.area && v.area !== undefined
        ? p.clog === 1
          ? '已堵塞 · 从下游反冲洗'
          : !p.opening || !p.porosity
            ? '已关闭 · 调大开度'
            : '沉积封住开口'
        : p.bubbleArea
          ? '鼓泡接触 ' + num(p.bubbleArea, 3) + ' m²'
          : p.clog
            ? '滤网积料 · 反向供液可冲洗'
            : spec.disperse && v.wetArea
              ? '鼓泡需克服液柱压力'
              : v.liquid || v.gas
                ? '双向通行 · 随压差流动'
                : '等待液位或压差变化'
    return { label: wet, rate: flow + '　' + gas, message: reason, action: '' }
  }
  const drive = p.control
  const live = drive && !drive.manual
  let status = p.message
  let action = '自动控制'
  if (p.fitting === 'valve') {
    status = wet
    if (drive) {
      const probe = measure(game, controlPoint(drive, heightOf(p.cell)), drive.signal, drive.component)
      action = drive.manual
        ? '自动暂停'
        : !p.driveRatio
          ? '失电保护'
          : probe.value === null
            ? '检查测点'
            : '自动中'
      const backup = ' · 保护位 ' + num((drive.failOpen ?? 0) * 100) + '%'
      status = drive.manual
        ? '手动接管 · 自动暂停'
        : !p.driveRatio
          ? '闸门失电' + backup
          : probe.value === null
            ? (probe.reason ?? '信号丢失') + backup
            : readingText(drive.signal, p.signalValue ?? probe.value) +
              ' · ' +
              (drive.remaining ? '等待 ' + num(drive.remaining) + ' s' : drive.running ? '开闸' : '关闸')
    }
  } else if (!v.liquid && !v.gas && p.fitting === 'tap' && !v.wet && p.opening) {
    status = '孔口干燥 · 降低孔位或向池内供液'
  }
  const note = live && v.area !== undefined ? ' · ' + wet : ''
  return {
    label: bar,
    rate: flow + (p.fitting === 'tap' ? '' : '　' + gas),
    message: (status ?? '') + note,
    action,
  }
}

let shown: Panel | undefined
export function refreshFlow(id: number) {
  const row = element('zFlow')
  const p = ws.page === 'inspect' && !ws.sheet && ws.hit ? panelAt(game.world.space, id, ws.dir) : undefined
  row.hidden = !p || p.fitting === 'wall'
  if (row.hidden || !p) {
    shown = undefined
    return
  }
  const drop = p.fitting === 'spill'
  const heat = p.fitting === 'heat'
  const gate = p.fitting === 'valve' || drop || heat
  if (p !== shown) {
    shown = p
    row.innerHTML =
      '<div class="flow-readout"><strong></strong><span></span><small></small></div>' +
      (gate
        ? '<div class="gate-controls"><label><output></output><input type="range" id="gateLift" aria-label="闸门开度" min="0" max="100" step="1"></label><button data-act="wire"></button></div>'
        : '')
    if (gate) {
      const slider = element('gateLift', 'input')
      if (heat) slider.setAttribute('aria-label', '导热开度')
      if (drop) {
        slider.step = '0.01'
        slider.setAttribute('aria-label', '降液口开度')
        row.querySelector('button')!.dataset.act = 'measureFlow'
      }
      slider.oninput = (event) => {
        event.stopPropagation()
        if (
          (p.control && (!p.control.manual || !!p.control.logic)) ||
          panelAt(game.world.space, id, ws.dir) !== p
        )
          return
        p.opening = slider.valueAsNumber / 100
        p.targetOpening = undefined
        ws.undo = null
        game.world.space.revision++
        command()
        refreshFlow(id)
      }
      slider.onchange = (event) => {
        event.stopPropagation()
        game.emit({ type: 'save' })
      }
    }
  }
  const a = heat
    ? {
        rate: num(p.heat ?? 0) + ' 热量/s',
        label: '导热接头',
        message: p.control?.locked ? '保护锁定' : p.control && !p.driveRatio ? '驱动失电' : (p.message ?? ''),
        action: p.control ? '查看控制' : '自动控制',
      }
    : panelMessage(p, id)
  if (p.control?.logic) {
    a.action = p.control.locked ? '保护锁定' : '查看控制'
    a.message =
      (!p.driveRatio ? '驱动失电 · ' : '') +
      logicSnapshot(game, game.world.space.nodes ?? [], 0).decide(p.control).reason
  }
  row.querySelector('strong')!.textContent = a.rate
  row.querySelector('span')!.textContent = a.label
  row.querySelector('small')!.textContent = a.message
  if (gate) {
    const percent = num(p.opening * 100, drop ? 2 : 1) + '%'
    const slider = element('gateLift', 'input')
    slider.disabled = !!p.control && (!p.control.manual || !!p.control.logic)
    if (document.activeElement !== slider || slider.disabled) slider.value = String(p.opening * 100)
    row.querySelector('output')!.textContent = percent
    row.querySelector('button')!.textContent = drop ? '计量' : a.action
  }
}

// Show only when there is an actual pool. Sampling from a slice above
// its waterline should still find the nearest free column below it.
export function showSpill(id: number) {
  const column = freeLevel(game, id)
  if (!column?.wet) return
  const info = spillView(game, id, column)
  if (!info?.wet || !info.sill || info.capacity <= 0) return
  const { sill, downstream, level, height, gap } = info
  const pos = siteOf(sill.from)
  const tail = downstream?.wet ? num(downstream.level, 2) + ' m' : '干燥'
  const margin = gap > 0 ? '还差 ' + num(gap, 2) + ' m' : '高出 ' + num(-gap, 2) + ' m'
  return {
    sill,
    pos,
    height,
    levels: '池面 ' + num(level, 2) + ' m · 出口外侧 ' + tail,
    tip: '最低溢流处 ' + num(height, 2) + ' m · ' + margin,
    address: formatLevel(pos.z) + ' (' + (pos.x + 1) + ', ' + (pos.y + 1) + ') ' + faceNames[sill.dir] + '面',
  }
}
