import { game } from '@/app/session'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { getPortFilterList, setPortFilterList, togglePortFilterKey } from '@/buildings/ports'
import { getSmartRecommendedKeys, type FilterScope } from '@/buildings/recommendations'
import { requiredAt } from '@/core/collections'
import { isDirection } from '@/core/directions'
import type { Building, Direction } from '@/core/types/building'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { getSubstanceInfo } from '@/data/materials'
import { saveGame } from '@/persistence/local'
import { render } from '@/rendering/renderer'
import { createSliderInputControl } from '@/ui/controls/slider'
import { element } from '@/ui/dom'
import { hasObserveView, hasPortConfig, syncInspectorTabUI } from '@/ui/inspector/tabState'
import { getNeighborPortTag } from '@/ui/ports/layout'
import { ui } from '@/ui/state'
export interface PortRole {
  label: string
  active: boolean
  activeCls?: string
  title?: string
  disabled?: boolean
  onSelect: () => void
}
interface PortConfig {
  roles: PortRole[]
  filterScope: FilterScope | null
  redraw: () => void
}

export function buildPortFilterBadgeHTML(b: Building, d: Direction) {
  const flt = getPortFilterList(b, d)
  if (flt.length === 0) return ''
  const first = getSubstanceInfo(requiredAt(flt, 0))
  const label = flt.length === 1 ? first.name : `${first.name} +${flt.length - 1}`
  return `<div class="port-filter-badge"><span class="port-filter-dot" style="background:${first.color};"></span><span>${label}</span></div>`
}

export function hidePortConfigDrawer() {
  const drawer = element('portConfigDrawer')
  if (drawer) {
    drawer.classList.remove('show')
    drawer.innerHTML = ''
  }
}

export function ensureSelectedPortDir(x: number, y: number, preferredDir = 0) {
  const key = `${x},${y}`
  if (ui.selectedPortKey !== key) {
    ui.selectedPortKey = key
    ui.selectedPortDir = isDirection(preferredDir) ? preferredDir : 0
    ui.portPickerExpanded = false
  }
  return ui.selectedPortDir
}

