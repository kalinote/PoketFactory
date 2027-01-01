// Injected only into the benchmark builds by perf-browser.ts. No fixture,
// instrument or developer control is imported by the game entry point.
import { game } from '@/app/session'
import type { SimulationBridge, Metrics } from '@/app/engine/bridge'
import type { Receipt, Snapshot } from '@/app/engine/protocol'
import type { randomStream } from '@/core/random'
import { mulberry32 } from '@/core/random'
import { cam, clampCamera } from '@/rendering/camera'
import { pixelRatio } from '@/rendering/detail'
import { ui } from '@/ui/state'
import { switchLevel } from '@/ui/space/state'
import { evaluatePlacement, placeAt, demolishAt } from '@/world/placement'
import { rotateBuilding } from '@/buildings/rotation'
import { siteOf } from '@/world/space/geometry'
import { editSpace } from '@/world/space/edit'
import type { Command } from './scenarios'
import { getBuildingAt, isHub } from '@/world/grid'
import { decode, type Portable } from './portable.ts'

type PerfWindow = typeof globalThis & {
  __controller?: SimulationBridge
  __stream?: ReturnType<typeof randomStream>
}
const host = globalThis as PerfWindow
const frame = () => new Promise<number>((resolve) => requestAnimationFrame(() => resolve(performance.now())))
const clock = () => game.runtime.beltAnimTime
function fresh() {
  return {
    packets: [] as Metrics[],
    accepted: [] as (Receipt & { ms: number; at: number })[],
    receipt: {} as Record<string, number[]>,
    frames: [] as number[],
    // Cumulative packet count at the same paint boundary as frames[].
    // A costly frame can consume two replies or none.
    packetEnds: [] as number[],
    steps: [] as number[],
    ages: [] as number[],
    ratio: [] as number[],
    heap: [] as { ms: number; bytes: number }[],
    tasks: [] as number[],
    draw: [] as number[],
    ui: [] as number[],
    input: {} as Record<string, number[]>,
  }
}
let raw = fresh(),
  live = false
let original: Snapshot,
  cursor = 0
let scene = ''
let program: Command[] = []
const hasTasks = PerformanceObserver.supportedEntryTypes.includes('longtask')
if (hasTasks)
  new PerformanceObserver((list) => {
    if (live) for (const e of list.getEntries()) raw.tasks.push(e.duration)
  }).observe({ entryTypes: ['longtask'] })

