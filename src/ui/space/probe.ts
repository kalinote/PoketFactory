import { METRIC, depthM, faceAreaM2, cellCenterM } from '@/data/scale'
import { AREA } from '@/data/atmosphere'
import { game } from '@/app/session'
import { occupiedLevels } from '@/world/space/levels'
import { needsDrain } from '@/world/placement'
import { P_ATM_BAR } from '@/data/balance'
import { BUILDING_NAMES } from '@/data/buildings'
import { solidName } from '@/data/phase'
import { FLUIDS } from '@/data/fluids'
import { faceNames, fittings, formatLevel, plates } from '@/data/structure'
import { readAir } from '@/simulation/environment/air'
import { accounting, bubblePoint, layerReadings, num, portRates } from './readings'
import { facePressure, surface } from '@/simulation/space/liquid'
import {
  adjacent,
  buildingAt,
  cellId,
  cellVolume,
  DOWN,
  depositAt,
  FACES,
  gasVolume,
  heightOf,
  lakeCell,
  panelAt,
  siteOf,
  solid,
  liquidAt,
} from '@/world/space/geometry'
import { compartment, residence } from '@/world/space/compartments'
import { grainVolume } from '@/world/space/geometry'
import { aperture, traceRegion, clearance } from '@/world/space/links'
import { basin, faults, type Fault } from '@/world/space/survey'
import { element } from '../dom'
import { portDetail, portMedia, showSpill } from './hydraulics'
import { workshop as ws } from './state'

export function selectedId() {
  return ws.focus ? cellId(ws.focus.x, ws.focus.y, ws.z) : -1
}

function geometry(id: number) {
  const w = game.world,
    s = w.space
  const shell = compartment(w, id)
  const survey = shell.escape ? traceRegion(w, id) : shell
  const pool = shell.escape ? basin(w, id) : null
  const cells = pool?.cells.length ? pool.cells : shell.escape ? [id] : shell.cells
  return {
    s,
    rev: s.revision,
    gates: s.gateRevision,
    id,
    cells,
    capacity: pool?.capacity || (!shell.escape ? shell.capacity : 0),
    escape: survey.escape,
    ports: shell.ports,
  }
}
let cached: ReturnType<typeof geometry> | undefined
function region(id: number) {
  const s = game.world.space
  if (
    s.deposits.size ||
    s.grains.size ||
    cached?.id !== id ||
    cached?.s !== s ||
    cached.rev !== s.revision ||
    cached.gates !== s.gateRevision
  )
    cached = geometry(id)
  return cached
}

function portFocus(action: Fault) {
  const { x, y, z } = siteOf(action.id)
  return (
    '<button class="z-link" data-go="' +
    action.id +
    '" data-dir="' +
    action.dir +
    '">' +
    action.reason +
    ' · ' +
    formatLevel(z) +
    ' (' +
    (x + 1) +
    ', ' +
    (y + 1) +
    ') ' +
    faceNames[action.dir] +
    '面　›</button>'
  )
}
const stat = (label: string, value: string) =>
  '<div><small>' + label + '</small><strong>' + value + '</strong></div>'

