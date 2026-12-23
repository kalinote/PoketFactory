import { game } from '@/app/session'
import { AREA, MIX_STEP } from '@/data/atmosphere'
import { COLS } from '@/data/balance'
import { BUILDING_NAMES } from '@/data/buildings'
import { FLUIDS, GAS_KEYS as gases } from '@/data/fluids'
import { CHEMICAL_REACTIONS } from '@/data/reactions'
import { saveGame } from '@/persistence/local'
import { cam, clampCamera } from '@/rendering/camera'
import { formatLevel } from '@/data/structure'
import { heightOf, solid } from '@/world/space/geometry'
import { switchLevel } from './space/state'
import { airId, sampleAir, setRoomOpening, partialPressure, portLayer } from '@/simulation/environment/air'
import { getBuildingAt } from '@/world/grid'
import { airField, flowVector, probeAt, type View } from './air-field'
import { element } from './dom'
import { ui } from './state'
import { closeAirView, selectTool } from './toolbar'
import { showToast, updateHUD } from './hud'
import { updateInspector } from './inspector/inspector'

const percent = (v: number) =>
  v > 0 && v < 0.0001 ? (v * 1e6).toPrecision(2) + ' ppm' : (100 * v).toFixed(v < 0.01 ? 3 : 1) + '%'
const formula = (k: string) => FLUIDS[k]?.formula ?? k
const palette = ['#7ed9ff', '#8de3bf', '#ffbb64', '#bdadff', '#fc8f89', '#58b9bd', '#e4d88a']
const tint = (k: string) => palette[gases.indexOf(k) % palette.length]
const unit = { gas: '占比 · %', temp: '气温 · °C', pressure: '绝压 · bar', flow: '水平流量 · SL/s' }
function show(id: string, value: string) {
  const node = element(id)
  if (node.textContent !== value) node.textContent = value
}
const lastContent = new Map<string, string>()
function html(id: string, content: string) {
  if (lastContent.get(id) === content) return
  element(id).innerHTML = content
  lastContent.set(id, content)
}

function openView() {
  const pinned = ui.selectedCell ?? ui.selectedTerrain
  const layer = pinned ? portLayer(game, pinned.x, pinned.y) : 0
  selectTool('pan')
  ui.showThermalOverlay = ui.showPowerOverlay = false
  const pressure = pinned && sampleAir(game, pinned.x, pinned.y, layer).pressure >= 2.45
  ui.airView = { mode: pressure ? 'pressure' : 'gas', gas: element('airGas', 'select').value, layer, pinned }
  element('btnAirView').setAttribute('aria-pressed', 'true')
  element('airHeight').before(element('zRail'))
  element('airView').hidden = false
  element('airHeight').hidden = game.world.level !== 0 || game.world.atmosphere.map.layers === 1
  details(false)
  refreshAirPanel()
  if (pinned) aim(ui.airView)
  updateHUD()
}

function details(open: boolean) {
  element('airDetails').hidden = !open
  element('airMore').setAttribute('aria-expanded', String(open))
  show('airMore', open ? '收起' : '详情')
}

function aim(v: View) {
  const { x, y } = probeAt(v)
  const probe = element('airProbe').getBoundingClientRect()
  const tools = element('airTools').getBoundingClientRect()
  const portrait = probe.width > ui.viewW * 0.7
  const right = portrait ? ui.viewW : probe.left
  const bottom = portrait ? probe.top : ui.viewH
  cam.x = right / 2 - (x + 0.5) * ui.tileSize * cam.zoom
  cam.y = ((portrait ? tools.bottom : 60) + bottom) / 2 - (y + 0.5) * ui.tileSize * cam.zoom
  clampCamera()
}

function findExhaust(v: View) {
  const events = [...game.world.atmosphere.events]
    .filter(([, e]) => e.action === '排气' || e.action === '排气受阻')
    .map(([id]) => id)
    .sort((a, b) => a - b)
  if (!events.length) {
    showToast('近 6 秒内没有排气记录')
    return
  }
  const p = probeAt(v)
  const index = events.indexOf(airId(game, p.x, p.y, v.layer))
  const id = events[(index + 1) % events.length]!
  v.pinned = { x: id % COLS, y: Math.floor((id % AREA) / COLS) }
  // Read the height of the actual machine, even from a different slice
  // on a legacy map. A raised port may discharge one level above it.
  const source = game.world.atmosphere.events.get(id)!.sourceLevel
  switchLevel(source)
  const view = ui.airView ?? v
  view.layer = heightOf(id) > source ? 1 : 0
  aim(view)
}

