import { observeTrials } from './trials'
import { isContainer } from '@/buildings/guards'
import { getBuildingPowerDemand, isStopped } from '@/buildings/kinds'
import { isPortClosed } from '@/buildings/masks'
import type { Project, Study } from '@/core/types/engineering'
import type { GameState } from '@/core/types/game'
import type { Face, Panel, Space } from '@/core/types/space'
import { AREA } from '@/data/atmosphere'
import { COLS } from '@/data/balance'
import { surface } from '@/simulation/space/liquid'
import {
  adjacent,
  buildingAt,
  FACES,
  heightOf,
  liquidAt,
  opposite,
  panelAt,
  siteOf,
  solid,
  validCell,
} from '@/world/space/geometry'
import { joint } from '@/world/space/lines'
import { aperture, clearFace, roomOpening, slot, submerged, traceRegion } from '@/world/space/links'

export const projects = {
  intake: { name: '引水入池', seconds: 3, steps: ['点接收池，或选对角两格圈定池区'] },
  gravity: { name: '停泵供液', seconds: 5, steps: ['点收液处，或选对角两格圈定接收区'] },
  flood: {
    name: '守住厂区',
    seconds: 5,
    steps: ['点进水渠的测流格', '点下游泄流格', '点保护格，可再选对角圈定厂区'],
  },
  boiler: { name: '锅炉自动补水', seconds: 120, steps: ['点锅炉内的池底，可切层选取'] },
  wheel: { name: '落差取功', seconds: 5, steps: ['点带负载的水轮，可再点负责回水的泵'] },
} as const
export interface StudyReading {
  status: string
  focus: number
  flow?: number
  out?: number
  dir?: Face | 'pipe' | 'source'
  depth?: number
  load?: number
  cost?: number
  margin?: number
  volume?: number
}
const latest = new WeakMap<Study, StudyReading>()
export const studyReading = (p: Study) => latest.get(p)
// These readings drive an open inspector, but never participate in solving
// or persistence. Bind the last confirmed sample to the displayed study.
export function displayStudy(p: Study, value: StudyReading | undefined) {
  if (value) latest.set(p, value)
  else latest.delete(p)
}
export function validStudy(s: Space, p: Study) {
  const n = projects[p.kind].steps.length
  if (
    p.points.length < n ||
    p.points.length > n + Number(p.kind !== 'boiler') ||
    !p.points.every((id) => validCell(s, id))
  )
    return false
  if (p.kind === 'boiler')
    return p.low !== undefined && p.high !== undefined && p.low >= 0 && p.high > p.low && p.high <= 65
  if (p.kind === 'flood' && p.points[0]! % AREA === p.points[1]! % AREA) return false
  return true
}
export function startStudy(game: GameState, kind: Project, points: number[], low = 0.001, high = 0.98) {
  const p: Study = {
    kind,
    points: [...points],
    seconds: 0,
    best: 0,
    done: false,
    liters: 0,
    steam: 0,
    netKJ: 0,
    baseline: 0,
    sampled: 0,
    gap: 0,
    recovered: false,
    dry: false,
  }
  if (kind === 'boiler') Object.assign(p, { low, high })
  if (!validStudy(game.world.space, p)) return
  const list = game.progress.studies ?? []
  game.progress.studies = [p, ...list.filter((a) => a.kind !== kind)]
  return p
}
export function stopStudy(g: GameState, kind: Project) {
  const rest = g.progress.studies?.filter((p) => p.kind !== kind)
  g.progress.studies = rest?.length ? rest : undefined
}

