import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { CHEMICAL_REACTIONS, ELECTROCHEM_SYSTEMS, EMERGENT_RULES } from '@/data/reactions'
import { DX, DY } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { FLUID_LIST, ITEM_LIST } from '@/persistence/codec/tables'
import { ITEMS } from '@/data/items'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { game } from '@/app/session'
import { getChamberHost } from '@/buildings/chambers'
import { getNeighborPortTag } from '@/ui/ports/layout'
import { getPortFilterList, setPortFilterList, togglePortFilterKey } from '@/buildings/ports'
import { getTankHost, isTank } from '@/buildings/tanks'
import { hasObserveView, hasPortConfig, syncInspectorTabUI } from '@/ui/inspector/tabs'
import { inBounds } from '@/world/grid'
import { isFluidContainer, isThermalChamber } from '@/buildings/kinds'
import { renderPortsTabView } from '@/ui/ports/diagram'
import { render } from '@/rendering/renderer'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { saveGame } from '@/persistence/local'
import { storageItemKey } from '@/buildings/items'
import { ui } from '@/ui/state'

export function getSubstanceInfo(key) {
  if (ITEMS[key]) return { name: ITEMS[key].name, color: ITEMS[key].color || '#fbbf24', phase: 'solid' }
  if (FLUIDS[key])
    return {
      name: FLUIDS[key].name,
      color: FLUIDS[key].color || '#38bdf8',
      phase: FLUIDS[key].kind || 'fluid',
    }
  return { name: key, color: '#94a3b8', phase: 'other' }
}

export function buildPortFilterBadgeHTML(b, d) {
  const flt = getPortFilterList(b, d)
  if (flt.length === 0) return ''
  const first = getSubstanceInfo(flt[0])
  const label = flt.length === 1 ? first.name : `${first.name} +${flt.length - 1}`
  return `<div class="port-filter-badge"><span class="port-filter-dot" style="background:${first.color};"></span><span>${label}</span></div>`
}

export function hidePortConfigDrawer() {
  const drawer = document.getElementById('portConfigDrawer')
  if (drawer) {
    drawer.classList.remove('show')
    drawer.innerHTML = ''
  }
}

export function ensureSelectedPortDir(x, y, preferredDir = 0) {
  const key = `${x},${y}`
  if (ui.selectedPortKey !== key) {
    ui.selectedPortKey = key
    ui.selectedPortDir = preferredDir >= 0 && preferredDir < 4 ? preferredDir : 0
    ui.portPickerExpanded = false
  }
  return ui.selectedPortDir
}

