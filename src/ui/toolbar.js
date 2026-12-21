import { COSTS } from '@/data/buildings'
import { TOOL_HINTS } from '@/data/tools'
import { canvas } from '@/rendering/surface'
import { clearBoxSelection, executeBatchDemolish } from '@/ui/batch'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { evaluatePlacement, hasHoverPreview } from '@/world/placement'
import { game } from '@/app/session'
import { inBounds } from '@/world/grid'
import { ui } from '@/ui/state'
import { updateInspector } from '@/ui/inspector/inspector'

// ===== UI Event Wiring =====
const MENU_CATEGORIES = {
  prod: [
    { tool: 'miner', icon: '⛏️', name: '采矿机', cost: '$' + COSTS.miner },
    { tool: 'pump', icon: '💧', name: '液体泵', cost: '$' + COSTS.pump },
    { tool: 'intake', icon: '🌬️', name: '鼓风机', cost: '$' + COSTS.intake },
  ],
  craft: [
    { tool: 'furnace', icon: '🧱', name: '火炉', cost: '$' + COSTS.furnace },
    { tool: 'smelter', icon: '🔥', name: '电热腔', cost: '$' + COSTS.smelter },
    { tool: 'electrolyzer', icon: '⚗️', name: '电解槽', cost: '$' + COSTS.electrolyzer },
    { tool: 'gas_sep', icon: '🔬', name: '气分阀', cost: '$' + COSTS.gas_sep },
    { tool: 'caster', icon: '🏗️', name: '铸造机', cost: '$' + COSTS.caster },
    { tool: 'assembler', icon: '⚙️', name: '组装机', cost: '$' + COSTS.assembler },
  ],
  logistics: [
    { tool: 'belt', icon: '➡️', name: '传送带', cost: '$' + COSTS.belt },
    { tool: 'insulated_belt', icon: '🚇', name: '隧道带', cost: '$' + COSTS.insulated_belt },
    { tool: 'splitter', icon: '🔀', name: '分流器', cost: '$' + COSTS.splitter },
    { tool: 'merger', icon: '🔗', name: '合流器', cost: '$' + COSTS.merger },
    { tool: 'bridge', icon: '🌉', name: '运输桥', cost: '$' + COSTS.bridge },
    { tool: 'storage', icon: '📦', name: '缓存箱', cost: '$' + COSTS.storage },
    { tool: 'packer', icon: '🎁', name: '打包机', cost: '$' + COSTS.packer },
    { tool: 'bottler', icon: '🧴', name: '灌装机', cost: '$' + COSTS.bottler },
    { tool: 'pipe', icon: '🧪', name: '低压管', cost: '$' + COSTS.pipe },
    { tool: 'insulated_pipe', icon: '🧱', name: '隔热管', cost: '$' + COSTS.insulated_pipe },
    { tool: 'hp_pipe', icon: '🟨', name: '高压管', cost: '$' + COSTS.hp_pipe },
    { tool: 'valve', icon: '🎛️', name: '管道阀', cost: '$' + COSTS.valve },
    { tool: 'steam_trap', icon: '🚰', name: '疏水阀', cost: '$' + COSTS.steam_trap },
    { tool: 'tank', icon: '🛢️', name: '储罐', cost: '$' + COSTS.tank },
    { tool: 'hp_tank', icon: '🔋', name: '高压罐', cost: '$' + COSTS.hp_tank },
    { tool: 'compressor', icon: '🗜️', name: '压缩机', cost: '$' + COSTS.compressor },
    { tool: 'regulator', icon: '🌀', name: '减压阀', cost: '$' + COSTS.regulator },
    { tool: 'heat_pipe', icon: '🔥', name: '导热管', cost: '$' + COSTS.heat_pipe },
    { tool: 'heat_exchanger', icon: '🌡️', name: '换热器', cost: '$' + COSTS.heat_exchanger },
    { tool: 'vent', icon: '💨', name: '排气口', cost: '$' + COSTS.vent },
  ],
  power: [
    { tool: 'solar', icon: '☀️', name: '太阳能', cost: '$' + COSTS.solar },
    { tool: 'turbine', icon: '🌀', name: '气轮发电', cost: '$' + COSTS.turbine },
    { tool: 'hydro_turbine', icon: '🌊', name: '水轮发电', cost: '$' + COSTS.hydro_turbine },
    { tool: 'cell', icon: '🔋', name: '电化学槽', cost: '$' + COSTS.cell },
    { tool: 'relay', icon: '📡', name: '中继器', cost: '$' + COSTS.relay },
    { tool: 'terminal', icon: '⚡', name: '输电端', cost: '$' + COSTS.terminal },
  ],
}