// The perimeter follows the selected columns. Do not credit internal
// redistribution, condensation, terraforming or a receipt a pipe refused.
function zone(a: number, b = a) {
  const from = siteOf(a),
    to = siteOf(b)
  const x1 = Math.min(from.x, to.x),
    x2 = Math.max(from.x, to.x)
  const y1 = Math.min(from.y, to.y),
    y2 = Math.max(from.y, to.y)
  const min = Math.min(from.z, to.z)
  function inside(id: number) {
    if (id < 0 || heightOf(id) < min) return false
    const x = id % COLS,
      y = Math.floor((id % AREA) / COLS)
    return x >= x1 && x <= x2 && y >= y1 && y <= y2
  }
  return { inside, x1, x2, y1, y2, min }
}
function rate(s: Space, dt: number, a: number, b = a) {
  const { inside } = zone(a, b)
  let incoming = 0,
    out = 0,
    free = 0,
    passive = 0,
    powered = 0,
    volume = 0
  let dir: StudyReading['dir'],
    dominant = 0
  function add(q: number, d: StudyReading['dir']) {
    if (q > 0) incoming += q
    else out -= q
    if (q > dominant) {
      dominant = q
      dir = d
    }
  }
  for (const [id, c] of s.currents) {
    if (!inside(id) || !c.faces) continue
    for (const side of FACES) {
      const q = c.faces[side]
      if (!q || inside(adjacent(s, id, side))) continue
      add(q, side)
      if (q > 0) free += q
    }
  }
  for (const m of s.meters ?? []) {
    if (!inside(m.id)) continue
    if (m.kind === 'passive') {
      if (m.from !== undefined && !inside(m.from)) {
        passive += m.liters / dt
        volume = Math.max(volume, m.pipeVolume ?? 0)
      }
    } else if (m.kind === 'boost') powered += m.liters / dt
    else add(m.liters / dt, m.kind)
  }
  return { incoming, out, net: incoming - out, free, passive, powered, volume, dir }
}
function sustain(p: Study, dt: number, valid: boolean, proof = true) {
  p.seconds = valid ? p.seconds + dt : 0
  p.best = Math.max(p.best, p.seconds)
  if (valid && proof && p.seconds + 1e-6 >= projects[p.kind].seconds) p.done = true
}

function supply(g: GameState, p: Study, dt: number): StudyReading {
  const s = g.world.space,
    focus = p.points[0]!
  const r = rate(s, dt, focus, p.points[1])
  const gravity = p.kind === 'gravity'
  // A passive meter exists only when the receiver actually accepted
  // and a distinct upstream inventory replenished the moving column.
  const flow = gravity ? r.passive + r.free : r.net
  const boosted = gravity && r.powered > 1e-6
  const valid = !boosted && flow > 1e-5
  p.liters = valid ? p.liters + flow * dt : 0
  const volume = gravity && !r.free ? r.volume : 0
  sustain(p, dt, valid, p.liters > volume)
  const status = boosted
    ? '仍在泵送 · 先停增压泵'
    : valid
      ? p.liters <= volume
        ? '继续供液，排除管存'
        : gravity
          ? '无动力持续到液'
          : '池内净流入'
      : gravity && r.incoming
        ? '未见连续液柱 · 查高点和上游'
        : r.incoming
          ? '流出不小于流入'
          : '未进液 · 检查孔高、来水和背压'
  return { status, focus, flow, dir: r.dir, volume }
}