export function getSmartRecommendedKeys(x, y, b, filterScope) {
  const rec = []
  const scopeAllows = (k) => {
    if (!k) return false
    if (filterScope === 'solid') return !!ITEMS[k]
    if (filterScope === 'gas') return !!(FLUIDS[k] && FLUIDS[k].kind === 'gas')
    if (filterScope === 'fluid') return !!FLUIDS[k]
    if (filterScope === 'tank_bottom') return !!(FLUIDS[k] || ITEMS[k])
    return false
  }
  const add = (k) => {
    if (scopeAllows(k) && !rec.includes(k)) rec.push(k)
  }
  const addRuleSubstances = (rule) => {
    if (!rule) return
    if (rule.solidInputs) Object.keys(rule.solidInputs).forEach(add)
    if (rule.solidOutputs) rule.solidOutputs.forEach(add)
    if (rule.primaryOutput) add(rule.primaryOutput)
    if (rule.gasInputs) Object.keys(rule.gasInputs).forEach(add)
    if (rule.gasOutputs) Object.keys(rule.gasOutputs).forEach(add)
    if (rule.liquidInputs) Object.keys(rule.liquidInputs).forEach(add)
    if (rule.liquidOutputs) Object.keys(rule.liquidOutputs).forEach(add)
    if (rule.catalyst) add(rule.catalyst)
  }
  const addChamberEquations = (ch) => {
    if (!ch) return
    let matchedAny = false
    for (const rid of [ch.activeRuleId, ch.pendingRuleId, ch.lastRuleId]) {
      if (rid && CHEMICAL_REACTIONS[rid]) {
        addRuleSubstances(CHEMICAL_REACTIONS[rid])
        matchedAny = true
      }
    }
    const curS = new Set((ch.solids || []).map((s) => s.type))
    const curG = new Set()
    for (const [k, v] of Object.entries(ch.gasesIn || {})) if (v > 0.5) curG.add(k)
    for (const [k, v] of Object.entries(ch.gasOutBuf || {})) if (v > 0.05) curG.add(k)
    const hasW = (ch.waterInL || 0) > 0.005
    const hasM = (ch.ch3ohInL || 0) > 0.005
    for (const rule of EMERGENT_RULES) {
      if (rule.inTank) continue
      const sHit = rule.solidInputs && Object.keys(rule.solidInputs).some((k) => curS.has(k))
      const gHit = rule.gasInputs && Object.keys(rule.gasInputs).some((k) => curG.has(k))
      const lHit =
        rule.liquidInputs && ((rule.liquidInputs.water && hasW) || (rule.liquidInputs.ch3oh && hasM))
      if (sHit || gHit || lHit) {
        addRuleSubstances(rule)
        matchedAny = true
      }
    }
    for (const it of ch.outputQueue || []) add(it.type)
    for (const it of ch.solids || []) add(it.type)
    for (const [k, v] of Object.entries(ch.gasOutBuf || {})) if (v > 0.01) add(k)
    for (const [k, v] of Object.entries(ch.liqOutBuf || {})) if (v > 0.005) add(k)
    for (const [k, v] of Object.entries(ch.gasesIn || {})) if (v > 0.5) add(k)
    if (ch.type === 'furnace') add('co2')
    if (!matchedAny && rec.length === 0) {
      for (const rule of EMERGENT_RULES) {
        if (!rule.inTank) addRuleSubstances(rule)
      }
    }
  }
  const addTankEquations = (tk) => {
    if (!tk) return
    let matchedAny = false
    for (const rid of [tk.activeRuleId, tk.lastRuleId]) {
      if (rid && CHEMICAL_REACTIONS[rid]) {
        addRuleSubstances(CHEMICAL_REACTIONS[rid])
        matchedAny = true
      }
    }
    const fm = tk.fluids || {}
    const curF = new Set(
      Object.entries(fm)
        .filter(([, v]) => v > 0.01)
        .map(([k]) => k),
    )
    const curS = new Set((tk.solids || []).map((s) => s.type))
    for (const rule of EMERGENT_RULES) {
      const sHit = rule.solidInputs && Object.keys(rule.solidInputs).some((k) => curS.has(k))
      const fHit =
        (rule.liquidInputs && Object.keys(rule.liquidInputs).some((k) => curF.has(k))) ||
        (rule.gasInputs && Object.keys(rule.gasInputs).some((k) => curF.has(k)))
      if ((rule.inTank && (sHit || fHit)) || (sHit && fHit)) {
        addRuleSubstances(rule)
        matchedAny = true
      }
    }
    curF.forEach(add)
    for (const it of tk.outputQueue || []) add(it.type)
    for (const it of tk.solids || []) add(it.type)
    if (!matchedAny && rec.length === 0) {
      for (const rule of EMERGENT_RULES) {
        if (rule.inTank) addRuleSubstances(rule)
      }
      add('water')
      add('steam')
    }
  }

  const hostC =
    b.type === 'chamber_ext' ? getChamberHost(game, x, y) : isThermalChamber(b.type) ? { b } : null
  const hostT = b.type === 'tank_ext' ? getTankHost(game, x, y) : isTank(b.type) ? { b } : null

  if (hostC && hostC.b) {
    addChamberEquations(hostC.b)
  } else if (hostT && hostT.b) {
    addTankEquations(hostT.b)
  } else if (b.type === 'gas_sep') {
    for (let d = 0; d < 4; d++) {
      const res = resolveFluidSourceAcrossBridge(game, x, y, d)
      const nb = res ? res.b : inBounds(x + DX[d], y + DY[d]) ? game.world.grid[y + DY[d]][x + DX[d]] : null
      if (!nb) continue
      if (isFluidContainer(nb.type)) {
        for (const [k, v] of Object.entries(nb.fluids || {})) if (v > 0.05) add(k)
      }
      if (isThermalChamber(nb.type)) addChamberEquations(nb)
      else if (nb.type === 'chamber_ext') {
        const ch = getChamberHost(game, x + DX[d], y + DY[d])
        if (ch) addChamberEquations(ch.b)
      } else if (isTank(nb.type)) addTankEquations(nb)
      else if (nb.type === 'electrolyzer') {
        add('h2')
        add('o2')
      } else if (nb.type === 'intake') {
        add('o2')
      }
    }
    if (rec.length === 0) {
      for (const rule of EMERGENT_RULES) addRuleSubstances(rule)
      for (const sys of typeof ELECTROCHEM_SYSTEMS !== 'undefined'
        ? Object.values(ELECTROCHEM_SYSTEMS)
        : []) {
        if (sys.gasInputs) Object.keys(sys.gasInputs).forEach(add)
        if (sys.gasOutputs) Object.keys(sys.gasOutputs).forEach(add)
      }
    }
  } else if (b.type === 'storage') {
    for (const it of b.items || []) add(storageItemKey(it))
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d],
        ny = y + DY[d]
      if (!inBounds(nx, ny)) continue
      const nb = game.world.grid[ny][nx]
      if (!nb) continue
      if (isThermalChamber(nb.type)) addChamberEquations(nb)
      else if (nb.type === 'chamber_ext') {
        const ch = getChamberHost(game, nx, ny)
        if (ch) addChamberEquations(ch.b)
      } else if (nb.type === 'assembler') {
        const r = ASSEMBLER_RECIPES[nb.recipe]
        if (r) {
          Object.keys(r.inputs || {}).forEach(add)
          add(r.id)
        }
      }
    }
    if (rec.length === 0) {
      for (const rule of EMERGENT_RULES) addRuleSubstances(rule)
    }
  }
  return rec
}