export function renderPortConfigDrawer(x: number, y: number, b: Building, d: Direction, cfg: PortConfig) {
  const drawer = element('portConfigDrawer')
  if (!drawer) return
  const dirNames = ['上 (↑)', '右 (→)', '下 (↓)', '左 (←)']
  drawer.classList.add('show')
  drawer.innerHTML = ''

  const head = document.createElement('div')
  head.className = 'port-drawer-head'
  head.innerHTML = `<span>配置方向：${dirNames[d]}</span><span class="port-drawer-nb">相邻：${getNeighborPortTag(x, y, d)}</span>`
  drawer.appendChild(head)

  // Role segmented control
  const seg = document.createElement('div')
  seg.className = 'port-role-seg'
  for (const r of cfg.roles) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'port-role-btn' + (r.active ? ` active ${r.activeCls || ''}` : '')
    btn.textContent = r.label
    if (r.disabled) btn.disabled = true
    if (r.title) btn.title = r.title
    btn.addEventListener('click', () => {
      ensureAudio()
      r.onSelect()
      ui.portSignature = ''
      sfxRotate()
      saveGame(game)
      syncInspectorTabUI(true, hasObserveView(b.type), hasPortConfig(b.type))
      cfg.redraw()
      render()
    })
    seg.appendChild(btn)
  }
  drawer.appendChild(seg)

  // Whitelist filter UI (only for output-capable roles)
  if (cfg.filterScope) {
    const curFlt = getPortFilterList(b, d)
    const sec = document.createElement('div')
    sec.className = 'port-filter-section'

    const bar = document.createElement('div')
    bar.className = 'port-filter-bar'
    const blend = !b.legacy && (cfg.filterScope === 'fluid' || cfg.filterScope === 'tank_bottom')
    const title = document.createElement('span')
    title.textContent = blend ? '整股放行条件' : '白名单过滤（空=全部放行）'
    bar.appendChild(title)
    const act = document.createElement('div')
    act.className = 'port-filter-actions'

    const allBtn = document.createElement('button')
    allBtn.type = 'button'
    allBtn.className = 'port-chip' + (curFlt.length === 0 ? ' selected' : '')
    allBtn.textContent = curFlt.length === 0 ? '✓ 全部放行' : '全部放行'
    allBtn.addEventListener('click', () => {
      ensureAudio()
      setPortFilterList(b, d, [])
      ui.portSignature = ''
      sfxRotate()
      saveGame(game)
      syncInspectorTabUI(true, hasObserveView(b.type), hasPortConfig(b.type))
      cfg.redraw()
      render()
    })
    act.appendChild(allBtn)

    if (curFlt.length > 0) {
      const cntTag = document.createElement('span')
      cntTag.style.cssText = 'color:#38bdf8;font-weight:700;'
      cntTag.textContent = `已选 ${curFlt.length} 项`
      act.appendChild(cntTag)
    }
    bar.appendChild(act)
    sec.appendChild(bar)

    if (blend) {
      const hint = document.createElement('small')
      hint.className = 'purity-hint'
      hint.textContent =
        '选中流体的合计占比达标才放行，原比例一起流出。留空不限。' +
        (cfg.filterScope === 'tank_bottom' ? ' 固体仍逐件筛选。' : '')
      sec.appendChild(hint)
      if (curFlt.some((k) => !!FLUIDS[k]))
        sec.appendChild(
          createSliderInputControl({
            label: '最低纯度',
            unit: '%',
            min: 1,
            max: 100,
            step: 1,
            value: b.minPurity?.[d] ?? 100,
            onChange(value, commit) {
              b.minPurity ??= {}
              b.minPurity[d] = value
              if (commit) saveGame(game)
            },
          }),
        )
    }
    // Layer 1: Smart recommended + already selected chips
    const recKeys = [...new Set([...curFlt, ...getSmartRecommendedKeys(game, x, y, b, cfg.filterScope)])]
    const makeChip = (k: string) => {
      const info = getSubstanceInfo(k)
      const chip = document.createElement('button')
      chip.type = 'button'
      const isSel = curFlt.some((key) => key === k)
      chip.className = 'port-chip' + (isSel ? ' selected' : '')
      chip.innerHTML = `<span class="port-filter-dot" style="background:${info.color};"></span><span>${info.name}</span>`
      chip.addEventListener('click', () => {
        ensureAudio()
        togglePortFilterKey(b, d, k)
        ui.portSignature = ''
        sfxRotate()
        saveGame(game)
        syncInspectorTabUI(true, hasObserveView(b.type), hasPortConfig(b.type))
        cfg.redraw()
        render()
      })
      return chip
    }

    const recRow = document.createElement('div')
    recRow.className = 'port-chip-row'
    recKeys.forEach((k) => recRow.appendChild(makeChip(k)))
    sec.appendChild(recRow)

    // Layer 2: Only substances NOT already shown in Layer 1 (non-equation / other substances)
    const recSet = new Set(recKeys)
    const otherCats = []
    if (cfg.filterScope === 'solid' || cfg.filterScope === 'tank_bottom') {
      const remItems = Object.keys(ITEMS).filter((k) => !recSet.has(k))
      const ores = remItems.filter((k) => /ore|coal|limestone|sand|slag|feo|pbso4|pbo2/.test(k))
      const ingots = remItems.filter((k) => /ingot|bar|plate|wire/.test(k) && !ores.includes(k))
      const others = remItems.filter((k) => !ores.includes(k) && !ingots.includes(k))
      if (ores.length) otherCats.push({ title: '其他矿石 / 燃料 / 副产物', keys: ores })
      if (ingots.length) otherCats.push({ title: '其他金属锭 / 板材', keys: ingots })
      if (others.length) otherCats.push({ title: '其他零件 / 成品', keys: others })
    }
    if (cfg.filterScope === 'gas') {
      const remGases = Object.keys(FLUIDS).filter((k) => FLUIDS[k]?.kind === 'gas' && !recSet.has(k))
      if (remGases.length) otherCats.push({ title: '其他气体', keys: remGases })
    } else if (cfg.filterScope === 'fluid' || cfg.filterScope === 'tank_bottom') {
      const remFluids = Object.keys(FLUIDS).filter((k) => !recSet.has(k))
      const liqs = remFluids.filter((k) => FLUIDS[k]?.kind === 'liquid' && !/^molten_/.test(k))
      const molt = remFluids.filter((k) => /^molten_/.test(k))
      const gases = remFluids.filter((k) => FLUIDS[k]?.kind === 'gas')
      if (liqs.length) otherCats.push({ title: '其他液体', keys: liqs })
      if (gases.length) otherCats.push({ title: '其他气体', keys: gases })
      if (molt.length) otherCats.push({ title: '其他熔融金属', keys: molt })
    }

    if (otherCats.length > 0) {
      const toggleBtn = document.createElement('button')
      toggleBtn.type = 'button'
      toggleBtn.className = 'port-picker-toggle'
      toggleBtn.textContent = ui.portPickerExpanded ? '▾ 收起其他物质' : '＋ 选择其他物质'
      toggleBtn.addEventListener('click', () => {
        ui.portPickerExpanded = !ui.portPickerExpanded
        ui.portSignature = ''
        cfg.redraw()
      })
      sec.appendChild(toggleBtn)

      if (ui.portPickerExpanded) {
        const box = document.createElement('div')
        box.className = 'port-picker-box'
        for (const c of otherCats) {
          const wrap = document.createElement('div')
          const t = document.createElement('div')
          t.className = 'port-picker-cat'
          t.textContent = c.title
          wrap.appendChild(t)
          const r = document.createElement('div')
          r.className = 'port-chip-row'
          c.keys.forEach((k) => r.appendChild(makeChip(k)))
          wrap.appendChild(r)
          box.appendChild(wrap)
        }
        sec.appendChild(box)
      }
    }
    drawer.appendChild(sec)
  }
}