// The downstream gauge must lie on the same wet passage. A second
// unrelated river on the map cannot certify a blocked spillway.
function communicates(g: GameState, a: number, b: number) {
  const w = g.world,
    s = w.space
  const queue = [a],
    seen = new Set(queue)
  for (const id of queue) {
    if (id % AREA === b % AREA && liquidAt(s, id) > 0) return true
    for (const side of FACES) {
      const n = adjacent(s, id, side)
      if (n < 0 || seen.has(n) || solid(w, n)) continue
      const panel = panelAt(s, id, side)
      if (!aperture(panel) || !clearFace(w, id, side, n, panel) || !roomOpening(w, id, n, side)) continue
      // A dry sill or a frozen shaft is not connected just because
      // there is a wet cell on the other side of the wall.
      const crossing = (s.currents.get(id)?.faces?.[side] ?? 0) < 0
      if (!crossing && side < 4 && !submerged(w, id, side, panel ? slot(panel).lo : 0)) continue
      if (liquidAt(s, n) <= 0 && side !== 5) continue
      seen.add(n)
      queue.push(n)
    }
  }
  return false
}
function flood(g: GameState, p: Study, dt: number): StudyReading {
  const [a, b, c, d] = p.points as [number, number, number, number?]
  const s = g.world.space
  const inlet = rate(s, dt, a).incoming
  const exit = rate(s, dt, b).incoming
  const area = zone(c, d)
  let soaked = -1
  for (const id of s.liquids.keys())
    if (area.inside(id) && liquidAt(s, id) > 0.01) {
      soaked = id
      break
    }
  // Establish two seconds of inlet baseline, then compare moving one-
  // second means. One wave through the outlet is not flood protection.
  if (p.sampled < 2 - 1e-6) {
    p.baseline = (p.baseline * p.sampled + inlet * dt) / (p.sampled + dt)
    p.sampled += dt
    return { status: '正在记录初始来量', focus: a, flow: inlet, out: exit }
  }
  const weight = 1 - Math.exp(-dt)
  p.liters += (inlet - p.liters) * weight
  p.gap += (exit - p.gap) * weight
  const high = p.liters > Math.max(0.1, p.baseline * 1.1)
  // An exponential tail alone is no evidence of new discharge.
  const draining = high && inlet > 0 && exit > 0 && p.gap > 0.01 && communicates(g, a, b)
  sustain(p, dt, high && draining && soaked < 0)
  const status =
    soaked >= 0
      ? '保护区进水 · 增大泄流截面或另挖旁路'
      : !high
        ? '增加来量至基线以上 10%'
        : !draining
          ? '下游无流量 · 查闸门、堰高和尾水'
          : '下泄中 · 保护区干燥'
  return {
    status,
    focus: soaked >= 0 ? soaked : high ? b : a,
    flow: p.liters,
    out: p.gap,
    margin: p.gap - p.liters,
  }
}

