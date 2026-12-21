import { centerCamera } from '@/rendering/camera'
import { ensureAudio, sfxOrder, sfxRotate } from '@/audio/effects'
import { fallbackCopy } from '@/ui/controls/clipboard'
import { game } from '@/app/session'
import { MAX_SEED_LENGTH, validateSeed } from '@/world/seed'
import { randomSeedString } from '@/core/random'
import { render } from '@/rendering/renderer'
import { saveGame } from '@/persistence/local'
import { setupStarterFactory } from '@/world/starter'
import { showToast, updateHUD } from '@/ui/hud'
import { updateInspector } from '@/ui/inspector/inspector'

const seedModal = document.getElementById('seedModal')

const seedInput = document.getElementById('seedInput')

function openSeedModal() {
  document.getElementById('currentSeedLabel').textContent = game.world.mapSeed
  document.getElementById('currentBiomeLabel').textContent = game.world.currentBiome.name
  seedInput.value = game.world.mapSeed
  seedModal.classList.add('show')
}
export function bindUiDialogsSeed() {
  seedInput.maxLength = MAX_SEED_LENGTH
  seedInput.addEventListener('input', () => seedInput.setCustomValidity(''))
  document.getElementById('btnSeed').addEventListener('click', () => {
    ensureAudio()
    openSeedModal()
  })

  document.getElementById('closeSeed').addEventListener('click', () => {
    seedModal.classList.remove('show')
  })

  document.getElementById('cancelSeed').addEventListener('click', () => {
    seedModal.classList.remove('show')
  })

  seedModal.addEventListener('click', (e) => {
    if (e.target === seedModal) seedModal.classList.remove('show')
  })

  document.getElementById('btnRollSeed').addEventListener('click', () => {
    ensureAudio()
    seedInput.value = randomSeedString(game)
    sfxRotate()
  })

  document.getElementById('btnCopySeed').addEventListener('click', () => {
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

  document.getElementById('btnApplySeed').addEventListener('click', () => {
    ensureAudio()
    let chosen
    try {
      chosen = validateSeed(seedInput.value.trim() || randomSeedString(game))
    } catch (error) {
      seedInput.setCustomValidity(error instanceof Error ? error.message : '无效的地图种子')
      seedInput.reportValidity()
      return
    }
    setupStarterFactory(game, chosen)
    centerCamera(1)
    saveGame(game, true)
    updateHUD()
    updateInspector()
    render()
    seedModal.classList.remove('show')
    sfxOrder()
    showToast(`🗺️ 已生成新地图（${game.world.mapSeed} · ${game.world.currentBiome.name}）`)
  })
}