export function bindAirPanel() {
  const motion = element('airMotion')
  const preference = matchMedia('(prefers-reduced-motion: reduce)')
  function setMotion(enabled: boolean) {
    ui.airMotion = enabled
    motion.setAttribute('aria-pressed', String(enabled))
    show('airMotion', enabled ? '动效 · 开' : '动效 · 关')
  }
  setMotion(!preference.matches)
  preference.addEventListener('change', () => setMotion(!preference.matches))
  motion.onclick = () => setMotion(!ui.airMotion)
  const gas = element('airGas', 'select')
  for (const k of gases) {
    const def = FLUIDS[k]!
    gas.add(new Option(def.formula + ' · ' + def.name, k))
  }
  gas.value = gases.includes('o2') ? 'o2' : gases[0]!
  element('btnAirView').onclick = () => (ui.airView ? closeAirView() : openView())
  element('airClose').onclick = closeAirView
  function action(id: string, fn: (v: View) => void) {
    element(id).onclick = () => {
      if (!ui.airView) return
      fn(ui.airView)
      refreshAirPanel()
    }
  }
  gas.onchange = () => {
    if (ui.airView) {
      ui.airView.gas = gas.value
      refreshAirPanel()
    }
  }
  document.querySelectorAll<HTMLButtonElement>('[data-air]').forEach((button) => {
    button.onclick = () => {
      if (!ui.airView) return
      ui.airView.mode = button.dataset.air as View['mode']
      refreshAirPanel()
    }
  })
  action('airMore', (v) => {
    if (element('airDetails').hidden) v.pinned = probeAt(v)
    details(!!element('airDetails').hidden)
  })
  action('airPin', (v) => {
    v.pinned = v.pinned ? null : probeAt(v)
  })
  action('airHeight', (v) => {
    v.layer = v.layer ? 0 : 1
  })
  action('airFind', findExhaust)
  action('airInspect', (v) => {
    const p = probeAt(v)
    if (!getBuildingAt(game, p.x, p.y)) return
    closeAirView()
    ui.selectedCell = p
    updateInspector()
  })
  action('airHatch', (v) => {
    const p = probeAt(v)
    const s = sampleAir(game, p.x, p.y, v.layer).space
    setRoomOpening(game, s.room, s.opening ? 0 : 1)
    saveGame(game)
  })
}