export function renderPortConfigDrawer(x, y, b, d, cfg) {
  const drawer = document.getElementById('portConfigDrawer')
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
      ui.storagePortLastSig = ''
      sfxRotate()
      saveGame(game)
      syncInspectorTabUI(true, hasObserveView(b.type), hasPortConfig(b.type))
      renderPortsTabView(x, y, b, true)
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
    bar.innerHTML = `<span>白名单过滤（空=全部放行）</span>`
    const act = document.createElement('div')
    act.className = 'port-filter-actions'

    const allBtn = document.createElement('button')
    allBtn.type = 'button'
    allBtn.className = 'port-chip' + (curFlt.length === 0 ? ' selected' : '')
    allBtn.textContent = curFlt.length === 0 ? '✓ 全部放行' : '全部放行'
    allBtn.addEventListener('click', () => {
      ensureAudio()
      setPortFilterList(b, d, [])
      ui.storagePortLastSig = ''
      sfxRotate()
      saveGame(game)
      syncInspectorTabUI(true, hasObserveView(b.type), hasPortConfig(b.type))
      renderPortsTabView(x, y, b, true)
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

    // Layer 1: Smart recommended + already selected chips
    const recKeys = [...new Set([...curFlt, ...getSmartRecommendedKeys(x, y, b, cfg.filterScope)])]
    const makeChip = (k) => {
      const info = getSubstanceInfo(k)
      const chip = document.createElement('button')
      chip.type = 'button'
      const isSel = curFlt.includes(k)
      chip.className = 'port-chip' + (isSel ? ' selected' : '')
      chip.innerHTML = `<span class="port-filter-dot" style="background:${info.color};"></span><span>${info.name}</span>`
      chip.addEventListener('click', () => {
        ensureAudio()
        togglePortFilterKey(b, d, k)
        ui.storagePortLastSig = ''
        sfxRotate()
        saveGame(game)
        syncInspectorTabUI(true, hasObserveView(b.type), hasPortConfig(b.type))
        renderPortsTabView(x, y, b, true)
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
      const remItems = ITEM_LIST.filter((k) => !recSet.has(k))
      const ores = remItems.filter((k) => /ore|coal|limestone|sand|slag|feo|pbso4|pbo2/.test(k))
      const ingots = remItems.filter((k) => /ingot|bar|plate|wire/.test(k) && !ores.includes(k))
      const others = remItems.filter((k) => !ores.includes(k) && !ingots.includes(k))
      if (ores.length) otherCats.push({ title: '其他矿石 / 燃料 / 副产物', keys: ores })
      if (ingots.length) otherCats.push({ title: '其他金属锭 / 板材', keys: ingots })
      if (others.length) otherCats.push({ title: '其他零件 / 成品', keys: others })
    }
    if (cfg.filterScope === 'gas') {
      const remGases = FLUID_LIST.filter((k) => FLUIDS[k]?.kind === 'gas' && !recSet.has(k))
      if (remGases.length) otherCats.push({ title: '其他气体', keys: remGases })
    } else if (cfg.filterScope === 'fluid' || cfg.filterScope === 'tank_bottom') {
      const remFluids = FLUID_LIST.filter((k) => !recSet.has(k))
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
        ui.storagePortLastSig = ''
        renderPortsTabView(x, y, b, true)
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