function findCatForTool(tool) {
  if (tool === 'pan') return 'pan'
  for (const [cat, items] of Object.entries(MENU_CATEGORIES)) {
    if (items.some((it) => it.tool === tool)) return cat
  }
  return null
}

export function renderSubMenu(cat) {
  const sub = document.getElementById('subMenu')
  const items = MENU_CATEGORIES[cat]
  if (!items || items.length === 0) {
    sub.classList.remove('show')
    sub.innerHTML = ''
    return
  }
  sub.innerHTML = items
    .map(
      (it) => `
          <button class="sub-btn ${ui.activeTool === it.tool ? 'active' : ''}" data-tool="${it.tool}">
            <span class="tool-icon">${it.icon}</span>
            <span class="tool-name">${it.name}</span>
            <span class="tool-cost">${game.runtime.creativeMode ? '免费' : it.cost}</span>
          </button>
        `,
    )
    .join('')
  sub.classList.add('show')
  sub.querySelectorAll('.sub-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ensureAudio()
      selectTool(btn.dataset.tool)
      sfxRotate()
    })
  })
}

function syncMenuUI() {
  document.querySelectorAll('#toolGrid .tool-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cat === ui.activeMenuCat)
  })
  renderSubMenu(ui.activeMenuCat)
}

export function updateCanvasCursor(tile = null) {
  if (!canvas) return
  if (ui.activeTool === 'pan') {
    if (ui.isPointerDown && ui.dragMoved) {
      canvas.style.cursor = 'grabbing'
    } else if (tile && inBounds(tile.x, tile.y) && game.world.grid[tile.y][tile.x]) {
      canvas.style.cursor = 'pointer'
    } else {
      canvas.style.cursor = 'default'
    }
    return
  }
  if (ui.activeTool === 'demolish') {
    canvas.style.cursor = 'crosshair'
    return
  }
  if (tile && inBounds(tile.x, tile.y)) {
    const ev = evaluatePlacement(game, tile.x, tile.y, ui.activeTool)
    canvas.style.cursor = ev.ok ? 'crosshair' : 'not-allowed'
  } else {
    canvas.style.cursor = 'crosshair'
  }
}

export function selectTool(tool) {
  if (tool !== 'demolish') {
    clearBoxSelection()
  }
  if (tool !== 'pan') {
    ui.selectedTerrain = null
  }
  if (!hasHoverPreview(tool)) {
    ui.buildPreview = null
  }
  ui.activeTool = tool
  const cat = findCatForTool(tool)
  if (cat) {
    ui.activeMenuCat = cat
  } else if (tool === 'demolish') {
    ui.activeMenuCat = 'demolish'
    ui.selectedCell = null
    updateInspector()
  }
  document.getElementById('dockHint').textContent = TOOL_HINTS[tool] || ''
  syncMenuUI()
  updateCanvasCursor(ui.buildPreview)
}

// Helper: trigger Level 1 bottom dock category by index/name (matching exact left-to-right order)
export function openPrimaryMenuCat(cat) {
  ensureAudio()
  if (cat === 'pan') {
    selectTool('pan')
    sfxRotate()
    return
  }
  if (cat === 'demolish') {
    selectTool('demolish')
    sfxRotate()
    return
  }
  const items = MENU_CATEGORIES[cat]
  if (!items || items.length === 0) return
  ui.activeMenuCat = cat
  if (!items.some((it) => it.tool === ui.activeTool)) {
    selectTool(items[0].tool)
  } else {
    syncMenuUI()
  }
  sfxRotate()
}
export function bindUiToolbar() {
  document.querySelectorAll('#toolGrid .tool-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ensureAudio()
      const cat = btn.dataset.cat
      if (cat === 'pan') {
        selectTool('pan')
        sfxRotate()
        return
      }
      if (cat === 'demolish') {
        if (ui.activeTool === 'demolish' && ui.boxSelection && !ui.boxSelecting) {
          executeBatchDemolish()
          return
        }
        selectTool('demolish')
        sfxRotate()
        return
      }
      const items = MENU_CATEGORIES[cat]
      if (items && items.length > 0) {
        if (ui.activeMenuCat !== cat || !items.some((it) => it.tool === ui.activeTool)) {
          selectTool(items[0].tool)
        } else {
          syncMenuUI()
        }
        sfxRotate()
      }
    })
  })
}
