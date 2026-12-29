import { game } from '@/app/session'
import type { Actuator, Position, Signal, SignalControl } from '@/core/types/building'
import type { Face, Panel, Site } from '@/core/types/space'
import { isContainer } from '@/buildings/guards'
import { GATE_KW, P_ATM_BAR } from '@/data/balance'
import { BUILDING_NAMES } from '@/data/buildings'
import { faceNames, formatLevel } from '@/data/structure'
import { cam } from '@/rendering/camera'
import { canvas } from '@/rendering/surface'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { manualControl, sampleControl, SIGNAL_LIST, validControl } from '@/simulation/fluid/control'
import {
  bindProbe,
  controlPoint,
  isFlow,
  measure,
  optionsAt,
  pointName,
  readingText,
  signals,
  targetAt,
  type Point,
} from '@/simulation/fluid/probes'
import { cellId, FACES, heightOf, panelAt, siteOf } from '@/world/space/geometry'
import { atLevel, occupiedLevels } from '@/world/space/levels'
import { pickFaces, terrainColumn } from '@/world/space/surface'
import { showToast } from './hud'
import { ui } from './state'
import { workshop } from './space/state'
import { actionButton, beginSelection, endSelection, header, locate } from './selection'

function candidates(tile: Position, event: PointerEvent) {
  const { x, y } = tile,
    w = game.world
  const { follow, reveal } = workshop
  const rect = canvas.getBoundingClientRect()
  const size = cam.zoom * ui.tileSize
  const fx = (event.clientX - rect.left - cam.x) / size - x
  const fy = (event.clientY - rect.top - cam.y) / size - y
  const near = pickFaces(w, x, y, fx, fy, reveal, 0.22, follow)
  const column = terrainColumn(w, x, y, follow, reveal)
  const z = follow ? heightOf(column.floor) : w.level
  const points: Point[] = []
  function add(p: Point) {
    if (
      optionsAt(game, p).length &&
      !points.some((b) => p.kind === b.kind && p.z === b.z && p.x === b.x && p.y === b.y && p.face === b.face)
    )
      points.push(p)
  }
  for (const hit of near) add({ kind: 'panel', ...siteOf(hit.cell), face: hit.dir })
  add({ kind: 'device', x, y, z: follow && column.device >= 0 ? heightOf(column.device) : z })
  add({ kind: 'cell', x, y, z })
  if (follow && column.liquid >= 0) add({ ...siteOf(column.liquid), kind: 'cell' })
  for (const dir of FACES) {
    const panel = panelAt(w.space, cellId(x, y, z), dir)
    if (panel) add({ kind: 'panel', ...siteOf(panel.cell), face: panel.dir })
  }
  return points
}

function nearby(origin: Site, actuator: Actuator | Panel, signal: Signal) {
  const choices: Point[] = []
  const distance = (p: Site) => Math.abs(p.x - origin.x) + Math.abs(p.y - origin.y) + Math.abs(p.z - origin.z)
  for (const w of occupiedLevels(game.world))
    for (const [y, row] of w.grid.entries())
      for (const [x, b] of row.entries()) {
        if (!b || b === actuator) continue
        const p: Point = { kind: 'device', x, y, z: w.level }
        if (optionsAt(game, p).includes(signal)) choices.push(p)
      }
  return choices.sort((a, b) => distance(a) - distance(b))
}

function field(name: string, input: HTMLInputElement | HTMLSelectElement) {
  const label = document.createElement('label')
  label.textContent = name
  input.setAttribute('aria-label', name)
  label.appendChild(input)
  return label
}
function number(value: number, min: number, max: number) {
  const n = document.createElement('input')
  n.type = 'number'
  n.inputMode = min < 0 ? 'text' : 'decimal'
  n.min = String(min)
  n.max = String(max)
  n.step = 'any'
  n.value = String(value)
  return n
}
function choice(list: [value: string, label: string][], value?: string) {
  const select = document.createElement('select')
  for (const [id, name] of list) select.add(new Option(name, id))
  if (value !== undefined) select.value = value
  return select
}