async function reset(speed: 1 | 2) {
  live = false
  Object.assign(game, structuredClone(original))
  if (host.__stream) host.__stream.restore(cursor)
  else game.random = mulberry32(cursor)
  game.runtime.speedMult = speed
  game.runtime.paused = true
  for (const e of ['reset-view', 'terrain', 'hud'] as const) game.emit({ type: e })
  // Keep the actual work in view even on a narrow canvas. The dense
  // columns and floodplain are away from the starter hub.
  let x = 24,
    y = 24
  cam.zoom = 1
  if (scene === 'hyd-bank' || scene === 'surge' || scene === 'dam') {
    x = 41.5
    y = 42.5
  } else if (scene === 'river') {
    x = 26.5
    y = 36.5
    cam.zoom = 0.65
  } else if (scene.startsWith('proc-') || scene === 'breach') {
    const faces = [...game.world.space.panels.values()].map((p) => siteOf(p.cell))
    if (faces.length) {
      x = 0.5 + faces.reduce((total, v) => total + v.x, 0) / faces.length
      y = 0.5 + faces.reduce((total, v) => total + v.y, 0) / faces.length
    }
  }
  cam.x = ui.viewW / 2 - x * ui.tileSize * cam.zoom
  cam.y = ui.viewH / 2 - y * ui.tileSize * cam.zoom
  clampCamera()
  await frame()
  await frame()
  while (host.__controller?.busy) {
    if (game.runtime.saveStatus === 'protected') throw Error('inconsistent snapshot')
    await frame()
  }
  await frame()
}
function stats() {
  const w = game.world,
    s = w.space
  return {
    buildings: [w, ...s.levels.values()].reduce((n, l) => n + l.grid.flat().filter(Boolean).length, 0),
    liquids: s.liquids.size,
    levels: s.levels.size + 1,
    active: s.active,
    panels: s.panels.size,
    camera: [cam.x, cam.y, cam.zoom],
    dpr: devicePixelRatio,
    fullDpr: pixelRatio(ui.viewW, ui.viewH),
    width: ui.viewW,
    height: ui.viewH,
  }
}
async function run(ms: number, speed: 1 | 2, frozen: boolean) {
  await reset(speed)
  const setup = stats()
  const engine = host.__controller
  const step = engine?.step ?? 0
  const zero = clock()
  const browser = performance as Performance & { memory?: { usedJSHeapSize: number } }
  raw = fresh()
  const started = await frame()
  let previous = started,
    prevSteps = 0,
    heapAt = 0
  live = true
  game.runtime.paused = frozen
  let action = 0
  const edits: { target: number; step: number; ms: number }[] = []
  do {
    while (!frozen && action < program.length && program[action]!.step <= prevSteps + 1) {
      const entry = program[action++]!
      if (entry.action.op !== 'breach') throw Error('record this scene with the headless runner')
      const change = editSpace(
        game,
        entry.action.faces.map(([cell, dir]) => ({ action: 'remove', cell, dir })),
      )
      if (!change.ok) throw Error('breach ' + change.reason)
      edits.push({ target: entry.step, step: prevSteps + 1, ms: previous - started })
    }
    const now = await frame()
    if (document.hidden) throw Error('background run')
    const steps = Math.round((clock() - zero) * 30)
    if (engine && engine.step - step !== steps) throw Error('inconsistent completed step count')
    if (engine && !frozen) raw.ages.push(engine.snapshotAge)
    raw.frames.push(now - previous)
    if (engine && !frozen) raw.packetEnds.push(raw.packets.length)
    raw.steps.push(steps - prevSteps)
    raw.ratio.push(ui.dpr)
    if (now >= heapAt) {
      // Chromium returns a snapshot from the memory getter. Holding it
      // across frames would repeat the initial reading throughout a soak.
      const memory = browser.memory
      if (memory) raw.heap.push({ ms: now - started, bytes: memory.usedJSHeapSize })
      heapAt = now + 1000
    }
    previous = now
    prevSteps = steps
  } while (previous - started < ms)
  live = false
  game.runtime.paused = true
  const elapsed = previous - started
  if (frozen && prevSteps !== 0) throw Error('paused world progressed')
  if (!frozen && !prevSteps) throw Error('simulation stalled')
  return {
    setup,
    elapsed,
    edits,
    steps: prevSteps,
    mode: engine?.mode ?? 'reference',
    speed,
    frozen,
    hasTasks,
    raw,
  }
}