function diagnose(id: number) {
  const w = game.world,
    s = w.space
  const survey = region(id)
  // Read the free surface beneath a hatch, even when there are several
  // empty storeys of headspace. Never look through a plate or a solid.
  let base = id
  for (let at = id; at >= 0; at = adjacent(s, at, DOWN)) {
    if (solid(w, at)) break
    if (liquidAt(s, at) > 1e-7) {
      base = at
      break
    }
    if (panelAt(s, at, DOWN) || s.deposits.has(at)) break
  }
  while (base >= 0) {
    const lower = adjacent(s, base, DOWN)
    if (
      s.deposits.has(base) ||
      !aperture(panelAt(s, base, DOWN)) ||
      liquidAt(s, lower) < cellVolume(w, lower) - 1e-7
    )
      break
    base = lower
  }
  const column = surface(game, base)
  const pocket = gasVolume(w, id) > 1e-7 ? id : column.id
  const a = readAir(game, pocket)
  const p = panelAt(s, id, ws.dir)
  const building = buildingAt(w, id)
  const upper = s.liquids.get(column.source)?.layers.at(-1)
  const current = s.currents.get(id) ?? s.currents.get(column.source)
  const metric = s.scale === METRIC
  const speed = current?.speeds?.reduce<number | undefined>((best, ms, i) => {
    const rate = current.faces?.[i]
    return rate && Math.abs(rate) === current.rate ? Math.abs(ms) : best
  }, undefined)
  let total = 0,
    phase = 0,
    volume = 0
  const included = new Set(survey.cells)
  for (const cell of included) {
    total += liquidAt(s, cell)
    volume += gasVolume(w, cell)
    phase += s.phaseRates.get(cell) ?? 0
  }
  const mixture = Object.entries(a.fractions)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .map(
      ([k, n]) =>
        (FLUIDS[k]?.name ?? k) +
        ' ' +
        (FLUIDS[k]?.formula ?? '') +
        ' ' +
        (n < 0.0001 ? '&lt;0.01' : num(100 * n, 2)) +
        '%',
    )
    .join(' · ')
  const level = heightOf(base) + column.depth
  const liquidDepth = Math.max(0, column.depth - depthM(depositAt(s, base), cellVolume(w, base)))
  const capacity = solid(w, id) ? 0 : survey.capacity || cellVolume(w, id)
  const airId = pocket === id ? '' : ' · ' + formatLevel(heightOf(pocket))
  const label = !survey.escape ? '围合容积' : survey.capacity ? '蓄液上限' : '当前格容'
  const alert =
    s.phaseLimit.get(id) ??
    (!a.volumeL
      ? '空间已满 · 无气相缓冲'
      : a.pressure > 3.5
        ? '高压 · 检查泄放通路'
        : a.pressure < 0.05
          ? '低压 · 检查补气通道'
          : '')
  const rows = [
    stat('绝压' + airId, a.volumeL ? num(a.pressure, 4) + ' bar' : '无气相'),
    stat(
      metric ? '液深 · 液面标高' : '液面高度 · 标高',
      liquidDepth
        ? num(liquidDepth, 3) + (metric ? ' m · ' : ' 格 · ') + num(level, 2) + (metric ? ' m' : '')
        : '无液体',
    ),
    stat('库存 / ' + label, num(total) + ' / ' + num(capacity, 0) + ' L'),
    stat('气相空间 · 气温', num(volume, 0) + ' L · ' + num(a.temp) + ' °C'),
    stat(
      '表层温度 / 泡点',
      (upper ? num(upper.temp) : '—') +
        ' / ' +
        (upper ? bubblePoint(upper.fluids, column.pressure) : '—') +
        ' °C',
    ),
    stat(
      '表压 · ' + (phase < 0 ? '冷凝' : '汽化'),
      num(a.pressure - P_ATM_BAR, 3) + ' bar · ' + num(Math.abs(phase), 3) + ' L/s',
    ),
  ]
  if (!survey.escape && total) {
    const seconds = residence(w, included)
    rows.push(
      stat('分仓 · ' + included.size + ' 格 · 估算停留', seconds === null ? '停滞' : num(seconds, 1) + ' s'),
    )
  }
  if (metric) {
    const center = cellCenterM(siteOf(id))
    rows.push(stat('本格液体 · 沉积', num(liquidAt(s, id), 1) + ' / ' + num(depositAt(s, id), 1) + ' L'))
    if (p) rows.push(stat('板面积 · 朝向', num(faceAreaM2(p.dir), 2) + ' m² · ' + faceNames[ws.dir]))
    else
      rows.push(
        stat(
          '本格空腔 · 格底标高',
          num(solid(w, id) ? 0 : cellVolume(w, id), 0) + ' L · ' + heightOf(id) + ' m',
        ),
      )
    rows.push(stat('格心 X · Y · Z (m)', [center.x, center.y, center.z].join(' · ')))
  }
  const meter = survey.capacity ? Math.min(100, (100 * total) / survey.capacity) : 0
  const ports = [...survey.ports].map((code) => ({ id: Math.floor(code / 6), dir: FACES[code % 6]! }))
  const near = ports.flatMap(({ id, dir }) => {
    const port = panelAt(s, id, dir)
    if (!port) return []
    const value =
      port.fitting === 'heat'
        ? num(port.heat ?? 0, 0) + ' 热量/s'
        : num(Math.abs(port.rate ?? 0), 2) + (port.medium === 'liquid' ? ' L/s' : ' SL/s')
    return [portFocus({ id, dir, reason: fittings[port.fitting].name + ' ' + value })]
  })
  const warning = faults(w).find((f) => included.has(f.id))
  const hasOpening = ports.some(({ id, dir }) => aperture(panelAt(s, id, dir)))
  const exitFace = survey.escape ?? (hasOpening ? traceRegion(w, pocket, 'gas').escape : null)
  const exit = exitFace
    ? portFocus({ ...exitFace, reason: '通向室外' })
    : hasOpening
      ? '阀孔已开 · 气路被液封或隔板阻断'
      : '已围合 · 无开放面'
  const spill = showSpill(id)
  const portView = p && p.fitting !== 'wall' && p.fitting !== 'heat' ? portDetail(p, id) : null
  const port = p
    ? '<strong>' +
      faceNames[ws.dir] +
      '面 · ' +
      plates[p.material].name +
      ' · ' +
      fittings[p.fitting].name +
      '</strong>' +
      '　' +
      num(p.temp) +
      ' °C<br>' +
      (id === p.cell ? (p.message ?? '') : (portView?.flow ?? '')) +
      (p.fitting === 'wall' || p.fitting === 'heat'
        ? ' · 向内热流 ' + num((p.cell === id ? p.heat : p.otherHeat) ?? 0) + ' /s'
        : ' · ' +
          num((p.opening ?? 1) * 100, 2) +
          '% · ' +
          num((p.cell === id ? 1 : -1) * (p.rate ?? 0), 2) +
          (p.medium === 'liquid' ? ' L/s' : ' SL/s')) +
      portRates(p, id) +
      (p.span && p.dir < 4 ? ' · 畅通截面 ' + num(100 * clearance(w, p.cell, p.dir, p), 1) + '%' : '') +
      (p.fitting === 'tap' || p.fitting === 'valve' || p.fitting === 'inlet' || p.fitting === 'outlet'
        ? ' · 孔位绝压 ' + num(facePressure(game, id, ws.dir, p.height), 3) + ' bar'
        : '') +
      (p.back != null ? ' · 背压 ' + num(p.back, 3) + ' bar' : '')
    : '此面未铺板'
  return (
    (alert ? '<div class="z-alert">' + alert + '</div>' : '') +
    (warning ? portFocus(warning) : '') +
    (portView
      ? '<div class="z-block">' +
        portView.bar +
        portView.diff +
        '<br>' +
        portView.flow +
        ' · ' +
        portView.gas +
        '<br>' +
        portView.wet +
        '<br>' +
        portMedia(id, ws.dir, p!) +
        (p?.bubbleArea ? '<br>鼓泡接触 ' + num(p.bubbleArea, 3) + ' m²' : '') +
        '</div>'
      : '') +
    (spill
      ? '<button class="z-link" data-act="sill">' + spill.levels + '<br>' + spill.tip + ' ›</button>'
      : '') +
    (s.grains.has(id)
      ? '<div class="z-block">颗粒 ' +
        num(grainVolume(s, id), 4) +
        ' L<br>' +
        s.grains
          .get(id)!
          .map(
            (a) =>
              (a.face !== undefined ? '截留' : a.line ? '管内' : a.settled ? '沉降' : '悬浮') +
              ' · ' +
              solidName(a.key) +
              ' · ' +
              a.um +
              ' μm · ' +
              num(a.amount, 4) +
              ' L',
          )
          .join('<br>') +
        '</div>'
      : '') +
    layerReadings(id) +
    '<div class="z-stats">' +
    rows.join('') +
    '</div>' +
    '<div class="z-gauge"><i style="width:' +
    meter +
    '%"></i></div>' +
    '<div class="z-note">' +
    (mixture || '无气体') +
    '</div>' +
    '<div class="z-block">' +
    port +
    '<br>' +
    exit +
    '</div>' +
    (building
      ? '<button class="z-link" id="zDevice">查看' + BUILDING_NAMES[building.type] + '　›</button>'
      : '') +
    (building && needsDrain(game, building)
      ? '<button class="z-link" id="zDrain">拆前排放 · 释放到本格　›</button>'
      : '') +
    near.join('') +
    '<div class="z-note">本格净液流 ' +
    num(s.flows.get(id) ?? 0, 2) +
    ' L/s' +
    (current ? ' · 流向' + faceNames[current.dir] + '面' : '') +
    (metric && speed !== undefined ? ' · ' + num(speed, 3) + ' m/s' : '') +
    ' · 库存 ' +
    num(liquidAt(s, id), 2) +
    ' L</div>'
  )
}