const compass = ['东', '东南', '南', '西南', '西', '西北', '北', '东北']
let last = 0
export function refreshAirPanel(now = 0) {
  const v = ui.airView
  if (!v || (now && now - last < 100)) return
  last = now
  const { x, y } = probeAt(v)
  const a = game.world.atmosphere
  const air = sampleAir(game, x, y, v.layer)
  const field = airField(v)
  const event = a.events.get(air.id),
    flow = a.flows.get(air.id)
  const motion = flowVector(air.id)
  const dir = compass[(Math.round((Math.atan2(motion.y, motion.x) * 4) / Math.PI) + 8) % 8]
  const speed = motion.speed < 0.1 ? '水平静稳' : '向' + dir + ' ' + motion.speed.toFixed(1) + ' SL/s'
  const b = getBuildingAt(game, x, y)
  const name = b
    ? BUILDING_NAMES[b.type]
    : air.space.room
      ? '厂房'
      : game.world.space.enabled
        ? solid(game.world, air.id)
          ? '土石'
          : air.volumeL
            ? '气相'
            : '满水'
        : '露天'
  const pinned = !!v.pinned
  show(
    'airPlace',
    (game.world.space.enabled || game.world.level || v.layer ? formatLevel(heightOf(air.id)) + ' ' : '') +
      name +
      ' · ' +
      (x + 1) +
      ', ' +
      (y + 1),
  )
  show('airPin', pinned ? '取消固定' : '固定')
  element('airPin').setAttribute('aria-pressed', String(pinned))
  element('airInspect').hidden = !b || !pinned
  element('airHatch').hidden = !air.space.room || !pinned
  show('airHatch', air.space.opening ? '关顶窗' : '开顶窗')
  show('airHeight', v.layer ? '上层 ⇅' : '近地层 ⇅')
  element('airGas').hidden = v.mode !== 'gas'
  element('airMotion').hidden = v.mode !== 'flow'
  show('airUnit', unit[v.mode])
  const digits = v.mode === 'pressure' ? 3 : v.mode === 'gas' ? 2 : 0
  const mid = ((field.center - field.min) / (field.max - field.min)) * 100
  const scale = element('airRamp')
  scale.style.background =
    v.mode === 'flow'
      ? 'linear-gradient(90deg,#0a2634,#0a7487)'
      : mid === 0
        ? 'linear-gradient(90deg,#497078,#fdb74e,#f65641)'
        : mid === 100
          ? 'linear-gradient(90deg,#2e82e4,#3ec3d1,#497078)'
          : `linear-gradient(90deg,#2e82e4,#3ec3d1 ${mid / 2}%,#497078 ${mid}%,#fdb74e ${50 + mid / 2}%,#f65641)`
  show('airMin', field.min.toFixed(digits))
  show('airMax', field.max.toFixed(digits))
  document
    .querySelectorAll<HTMLElement>('[data-air]')
    .forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.air === v.mode)))
  const share = air.fractions[v.gas] ?? 0
  show('airFocus', formula(v.gas) + ' 占比')
  show('airValue', air.amountSL ? percent(share) : '—')
  element('airValue').title = air.amountSL ? (share * air.amountSL).toPrecision(6) + ' SL' : '真空'
  show('airStock', air.amountSL.toFixed(1))
  show('airTemp', air.amountSL ? air.temp.toFixed(1) : '—')
  show('airPressure', air.pressure.toFixed(3))
  const mixture = Object.entries(air.fractions).sort((l, r) => r[1] - l[1])
  html(
    'airMixture',
    mixture.map(([k, n]) => `<i style="width: ${n * 100}%; background: ${tint(k)};"></i>`).join(''),
  )
  html(
    'airSummary',
    mixture
      .slice(0, 3)
      .map(([k, n]) => `<span><i style="background: ${tint(k)};"></i>${formula(k)} ${percent(n)}</span>`)
      .join('') || '真空 · 无可取气体',
  )
  const top = air.space.room ? '顶窗 ' + Math.round(air.space.opening * 100) + '%' : ''
  const action = event ? event.action + ' ' + event.amount.toFixed(1) + ' SL' : ''
  const note = flow?.reaction
    ? CHEMICAL_REACTIONS[flow.reaction]?.name + ' ' + ((flow.heat ?? 0) > 0 ? '放热' : '吸热')
    : air.pressure >= 2.45
      ? '背压高，检查排气去向'
      : air.pressure < 0.6
        ? '局部低压，检查补气'
        : (air.fractions.o2 ?? 0) < (air.space.fractions.o2 ?? 0) - 0.02
          ? '氧含量下降，检查废气回流'
          : action
  show('airHint', [top, note || (!pinned ? '点选格子固定读数' : ''), speed].filter(Boolean).join(' · '))
  if (!element('airDetails').hidden) {
    html(
      'airRows',
      mixture
        .map(([k, n]) => {
          const pressure = partialPressure(air, k)
          return `<div class="air-table"><span>${FLUIDS[k]?.name} ${formula(k)}</span><span>${percent(n)}</span><span>${pressure > 0 && pressure < 0.0001 ? pressure.toExponential(1) : pressure.toFixed(4)}</span></div>`
        })
        .join(''),
    )
    const perSecond = (n = 0) => (Math.max(0, n) / MIX_STEP).toFixed(1)
    const vertical =
      game.world.space.enabled || a.map.layers === 2
        ? ' · ' + ((flow?.rise ?? 0) < 0 ? '下行 ' : '上行 ') + perSecond(Math.abs(flow?.rise ?? 0))
        : ''
    const name = ['北', '东', '南', '西']
    const from = flow?.from === undefined ? '' : ' · 主流来自' + name[flow.from] + '侧'
    const toward = flow?.toward === undefined ? '' : ' · 流向' + name[flow.toward] + '侧'
    show(
      'airFlow',
      `格间流入 ${perSecond((flow?.incoming ?? 0) - (flow?.outsideIn ?? 0))} · 流出 ${perSecond((flow?.outgoing ?? 0) - (flow?.outsideOut ?? 0))}${vertical} SL/s${from}${toward}`,
    )
    show(
      'airSource',
      [
        `密度 ${air.density.toFixed(3)} g/L · 容积 ${air.volumeL.toFixed(0)} L`,
        `外界补入 ${perSecond(flow?.outsideIn)} · 排出 ${perSecond(flow?.outsideOut)} SL/s`,
        event
          ? '最近一次' + action + ' · ' + Math.max(0, a.clock - event.at).toFixed(1) + ' 秒前'
          : '青点取气 · 金点排气 · 红点耗氧或受阻',
      ].join('\n'),
    )
  }
}