async function interact(n: number, speed: 1 | 2, commands: boolean) {
  await reset(speed)
  const canvas = document.getElementById('gameCanvas')!
  const menu = document.getElementById('menuToggle')!
  const engine = host.__controller
  const touch = navigator.maxTouchPoints > 0
  const x = ui.viewW / 2 + Math.min(60, ui.viewW * 0.14),
    y = ui.viewH * 0.45
  function pointer(type: string, clientX: number, clientY = y, id = 1) {
    canvas.dispatchEvent(
      new PointerEvent('pointer' + type, {
        bubbles: true,
        cancelable: true,
        pointerType: touch ? 'touch' : 'mouse',
        pointerId: id,
        isPrimary: id === 1,
        clientX,
        clientY,
        button: 0,
        buttons: type === 'up' ? 0 : 1,
      }),
    )
  }
  const started = clock()
  game.runtime.paused = false
  await frame()
  await engine?.settled()
  raw = fresh()
  live = true
  if (commands) {
    let pos: { x: number; y: number } | undefined
    for (let j = 15; j < 35 && !pos; j++)
      for (let i = 15; i < 35; i++) {
        if (evaluatePlacement(game, i, j, 'valve', 0).ok && !getBuildingAt(game, i, j)) {
          pos = { x: i, y: j }
          break
        }
      }
    if (!pos) throw Error('no test site')
    const { x: cx, y: cy } = pos
    for (let i = 0; i < n; i++) {
      for (const key of ['place', 'rotate', 'switch', 'remove']) {
        const begin = performance.now(),
          before = raw.accepted.length
        if (key === 'place') {
          if (!placeAt(game, cx, cy, 'valve', 0)) throw Error('placement')
        } else if (key === 'remove') {
          if (!demolishAt(game, cx, cy)) throw Error('demolition')
        } else {
          const b = getBuildingAt(game, cx, cy)
          if (b?.type !== 'valve') throw Error('missing valve')
          if (key === 'rotate') rotateBuilding(b)
          else b.open = !b.open
          game.emit({ type: 'save' })
        }
        await engine?.settled()
        if (engine && before + 1 !== raw.accepted.length) throw Error('unconfirmed edit')
        const end = performance.now()
        // Include the actual placement/configuration validator. Report
        // the subsequent synchronous persistence separately.
        ;(raw.receipt[key] ??= []).push((raw.accepted[before]?.at ?? end) - begin)
        ;(raw.input[key] ??= []).push(end - begin)
        await frame()
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      const sign = i % 2 ? -1 : 1
      for (const key of ['select', 'pan', 'zoom', 'level', 'menu']) {
        // Avoid opening the trade dialog and blocking subsequent gestures.
        const size = ui.tileSize * cam.zoom
        const selectX = isHub(game, Math.floor((x - cam.x) / size), Math.floor((y - cam.y) / size))
          ? x + 1.7 * size
          : x
        const sx = cam.x,
          sz = cam.zoom,
          level = game.world.level
        const begin = performance.now()
        if (key === 'select') {
          pointer('down', selectX)
          pointer('up', selectX)
        } else if (key === 'pan') {
          pointer('down', x)
          pointer('move', x + 24 * sign)
          pointer('up', x + 24 * sign)
        } else if (key === 'zoom') {
          if (touch) {
            pointer('down', x - 40)
            pointer('down', x + 40, y, 2)
            pointer('move', x + (sign === 1 ? 60 : 24), y, 2)
            pointer('up', x + (sign === 1 ? 60 : 24), y, 2)
            pointer('up', x - 40)
          } else
            canvas.dispatchEvent(
              new WheelEvent('wheel', {
                clientX: x,
                clientY: y,
                deltaY: -sign * 80,
                bubbles: true,
                cancelable: true,
              }),
            )
        } else if (key === 'level') {
          switchLevel(game.world.level === 0 ? -1 : 0)
        } else menu.click()
        const now = await frame()
        if (
          (key === 'pan' && cam.x === sx) ||
          (key === 'zoom' && cam.zoom === sz) ||
          (key === 'level' && level === game.world.level) ||
          (key === 'menu' && document.getElementById('systemMenu')!.hidden)
        )
          throw Error('gesture ignored ' + key)
        ;(raw.input[key] ??= []).push(now - begin)
        // Close overlays separately so the next gesture targets the map.
        if (
          key === 'menu' &&
          !document.getElementById('systemMenu')!.hidden &&
          document.getElementById('systemMenu')!.getClientRects().length
        )
          menu.click()
      }
    }
  }
  live = false
  game.runtime.paused = true
  if (commands && n >= 10 && clock() === started) throw Error('continuous editing starved production')
  return {
    input: raw.input,
    accepted: raw.accepted,
    receipt: raw.receipt,
    packets: raw.packets,
    mode: engine?.mode ?? 'reference',
    steps: Math.round((clock() - started) * 30),
  }
}
export const probe = {
  load(data: string, seed: number, name: string, commands: Command[]) {
    scene = name
    program = commands
    original = decode(JSON.parse(data) as Portable) as Snapshot
    cursor = seed
  },
  run,
  interact,
  metric(m: Metrics) {
    if (live) raw.packets.push(m)
  },
  accepted(r: Receipt, ms: number) {
    if (live) raw.accepted.push({ ...r, ms, at: performance.now() })
  },
  cost(key: 'ui' | 'draw', ms: number) {
    if (live) raw[key].push(ms)
  },
}
Object.assign(globalThis, { __probe: probe })