const lastMarkup = new WeakMap<HTMLElement, string>()
export function refreshProbe() {
  const w = game.world,
    s = w.space
  const id = selectedId()
  const status =
    id < 0
      ? '点选一个格子'
      : solid(w, id)
        ? lakeCell(w, id)
          ? '天然水域 · 岸边可开渠'
          : '实心地层 · 挖掘可形成空腔'
        : diagnose(id)
  const body = element('zReading')
  const ledger = s.ledger
  let html =
    status +
    '<div class="z-note">全场累计 · 进液 ' +
    num(ledger.pipeIn) +
    ' L · 出液 ' +
    num(ledger.pipeOut) +
    ' L · 水域净输入 ' +
    num(ledger.lakeIn - ledger.lakeOut) +
    ' L<br>汽化 ' +
    num(ledger.vaporized, 3) +
    ' L · 冷凝 ' +
    num(ledger.condensed, 3) +
    ' L · 排气 ' +
    num(ledger.gasOut, 0) +
    ' SL</div>' +
    accounting(id >= 0 && !solid(w, id) ? id : -1)
  if (s.hydrology && id >= 0) {
    const h = s.hydrology,
      xy = id % AREA
    const depth = h.beds.get(xy)
    const b = h.boundaries.find((b) => b.xy === xy)
    if (depth !== undefined) {
      const source = b
        ? { legacy: '旧厂兼容供水', spring: '泉眼', outflow: '下游', headwater: '上游' }[b.kind] +
          ' · 限流 ' +
          num(b.limit) +
          ' L/s · 累计 ' +
          num(b.total) +
          ' L'
        : h.channel.has(xy)
          ? '河道'
          : '天然湖盆'
      html +=
        '<div class="z-note">' +
        source +
        (depth ? ' · 初始河床 ' + formatLevel(-depth) : ' · 保留原有地下工程') +
        '</div>'
    }
    const initial = Object.values(h.initial).reduce((n, v) => n + v, 0)
    html +=
      '<div class="z-note">天然水域初始库存 ' +
      num(initial) +
      ' L · 来水 ' +
      num(ledger.lakeIn) +
      ' L · 出流 ' +
      num(ledger.lakeOut) +
      ' L</div>'
  }
  if (s.levels.size) {
    const power = occupiedLevels(w)
      .sort((a, b) => b.level - a.level)
      .map(({ level, powerState }) => {
        const { totalSupply, totalDemand } = powerState
        if (!totalSupply && !totalDemand) return ''
        return (
          '<button class="z-link" data-plane="' +
          level +
          '">' +
          formatLevel(level) +
          '　' +
          num(totalSupply) +
          ' / ' +
          num(totalDemand) +
          ' kW' +
          (totalSupply < totalDemand ? ' · 供电不足' : '') +
          '　›</button>'
        )
      })
      .join('')
    if (power) html += '<div class="z-block">分层电网 · 供电 / 需求' + power + '</div>'
  }
  if (s.enabled) {
    const issue = faults(w).find((f) => f.id !== id)
    if (issue) html += portFocus(issue)
  }
  if (!body.matches(':active') && lastMarkup.get(body) !== html) {
    lastMarkup.set(body, html)
    const opened = body.querySelector('#zBalance[open]')
    const focused = document.activeElement?.closest('#zBalance')
    body.innerHTML = html
    if (opened) body.querySelector('#zBalance')?.setAttribute('open', '')
    if (focused) body.querySelector('summary')?.focus({ preventScroll: true })
  }
}
