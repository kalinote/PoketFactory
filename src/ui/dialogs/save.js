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
const importError = document.getElementById('importError')
const importButton = document.getElementById('btnImportSave')
let exportRequest = 0

async function refreshExportCode() {
  exportMeta.textContent = '生成中...'
  const request = ++exportRequest
  exportBox.value = ''
  try {
    const code = await encodeSaveString(game)
    if (request !== exportRequest) return
    exportBox.value = code
    exportMeta.textContent = `${code.length} 字符 · v${SAVE_VERSION}`
  } catch {
    if (request === exportRequest) exportMeta.textContent = '导出失败，请重试'
  }
}

const resetModal = document.getElementById('resetModal')
export function bindUiDialogsSave() {
  document
    .getElementById('storageNotice')
    .addEventListener('click', () => document.getElementById('btnSave').click())
  document.getElementById('btnSave').addEventListener('click', () => {
    importError.textContent = ''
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
    importError.textContent = ''
    importBox.focus()
  })

  importButton.addEventListener('click', async () => {
    ensureAudio()
    const raw = importBox.value.trim()
    if (!raw) {
      importError.textContent = '请先粘贴存档字符串'
      return
    }
    importButton.disabled = true
    importError.textContent = ''
    try {
      const info = await decodeAndApplySaveString(game, raw)
      saveModal.classList.remove('show')
      sfxOrder()
      showToast(
        info.saved
          ? `✅ 导入成功（v${info.version} · 种子 ${info.seed}）`
          : '已恢复工厂，进度未保存，请导出备份',
      )
    } catch (err) {
      sfxDemolish()
      importError.textContent = err instanceof Error ? err.message : '导入失败'
    } finally {
      importButton.disabled = false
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
    saveGame(game, true)
    updateHUD()
    updateInspector()
    resetModal.classList.remove('show')
    showToast(`🗺️ 已开启新随机地图（${game.world.mapSeed} · ${game.world.currentBiome.name}）`)
  })
}
