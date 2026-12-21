import { SAVE_VERSION } from '@/persistence/version'
import { centerCamera } from '@/rendering/camera'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { ensureAudio, sfxDemolish, sfxOrder, sfxRotate } from '@/audio/effects'
import { fallbackCopy } from '@/ui/controls/clipboard'
import { game } from '@/app/session'
import { randomSeedString } from '@/core/random'
import { saveGame } from '@/persistence/local'
import { setupStarterFactory } from '@/world/starter'
import { showToast, updateHUD } from '@/ui/hud'
import { updateInspector } from '@/ui/inspector/inspector'

const saveModal = document.getElementById('saveModal')

const exportBox = document.getElementById('exportBox')

const importBox = document.getElementById('importBox')

const exportMeta = document.getElementById('exportMeta')

async function refreshExportCode() {
  exportMeta.textContent = '生成中...'
  const code = await encodeSaveString(game)
  exportBox.value = code
  exportMeta.textContent = `${code.length} 字符 · v${SAVE_VERSION}`
}

const resetModal = document.getElementById('resetModal')
export function bindUiDialogsSave() {
  document.getElementById('btnSave').addEventListener('click', () => {
    ensureAudio()
    importBox.value = ''
    saveModal.classList.add('show')
    refreshExportCode()
  })

  document.getElementById('closeSave').addEventListener('click', () => {
    saveModal.classList.remove('show')
  })

  document.getElementById('closeSaveFooter').addEventListener('click', () => {
    saveModal.classList.remove('show')
  })

  saveModal.addEventListener('click', (e) => {
    if (e.target === saveModal) saveModal.classList.remove('show')
  })

  document.getElementById('btnRefreshSave').addEventListener('click', () => {
    ensureAudio()
    refreshExportCode()
    sfxRotate()
  })

  exportBox.addEventListener('click', () => {
    exportBox.select()
  })

  document.getElementById('btnCopySave').addEventListener('click', () => {
    const text = exportBox.value
    if (!text) return
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => showToast(`已复制存档码（${text.length} 字符）`))
        .catch(() => {
          fallbackCopy(text)
        })
    } else {
      fallbackCopy(text)
    }
  })

  document.getElementById('btnClearImport').addEventListener('click', () => {
    importBox.value = ''
    importBox.focus()
  })

  document.getElementById('btnImportSave').addEventListener('click', async () => {
    ensureAudio()
    const raw = importBox.value.trim()
    if (!raw) {
      showToast('请先粘贴存档字符串')
      return
    }
    try {
      const info = await decodeAndApplySaveString(game, raw)
      saveModal.classList.remove('show')
      sfxOrder()
      showToast(`✅ 导入成功（v${info.version} · 种子 ${info.seed}）`)
    } catch (err) {
      sfxDemolish()
      showToast('❌ ' + (err && err.message ? err.message : '导入失败'))
    }
  })

  document.getElementById('btnReset').addEventListener('click', () => {
    saveModal.classList.remove('show')
    resetModal.classList.add('show')
  })

  document.getElementById('closeReset').addEventListener('click', () => {
    resetModal.classList.remove('show')
  })

  document.getElementById('cancelReset').addEventListener('click', () => {
    resetModal.classList.remove('show')
  })

  resetModal.addEventListener('click', (e) => {
    if (e.target === resetModal) resetModal.classList.remove('show')
  })

  document.getElementById('confirmReset').addEventListener('click', () => {
    setupStarterFactory(game, randomSeedString(game))
    centerCamera(1)
    saveGame(game)
    updateHUD()
    updateInspector()
    resetModal.classList.remove('show')
    showToast(`🗺️ 已开启新随机地图（${game.world.mapSeed} · ${game.world.currentBiome.name}）`)
  })
}
