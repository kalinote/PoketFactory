import { centerCamera } from '@/rendering/camera'
import { ensureAudio, sfxOrder, sfxRotate } from '@/audio/effects'
import { fallbackCopy } from '@/ui/controls/clipboard'
import { game } from '@/app/session'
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
    const chosen = seedInput.value.trim() || randomSeedString(game)
    setupStarterFactory(game, chosen)
    centerCamera(1)
    saveGame(game)
    updateHUD()
    updateInspector()
    render()
    seedModal.classList.remove('show')
    sfxOrder()
    showToast(`🗺️ 已生成新地图（${game.world.mapSeed} · ${game.world.currentBiome.name}）`)
  })
}