export function wire(b: Actuator | Panel, origin: Site, refresh: () => void) {
  const { state, dock } = beginSelection(refresh)
  const gate = 'fitting' in b
  const current = b.control
  const label = gate ? '开孔阀' : BUILDING_NAMES[b.type]
  const head = header(label + ' · ' + formatLevel(origin.z))
  const editor = document.createElement('div')
  editor.className = 'wire-editor'
  const status = document.createElement('output')
  const mapped = current ? controlPoint(current, origin.z) : undefined
  let selected = mapped ?? (gate ? { ...origin, kind: 'cell' as const } : undefined)
  let manualPick = !!selected
  let pool = selected ? [selected] : []
  let signal: Signal =
    current?.signal ??
    (gate
      ? 'depth'
      : b.type === 'steam_trap' || b.type === 'pump'
        ? 'level'
        : b.type === 'regulator'
          ? 'pressure'
          : 'temperature')
  const kind = choice([])
  const sensor = choice([])
  const direction = choice(faceNames.map((n, i) => [String(i), n + '面']))
  const polarity = choice(
    [
      ['high', '高启低停'],
      ['low', '低启高停'],
    ],
    (current?.above ?? (gate || b.type !== 'pump')) ? 'high' : 'low',
  )
  const low = number(current?.low ?? signals[signal].low, 0, 100)
  const high = number(current?.high ?? signals[signal].high, 0, 100)
  const delay = number(current?.delay ?? 0, 0, 60)
  const safe = number((current?.failOpen ?? 0) * 100, 0, 100)
  const average = choice(
    [
      ['off', '瞬时'],
      ['on', '平均 1 秒'],
    ],
    current?.average ? 'on' : 'off',
  )
  const face = field('测量面', direction)
  const smoothing = field('流量采样', average)
  const info = document.createElement('small')
  const advanced = document.createElement('details')
  const title = document.createElement('summary')
  title.textContent = '延时与失效保护'
  const timing = document.createElement('div')
  timing.className = 'wire-timing'
  timing.append(field('越限延时 (秒)', delay))
  if (gate) timing.append(field('失电或失联开度 (%)', safe))
  advanced.append(title, timing)
  const preview = document.createElement('small')
  advanced.append(preview)
  const tail = document.createElement('div')
  tail.className = 'wire-actions'
  function save() {
    const level = atLevel(game, origin.z)
    if (gate) {
      game.world.space.revision++
      workshop.undo = null
    }
    recomputePowerGrid(level)
    if (b.control && !b.control.manual) {
      sampleControl(level, b)
      if (!gate) recomputePowerGrid(level)
    }
    game.emit({ type: 'save' })
    game.emit({ type: 'hud' })
    endSelection()
  }
  function apply() {
    const point = selected
    if (!point || !optionsAt(game, point).includes(signal)) return showToast('请重新选取有效测点')
    const { x, y, kind, z, face } = point
    const c: SignalControl = {
      signal,
      x,
      y,
      probe: { kind, z, face, tag: kind === 'cell' ? undefined : 1 },
      above: polarity.value === 'high',
      low: low.valueAsNumber,
      high: high.valueAsNumber,
      running: current?.latch ?? current?.running ?? (gate && b.opening >= 0.5),
      delay: delay.valueAsNumber,
      failOpen: gate ? safe.valueAsNumber / 100 : undefined,
      average: isFlow(signal) && average.value === 'on',
    }
    if (!Number.isFinite(c.delay) || !validControl(c))
      return showToast('检查量程和保护参数 · 下限须小于上限，最多五位小数')
    c.probe = bindProbe(game, point)
    if (!gate && b.type === 'valve' && !b.flowRate) b.flowRate = b.lastOpenRate || 1
    if (!gate) b.manualStop = undefined
    b.control = c
    save()
    if (gate && !b.driveRatio) showToast('闸门失电 · 在同层接通输电端')
  }
  function read() {
    const r = selected ? measure(game, selected, signal) : null
    const reading =
      r?.value == null
        ? (r?.reason ?? '点击地图选取测点')
        : readingText(signal, r.value) + (r.reason ? ' · ' + r.reason : '')
    status.textContent = reading
    status.dataset.warning = String(r?.value == null)
    state.marks = [{ ...origin, label }]
    if (selected) state.marks.push({ ...selected, label: reading, bad: r?.value == null })
    preview.textContent = gate
      ? '同层供电 ' + GATE_KW * 1000 + ' W · 失效后移至 ' + (safe.value || 0) + '%'
      : '测点失效时停止运行'
  }
  function configure(next: Signal) {
    const prev = signal
    const spec = signals[next]
    if (next !== prev) {
      if ((prev === 'absolute' && next === 'pressure') || (prev === 'pressure' && next === 'absolute')) {
        for (const n of [low, high])
          n.value = String(
            Number((n.valueAsNumber + (next === 'absolute' ? P_ATM_BAR : -P_ATM_BAR)).toFixed(5)),
          )
      } else {
        low.value = String(current?.signal === next ? current.low : spec.low)
        high.value = String(current?.signal === next ? current.high : spec.high)
      }
      signal = next
    }
    for (const n of [low, high]) {
      n.min = String(spec.min)
      n.max = String(spec.max)
    }
    const src = selected && targetAt(game, selected)
    const directional =
      isFlow(signal) &&
      selected &&
      (selected.kind === 'cell' || (src && !('fitting' in src) && isContainer(src)))
    face.hidden = !directional
    smoothing.hidden = !isFlow(signal)
    if (directional && selected) {
      selected = { ...selected, face: selected.face ?? (src && 'dir' in src ? src.dir : 1) }
      direction.value = String(selected.face)
    } else if (selected && selected.kind !== 'panel') selected = { ...selected, face: undefined }
    info.textContent =
      '单位 ' + spec.unit + ' · 区间内保持上次状态' + (isFlow(signal) ? ' · 正值流出，负值流入' : '')
    read()
  }
  function list() {
    const choices = manualPick && selected ? optionsAt(game, selected) : [...SIGNAL_LIST]
    if (!choices.length) choices.push(signal)
    const next = choices.includes(signal) ? signal : choices[0]!
    kind.replaceChildren(...choices.map((key) => new Option(signals[key].name, key)))
    kind.value = next
    if (!manualPick) pool = nearby(origin, b, next)
    sensor.replaceChildren(...pool.map((p, i) => new Option(pointName(game, p), String(i))))
    if (!pool.length) sensor.add(new Option('无可用设备 · 请选取测点', ''))
    selected = pool[0]
    configure(next)
  }
  function form() {
    dock.classList.remove('picking')
    dock.replaceChildren(head, editor, tail)
    state.cancel = () => endSelection()
    state.pick = undefined
    state.update = read
    read()
  }
  function pick() {
    dock.classList.add('picking')
    const hint = document.createElement('small')
    hint.textContent = '点水域、墙面或设备 · 可切换高度'
    const back = actionButton('返回', form)
    dock.replaceChildren(hint, back)
    state.cancel = form
    state.pick = (tile, event) => {
      const points = candidates(tile, event)
      if (!points.length) return showToast('此处没有测点 · 请换一层或点开放空间')
      pool = points
      manualPick = true
      selected = pool[0]
      list()
      form()
      locate(selected!)
    }
  }
  const find = actionButton('选取测点', pick, 'map-pick')
  const pin = actionButton('定位', () => {
    if (selected) locate(selected)
  })
  pin.setAttribute('aria-label', '定位当前测点')
  safe.oninput = read
  const source = field(gate ? '监测位置' : '监测设备', sensor)
  source.className = 'wire-source'
  kind.onchange = () => {
    const next = kind.value as Signal
    if (!manualPick) {
      if (signal !== next) configure(next)
      list()
    } else configure(next)
  }
  sensor.onchange = () => {
    selected = pool[Number(sensor.value)]
    if (manualPick && selected) {
      const i = sensor.selectedIndex
      const allowed = optionsAt(game, selected)
      if (allowed.length) {
        kind.replaceChildren(...allowed.map((key) => new Option(signals[key].name, key)))
        kind.value = allowed.includes(signal) ? signal : allowed[0]!
      }
      sensor.selectedIndex = i
    }
    configure(kind.value as Signal)
  }
  direction.onchange = () => {
    if (selected) selected = { ...selected, face: Number(direction.value) as Face }
    read()
  }
  editor.append(
    find,
    status,
    source,
    pin,
    field('信号', kind),
    field('启停条件', polarity),
    face,
    smoothing,
    field('下限', low),
    field('上限', high),
    info,
    advanced,
  )
  if (current) {
    const remove = actionButton('恢复手动', () => {
      if (!gate && b.type !== 'valve') b.manualStop = current.running ? undefined : true
      b.control = undefined
      b.signalValue = undefined
      if (gate) b.targetOpening = undefined
      save()
    })
    remove.title = '断开连接并清除设置'
    tail.append(remove)
    tail.append(
      actionButton(current.manual ? '恢复自动' : '手动接管', () => {
        manualControl(atLevel(game, origin.z), b, !current.manual)
        save()
      }),
    )
  }
  tail.append(actionButton('应用控制', apply, 'wire-confirm'))
  list()
  form()
}
