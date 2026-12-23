import { atmospherePreset } from '@/data/atmosphere'
import { game } from '@/app/session'
import { ensureAudio, sfxOrder, sfxRotate } from '@/audio/effects'
import { randomSeedString } from '@/core/random'
import { saveGame } from '@/persistence/local'
import { frameStarter } from '@/ui/guidance'
import { render } from '@/rendering/renderer'
import { fallbackCopy } from '@/ui/controls/clipboard'
import { element } from '@/ui/dom'
import { showToast, updateHUD } from '@/ui/hud'
import { updateInspector } from '@/ui/inspector/inspector'
import { MAX_SEED_LENGTH, validateSeed } from '@/world/seed'
import { setupStarterFactory } from '@/world/starter'

const seedModal = element('seedModal')

const seedInput = element('seedInput', 'input')

const preset = element('airPreset', 'select')
function explainPreset() {
  element('airPresetNote').textContent =
    preset.value === 'workshop'
      ? '地图中央有双层厂房。在空气图层点选室内格子，可开关顶窗、切换高度。'
      : preset.value === 'valley'
        ? '西侧 8 列富含二氧化碳。观察西风将它带向哪里。'
        : '起始组成为 78% 氮气、20% 氧气、1% 氩气和 1% 二氧化碳。'
}

function openSeedModal() {
  const map = game.world.atmosphere.map
  preset.value = map.layers === 2 ? 'workshop' : map.wind ? 'valley' : 'plain'
  explainPreset()
  element('currentSeedLabel').textContent = game.world.mapSeed
  element('currentBiomeLabel').textContent = game.world.currentBiome.name
  seedInput.value = game.world.mapSeed
  seedModal.classList.add('show')
}
export function bindUiDialogsSeed() {
  preset.onchange = explainPreset
  seedInput.maxLength = MAX_SEED_LENGTH
  seedInput.addEventListener('input', () => seedInput.setCustomValidity(''))
  element('btnSeed', 'button').addEventListener('click', () => {
    ensureAudio()
    openSeedModal()
  })

  element('closeSeed', 'button').addEventListener('click', () => {
    seedModal.classList.remove('show')
  })

  element('cancelSeed', 'button').addEventListener('click', () => {
    seedModal.classList.remove('show')
  })

  seedModal.addEventListener('click', (e) => {
    if (e.target === seedModal) seedModal.classList.remove('show')
  })

  element('btnRollSeed', 'button').addEventListener('click', () => {
    ensureAudio()
    seedInput.value = randomSeedString(game)
    sfxRotate()
  })

  element('btnCopySeed', 'button').addEventListener('click', () => {
    const text = game.world.mapSeed
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => showToast('已复制种子：' + text))
        .catch(() => {
          fallbackCopy(text)
        })
    } else {
      fallbackCopy(text)
    }
  })

  element('btnApplySeed', 'button').addEventListener('click', () => {
    ensureAudio()
    let chosen
    try {
      chosen = validateSeed(seedInput.value.trim() || randomSeedString(game))
    } catch (error) {
      seedInput.setCustomValidity(error instanceof Error ? error.message : '无效的地图种子')
      seedInput.reportValidity()
      return
    }
    const profile = preset.value === 'workshop' || preset.value === 'valley' ? preset.value : 'plain'
    setupStarterFactory(game, chosen, atmospherePreset(profile))
    frameStarter()
    saveGame(game, true)
    updateHUD()
    updateInspector()
    render()
    seedModal.classList.remove('show')
    sfxOrder()
    showToast(`已生成新地图（${game.world.mapSeed} · ${game.world.currentBiome.name}）`)
  })
}
