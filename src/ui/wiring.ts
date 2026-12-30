import type { LogicNode } from '@/core/types/automation'
import { acknowledge, dependencies, logicSnapshot, prune, validateNetwork } from '@/simulation/fluid/logic'
import { needsComponent } from '@/simulation/fluid/probes'
import { FLUIDS } from '@/data/fluids'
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
  const label = gate ? (b.fitting === 'heat' ? '导热接头' : '开孔阀') : BUILDING_NAMES[b.type]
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
  const component = choice([])
  const fluidField = field('测量组分', component)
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
    if (b.control && (!b.control.manual || b.control.logic)) {
      sampleControl(level, b)
      if (!gate) recomputePowerGrid(level)
    }
    game.emit({ type: 'save' })
    game.emit({ type: 'hud' })
    endSelection()
  }
  // Changes live only in the editor until the final confirmation.
  const graph = structuredClone(game.world.space.nodes ?? [])
  let root = current?.logic,
    trip = current?.trip,
    editing = false,
    focused: number | undefined,
    replace: number | undefined
  const names = {
    test: '测点',
    and: '与',
    or: '或',
    not: '非',
    delay: '持续延时',
    hold: '置位 / 复位保持',
    valid: '信号有效',
    greater: '读数大于',
  }
  const titleOf = (n: LogicNode) =>
    n.id +
    ' · ' +
    (n.sensor
      ? signals[n.sensor.signal].name +
        ' ' +
        (n.sensor.above ? '↑' : '↓') +
        n.sensor.low +
        '–' +
        n.sensor.high
      : names[n.op] + ' ' + n.inputs.join(' / ') + (n.seconds ? ' · ' + n.seconds + ' s' : ''))
  function add(n: Omit<LogicNode, 'id'>) {
    const id = Math.max(0, ...graph.map((x) => x.id)) + 1
    graph.push({ ...n, id })
    try {
      validateNetwork(graph, [])
    } catch (e) {
      graph.pop()
      showToast((e as Error).message)
      return
    }
    root = id
    focused = id
    logicForm()
  }
  function logicForm() {
    editing = false
    dock.classList.remove('picking')
    const box = document.createElement('div')
    box.className = 'wire-editor logic-form'
    const row = document.createElement('div')
    row.className = 'wire-actions'
    const list = graph.map((n) => [String(n.id), titleOf(n)] as [string, string])
    const out = choice(list, String(root)),
      guard = choice([['', '不锁定'], ...list], String(trip ?? ''))
    const op = choice(Object.entries(names).slice(1))
    const left = choice(list, String(root)),
      right = choice(list, String(graph.at(-2)?.id ?? root))
    const t = number(5, 0.01, 3600)
    const leftField = field('输入 A · 置位优先', left),
      rightField = field('输入 B · 复位', right),
      time = field('持续秒数', t)
    const status = document.createElement('small')
    status.className = 'logic-status'
    const trace = document.createElement('div')
    const controls = document.createElement('details'),
      sum = document.createElement('summary')
    sum.textContent = '添加条件'
    const pickNew = actionButton('新测点', () => {
      replace = undefined
      editing = true
      form()
      pick()
    })
    const make = actionButton('加入逻辑', () => {
      const type = op.value as LogicNode['op']
      const inputs = rightField.hidden ? [+left.value] : [+left.value, +right.value]
      add({ op: type, inputs, seconds: type === 'delay' ? t.valueAsNumber : undefined })
    })
    const change = () => {
      rightField.hidden = ['delay', 'valid', 'not'].includes(op.value)
      time.hidden = op.value !== 'delay'
    }
    op.onchange = change
    change()
    controls.append(sum, pickNew, field('组合方式', op), leftField, rightField, time, make)
    // Existing branches can be shared by other actuators. Only reconnect
    // links created in this uncommitted draft.
    const ports = graph
      .filter((n) => !game.world.space.nodes?.some((old) => old.id === n.id))
      .flatMap((n) =>
        n.inputs.map(
          (_, i) => [n.id + '-' + i, titleOf(n) + ' · 输入 ' + (i ? 'B' : 'A')] as [string, string],
        ),
      )
    if (ports.length) {
      const port = choice(ports),
        source = choice(list, String(root))
      const feedback = document.createElement('details'),
        caption = document.createElement('summary')
      caption.textContent = '修改接线 · 反馈'
      feedback.append(
        caption,
        field('草稿输入端', port),
        field('接入节点', source),
        actionButton('检查并连线', () => {
          const [id, index] = port.value.split('-').map(Number)
          const node = graph.find((n) => n.id === id)!
          const previous = node.inputs[index!]!
          node.inputs[index!] = +source.value
          try {
            validateNetwork(graph, [])
          } catch (e) {
            node.inputs[index!] = previous
            showToast((e as Error).message)
            return
          }
          logicForm()
        }),
      )
      controls.append(feedback)
    }
    const draft = () =>
      ({
        logic: root,
        trip,
        locked: current?.locked,
        manual: current?.manual,
        override: current?.override,
        running: current?.running ?? false,
      }) as SignalControl
    function update() {
      const live = graph.map(
        (n) =>
          game.world.space.nodes?.find((k) => k.id === n.id) ??
          (n.sensor ? { ...n, sensor: { ...n.sensor, probe: { ...n.sensor.probe!, tag: undefined } } } : n),
      )
      const snap = logicSnapshot(game, live, 0),
        decision = snap.decide(draft())
      const linked = dependencies(graph, root, trip)
      status.textContent =
        '预览 · ' +
        decision.reason +
        '\n' +
        (gate ? '失联或失电移至 ' + (safe.value || 0) + '% · 锁定关闭' : '关键测点失效立即停机') +
        (trip ? ' · 保护始终有效' : '')
      const p =
        linked.find((n) => n.id === focused && n.sensor) ??
        linked.find((n) => n.sensor && snap.read(n.id) === null) ??
        linked.find((n) => n.sensor)
      state.marks = [{ ...origin, label }]
      if (p?.sensor)
        state.marks.push({
          ...controlPoint(p.sensor, 0),
          label: signals[p.sensor.signal].name,
          bad: snap.read(p.id) === null,
        })
      for (const n of linked) {
        let button = trace.querySelector<HTMLButtonElement>('[data-node="' + n.id + '"]')
        if (!button) {
          button = actionButton('', () => {
            if (n.sensor) {
              focused = n.id
              locate(controlPoint(n.sensor, 0))
              update()
            }
          })
          button.dataset.node = String(n.id)
          trace.append(button)
        }
        const v = snap.read(n.id)
        button.textContent =
          titleOf(n) +
          ' · ' +
          (v === null ? '无效' : v ? '是' : '否') +
          (n.op === 'delay' ? ' · ' + Number((snap.timers.get(n.id) ?? 0).toFixed(1)) + ' s' : '') +
          (n.sensor ? '\n' + snap.notes.get(n.id) + ' ›' : '')
      }
    }
    out.onchange = () => {
      root = +out.value
      trace.replaceChildren()
      update()
    }
    guard.onchange = () => {
      trip = +guard.value || undefined
      trace.replaceChildren()
      update()
    }
    box.append(status, field('何时运行', out), field('保护锁定条件', guard), controls, trace)
    if (current?.logic) {
      const leaves = dependencies(graph, current.logic, current.trip).filter((n) => n.sensor)
      const pickLeaf = choice(leaves.map((n) => [String(n.id), titleOf(n)]))
      const reconnect = actionButton('重新选取共享测点', () => {
        replace = Number(pickLeaf.value)
        editing = true
        form()
        pick()
      })
      const repair = document.createElement('details')
      const label = document.createElement('summary')
      label.textContent = '重绑测点 · 保留保护锁'
      repair.append(label, field('影响所有分接端', pickLeaf), reconnect)
      box.append(repair)
    }
    if (gate) box.append(field('失电或失联开度 (%)', safe))
    if (current?.logic) {
      row.append(
        actionButton(current.manual ? '恢复自动' : '手动接管', () => {
          manualControl(atLevel(game, origin.z), b, !current.manual)
          save()
        }),
      )
      if (current.locked)
        row.append(
          actionButton('确认复位', () => {
            if (!acknowledge(game, current)) return showToast('保护条件仍生效')
            save()
          }),
        )
      else {
        if (current.manual)
          box.append(
            actionButton(current.override ? '手动停止' : '手动启动', () => {
              current.override = !current.override
              save()
            }),
          )
        box.append(
          actionButton('断开组合控制', () => {
            b.control = undefined
            b.signalValue = undefined
            if (gate) b.targetOpening = undefined
            prune(game)
            save()
          }),
        )
      }
    }
    row.append(actionButton('取消', () => endSelection()))
    if (!current?.locked)
      row.append(
        actionButton(
          '应用控制',
          () => {
            try {
              if (!root) throw Error('先选择运行条件')
              validateNetwork(graph, [{ end: b, logic: root, trip }])
              const next = dependencies(graph, root, trip)
              const primary = next.find((n) => n.sensor)?.sensor
              if (!primary) throw Error('至少需要一个测点')
              if (!safe.checkValidity() || !Number.isFinite(safe.valueAsNumber)) throw Error('检查失效开度')
              const old = game.world.space.nodes ?? []
              const added = next.filter((n) => !old.some((k) => k.id === n.id))
              for (const n of added)
                if (
                  n.sensor &&
                  !optionsAt(game, { ...controlPoint(n.sensor, 0), tag: undefined }).includes(n.sensor.signal)
                )
                  throw Error('重新选择有效测点')
              game.world.space.nodes = [...old, ...added]
              for (const n of added)
                if (n.sensor)
                  n.sensor.probe = bindProbe(game, { ...controlPoint(n.sensor, 0), tag: undefined })
              b.control = { ...primary, ...draft(), failOpen: gate ? safe.valueAsNumber / 100 : undefined }
              if (!gate) {
                b.manualStop = undefined
                if (b.type === 'valve' && !b.flowRate) b.flowRate = b.lastOpenRate || 1
              }
              bindProbe(
                game,
                gate ? { ...origin, kind: 'panel', face: b.dir } : { ...origin, kind: 'device' },
              )
              prune(game)
              save()
            } catch (e) {
              showToast((e as Error).message)
            }
          },
          'wire-confirm',
        ),
      )
    dock.replaceChildren(head, box, row)
    state.update = update
    state.pick = undefined
    state.cancel = () => endSelection()
    update()
  }
  function apply(asNode = false) {
    const point = selected
    if (!point || !optionsAt(game, point).includes(signal)) return showToast('请重新选取有效测点')
    const { x, y, kind, z, face } = point
    const c: SignalControl = {
      signal,
      component: needsComponent(signal) ? component.value : undefined,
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
    if (asNode) {
      c.probe = {
        kind,
        z,
        face,
        tag: point.tag ?? (kind === 'cell' ? undefined : (targetAt(game, point)?.sensorTag ?? 1)),
      }
      // Unsaved probes may refer to an untagged object. Resolve identity at confirmation.
      c.running = false
      c.average = false
      c.delay = undefined
      if (replace) {
        const n = game.world.space.nodes?.find((k) => k.id === replace)
        if (!n?.sensor || n.sensor.signal !== signal || n.sensor.component !== c.component)
          return showToast('重绑时请保持信号类型和组分')
        n.sensor = { ...n.sensor, x, y, probe: bindProbe(game, point), running: false, resume: undefined }
        for (const k of game.world.space.nodes ?? [])
          if (k.op === 'delay' && dependencies(graph, k.id).some((l) => l.id === replace)) {
            k.value = false
            k.elapsed = 0
          }
        save()
        return
      }
      add({ op: 'test', sensor: c, inputs: [] })
      return
    }
    c.probe = bindProbe(game, point)
    if (!gate && b.type === 'valve' && !b.flowRate) b.flowRate = b.lastOpenRate || 1
    if (!gate) b.manualStop = undefined
    b.control = c
    save()
    if (gate && !b.driveRatio) showToast('闸门失电 · 在同层接通输电端')
  }
  function read() {
    const r = selected ? measure(game, selected, signal, component.value) : null
    const reading =
      r?.value == null
        ? (r?.reason ?? '点击地图选取测点')
        : readingText(signal, r.value) + (r.reason ? ' · ' + r.reason : '')
    const v = r?.value
    const desired =
      v == null
        ? false
        : v >= high.valueAsNumber
          ? polarity.value === 'high'
          : v <= low.valueAsNumber
            ? polarity.value === 'low'
            : (current?.running ?? (gate && b.opening >= 0.5))
    status.textContent = reading + (v == null ? ' · 失效保护' : desired ? ' · 请求开启' : ' · 请求关闭')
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
    fluidField.hidden = !needsComponent(signal)
    if (!fluidField.hidden) {
      const k = current?.signal === signal ? current.component : component.value
      component.replaceChildren(
        ...Object.entries(FLUIDS)
          .filter(
            ([, m]) => signal === 'fraction' || m.kind === (signal === 'componentLiquid' ? 'liquid' : 'gas'),
          )
          .map(([id, m]) => new Option(m.name, id)),
      )
      if (k && Array.from(component.options).some((o) => o.value === k)) component.value = k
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
    smoothing.hidden = editing || !isFlow(signal)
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
    dock.replaceChildren(
      head,
      editor,
      editing
        ? actionButton(replace ? '确认重绑所有分接端' : '加入测点', () => apply(true), 'wire-confirm')
        : tail,
    )
    addButton.hidden = editing
    advanced.hidden = editing
    smoothing.hidden = editing || !isFlow(signal)
    state.cancel = () => endSelection()
    state.pick = undefined
    state.update = read
    read()
  }
  function pick() {
    dock.classList.add('picking')
    const hint = document.createElement('small')
    hint.textContent = '点水域、墙面或设备 · 可切换高度'
    const back = actionButton('返回', editing ? logicForm : form)
    dock.replaceChildren(hint, back)
    state.cancel = editing ? logicForm : form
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
  component.onchange = read
  const addButton = actionButton('添加条件', () => {
    if (selected) apply(true)
    else if (graph.length) {
      root = graph[0]!.id
      logicForm()
    } else showToast('先选取第一个测点')
  })
  editor.append(
    find,
    status,
    source,
    pin,
    field('信号', kind),
    field('启停条件', polarity),
    face,
    smoothing,
    fluidField,
    field('下限', low),
    field('上限', high),
    info,
    addButton,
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
  tail.append(actionButton('应用控制', () => apply(), 'wire-confirm'))
  list()
  if (current?.logic) logicForm()
  else form()
}