// Follow the actual vapour outlet to a consuming turbine, including
// directed valves and connections on other floors. A turbine elsewhere
// producing power cannot certify the marked boiler.
function loadFrom(g: GameState, port: Panel) {
  const w = g.world,
    s = w.space
  const queue = [{ id: adjacent(s, port.cell, port.dir), dir: port.dir }]
  const seen = new Set<number>()
  for (const { id, dir } of queue) {
    const b = buildingAt(w, id)
    if (!b || isPortClosed(b, opposite[dir])) continue
    if (
      b.type === 'turbine' &&
      b.dir === dir &&
      (b.lastFlowSLs ?? 0) > 0 &&
      (b.energy?.workKW ?? 0) > 0 &&
      b.genKW > 0
    )
      return b.energy?.usedKW ?? 0
    if (!isContainer(b) || seen.has(id) || (b.type === 'valve' && (!b.open || b.dir !== dir))) continue
    seen.add(id)
    for (const d of FACES) {
      if (isPortClosed(b, d) || d === opposite[dir] || (b.type === 'valve' && d !== b.dir)) continue
      if ((b.gasFaceRates?.[d] ?? 0) <= 0) continue
      const panel = panelAt(s, id, d)
      const link = joint(s, id, d)
      if ((panel && (panel.fitting !== 'pipe' || !panel.opening)) || (d >= 4 && !panel && link === undefined))
        continue
      queue.push({ id: link ?? adjacent(s, id, d), dir: d })
    }
  }
  return 0
}
// A full buffer normally leaves an automatic inlet idle. Require a
// physical cut (socket shut, line disconnected, power lost or a manual
// stop on the feeder), not merely ten seconds of hysteresis hold.
function feedCut(g: GameState, port: Panel) {
  if (!port.opening) return true
  const face = opposite[port.dir]
  const b = buildingAt(g.world, adjacent(g.world.space, port.cell, port.dir))
  if (!b || isPortClosed(b, face)) return true
  if (b.type === 'valve') return (!b.control || b.control.manual) && (!b.open || !b.flowRate)
  if (b.type === 'pump')
    return (!b.control || b.control.manual) && (isStopped(b) || !b.powered || !b.powerRatio)
  return false
}
const chambers = new WeakMap<Study, { s: Space; revision: number; ports: Panel[] }>()
function boiler(g: GameState, p: Study, dt: number): StudyReading {
  const w = g.world,
    s = w.space,
    focus = p.points[0]!
  let stored = chambers.get(p)
  if (!stored || stored.s !== s || stored.revision !== s.revision) {
    const room = traceRegion(w, focus, 'shell')
    const ports = room.escape
      ? []
      : Array.from(room.ports).map((i) => panelAt(s, Math.floor(i / 6), FACES[i % 6]!)!)
    stored = { s, revision: s.revision, ports: ports.filter((port) => room.cells.includes(port.cell)) }
    chambers.set(p, stored)
  }
  const depth = solid(w, focus) || !liquidAt(s, focus) ? 0 : surface(g, focus).depth
  let steam = 0,
    load = 0,
    flow = 0
  let inputs = 0,
    closedInputs = 0,
    limit = focus
  for (const port of stored.ports) {
    if (port.fitting === 'inlet' || port.fitting === 'tap') {
      inputs++
      if (feedCut(g, port)) closedInputs++
      if (port.medium === 'liquid' && port.rate && port.rate < 0) flow -= port.rate
    }
    if (port.fitting === 'outlet') {
      limit = port.cell
      if ((port.steamRate ?? 0) > 0) {
        steam += port.steamRate!
        load += loadFrom(g, port)
      }
    }
  }
  const closed = inputs > 0 && closedInputs === inputs
  const loss = depth < p.low! || depth > p.high! || depth <= 0
  const stable = !loss && steam > 0 && load > 0
  if (!stable) {
    p.liters = p.steam = p.gap = 0
    p.dry = p.recovered = false
  } else {
    p.liters += flow * dt
    p.steam += steam * dt
    if (!flow && p.liters > 0 && closed) {
      p.gap += dt
      if (p.gap >= 10 - 1e-6) p.dry = true
    } else {
      if (flow && p.dry) p.recovered = true
      p.gap = 0
    }
  }
  sustain(p, dt, stable, p.recovered)
  const status = loss
    ? '液位越界 · 检查补水'
    : !steam
      ? '未出蒸汽 · 检查热源与气口'
      : !load
        ? '蒸汽未带载 · 检查气轮机出口与电网'
        : p.recovered
          ? '复供成功 · 持续带载'
          : p.dry
            ? '恢复进水，验证补给'
            : !p.liters
              ? '等待实际补水'
              : closed
                ? '停水测试中'
                : '关闭进料 10 秒后再开'
  return { status, focus: loss ? focus : limit, flow, depth, load }
}
function wheel(g: GameState, p: Study, dt: number): StudyReading {
  const focus = p.points[0]!,
    w = g.world
  const b = buildingAt(w, focus)
  const unit = b?.type === 'hydro_turbine' ? b : undefined
  const drive = unit?.runner
  const extra = p.points[1] !== undefined ? buildingAt(w, p.points[1]) : undefined
  const pump = extra?.type === 'pump' ? extra : undefined
  const extraCost =
    pump && !drive?.pumpIds?.includes(p.points[1]!) ? getBuildingPowerDemand(pump) * pump.powerRatio : 0
  const cost = (drive?.pumpKW ?? 0) + extraCost
  const load = drive?.work && drive.rate > 0 ? Math.min(drive.work, unit?.energy?.usedKW ?? 0) : 0
  p.netKJ += (load - cost) * dt
  const lost = p.points[1] !== undefined && !pump
  sustain(p, dt, !lost && load > cost && p.netKJ > 0)
  const status = !unit
    ? '请选择水轮发电机'
    : lost
      ? '回水泵已移除 · 重选核算范围'
      : !drive?.work
        ? (drive?.reason ?? '未取功 · 检查落差、取液口和充液')
        : !load
          ? '接上消耗电力的负载'
          : load <= cost || p.netKJ <= 0
            ? '抬升耗能尚未抵消'
            : '负载正在使用净输出'
  return { status, focus, flow: drive?.rate ?? 0, load, cost }
}

export function observeStudies(game: GameState, dt: number) {
  if (!(dt > 0)) return
  if (game.world.space.projects?.length) observeTrials(game, dt)
  for (const p of game.progress.studies ?? []) {
    const value =
      p.kind === 'boiler'
        ? boiler(game, p, dt)
        : p.kind === 'wheel'
          ? wheel(game, p, dt)
          : p.kind === 'flood'
            ? flood(game, p, dt)
            : supply(game, p, dt)
    latest.set(p, value)
  }
}
