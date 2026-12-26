import { mediumText } from '@/ui/inspector/environment'
import { workshop } from '@/ui/space/state'
import { game } from '@/app/session'
import { sfxRotate } from '@/audio/effects'
import { formatMass } from '@/buildings/items'
import { ITEMS } from '@/data/items'
import { getEnvTemp, getTileThermalCap, isNearWater } from '@/simulation/environment/temperature'
import { element } from '@/ui/dom'
import { ui } from '@/ui/state'
import { selectTool } from '@/ui/toolbar'
import { getObstacle, getOre, inBounds } from '@/world/grid'

export function updateTerrainInspector(x: number, y: number, refresh: () => void) {
  const bar = element('inspectorBar')
  const ore = getOre(game, x, y)
  const obs = getObstacle(game, x, y)
  const nameEl = element('inspName')
  const coordEl = element('inspCoord')
  const statusEl = element('inspStatus')
  const effEl = element('inspEff')
  const tagEl = element('inspStateTag')
  const rateEl = element('inspRate')
  const controls = element('inspControls')

  coordEl.textContent = `(${x + 1}, ${y + 1})`
  const mLblT = element('inspMetricLabel')
  if (mLblT) mLblT.textContent = '地形'
  controls.innerHTML = ''
  const invBox = element('storageInvBox')
  if (invBox) invBox.classList.remove('show')
  const portBarT = document.getElementById('storagePortBar')
  if (portBarT) portBarT.classList.remove('show')
  const rxnBoxT = element('reactionBox')
  if (rxnBoxT) rxnBoxT.classList.remove('show')

  const def = ore ? ITEMS[ore] : null
  if (def) {
    const envT = getEnvTemp(game, x, y)
    const cap = getTileThermalCap(game, x, y)
    nameEl.textContent = `${def.name.replace('矿石', '')}矿脉` + (def.formula ? ` (${def.formula})` : '')
    statusEl.textContent = `${formatMass(def.massG)} · ρ${def.density}g/cm³ · 环境 ${envT.toFixed(1)}°C · 热容 ${cap.toFixed(2)}×`
    effEl.textContent = '可建造'
    effEl.className = 'eff-pill eff-high'
    tagEl.textContent = isNearWater(game, x, y) ? '临水高热容 · 需采矿机' : '需放置采矿机 (10kW)'
    rateEl.textContent = `${envT.toFixed(1)}°C`
    const minerBtn = document.createElement('button')
    minerBtn.className = 'mini-btn selected'
    minerBtn.textContent = '切换采矿机建造'
    minerBtn.addEventListener('click', () => {
      ui.selectedTerrain = null
      refresh()
      selectTool('miner')
      sfxRotate()
    })
    controls.appendChild(minerBtn)
  } else if (obs === 'water') {
    const cap = getTileThermalCap(game, x, y)
    nameEl.textContent = '水域 (H₂O)'
    statusEl.textContent = `天然水源 · ${mediumText(x, y, true)} · 热容 ${cap.toFixed(1)}×`
    effEl.textContent = '可抽水'
    effEl.className = 'eff-pill eff-high'
    tagEl.textContent = '高比热容冷源缓冲'
    rateEl.textContent = '无限水源'
    const pumpBtn = document.createElement('button')
    pumpBtn.className = 'mini-btn selected'
    pumpBtn.textContent = '切换液体泵建造'
    pumpBtn.addEventListener('click', () => {
      ui.selectedTerrain = null
      refresh()
      selectTool('pump')
      sfxRotate()
    })
    controls.appendChild(pumpBtn)
  } else if (obs === 'rock' || (obs === 'earth' && !workshop.follow)) {
    const envT = getEnvTemp(game, x, y)
    const cap = getTileThermalCap(game, x, y)
    nameEl.textContent = obs === 'rock' ? '岩石障碍' : '地层切面'
    statusEl.textContent = `坚硬岩层 · 环境 ${envT.toFixed(1)}°C · 热容 ${cap.toFixed(1)}× · 不可建造`
    effEl.textContent = '障碍'
    effEl.className = 'eff-pill eff-low'
    tagEl.textContent = '需绕行铺设'
    rateEl.textContent = '不可通行'
  } else {
    const envT = getEnvTemp(game, x, y)
    const cap = getTileThermalCap(game, x, y)
    const nearW = isNearWater(game, x, y)
    nameEl.textContent = nearW ? '湿润岸边地面' : '平整地面'
    statusEl.textContent = `地貌：${game.world.currentBiome.name} · ${mediumText(x, y)} · 热容 ${cap.toFixed(2)}×`
    effEl.textContent = nearW ? '高热容' : '空地'
    effEl.className = 'eff-pill eff-high'
    tagEl.textContent = nearW ? '临水高比热容缓冲' : '可自由建造'
    rateEl.textContent = `${envT.toFixed(1)}°C`
    const beltBtn = document.createElement('button')
    beltBtn.className = 'mini-btn'
    beltBtn.textContent = '铺设传送带'
    beltBtn.addEventListener('click', () => {
      ui.selectedTerrain = null
      refresh()
      selectTool('belt')
      sfxRotate()
    })
    controls.appendChild(beltBtn)
  }

  bar.classList.add('show')
}

export function updateTerrainInspectorStatusOnly() {
  if (!ui.selectedTerrain) return
  const { x, y } = ui.selectedTerrain
  if (!inBounds(x, y)) return
  const ore = getOre(game, x, y)
  const obs = getObstacle(game, x, y)
  const statusEl = element('inspStatus')
  const rateEl = element('inspRate')
  const envT = getEnvTemp(game, x, y)
  const cap = getTileThermalCap(game, x, y)
  const def = ore ? ITEMS[ore] : null
  if (def) {
    statusEl.textContent = `${formatMass(def.massG)} · ρ${def.density}g/cm³ · 环境 ${envT.toFixed(1)}°C · 热容 ${cap.toFixed(2)}×`
    rateEl.textContent = `${envT.toFixed(1)}°C`
  } else if (obs === 'water') {
    statusEl.textContent = `天然水源 · ${mediumText(x, y, true)} · 热容 ${cap.toFixed(1)}×`
    rateEl.textContent = `${envT.toFixed(1)}°C`
  } else if (obs === 'rock' || (obs === 'earth' && !workshop.follow)) {
    statusEl.textContent = `坚硬岩层 · 环境 ${envT.toFixed(1)}°C · 热容 ${cap.toFixed(1)}× · 不可建造`
    rateEl.textContent = `${envT.toFixed(1)}°C`
  } else {
    statusEl.textContent = `地貌：${game.world.currentBiome.name} · ${mediumText(x, y)} · 热容 ${cap.toFixed(2)}×`
    rateEl.textContent = `${envT.toFixed(1)}°C`
  }
}
