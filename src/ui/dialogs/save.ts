import { bindScaleDialog } from './scale'
import { game, settled } from '@/app/session'
import { ensureAudio, sfxDemolish, sfxOrder, sfxRotate } from '@/audio/effects'
import { randomSeedString } from '@/core/random'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { BACKUP_KEY } from '@/persistence/retrofit'
import { restoreJson } from '@/persistence/json/restore'
import { saveGame, SPACE_BACKUP_KEY, TERRAIN_BACKUP_KEY } from '@/persistence/local'
import { SAVE_VERSION } from '@/persistence/version'
import { centerCamera } from '@/rendering/camera'
import { fallbackCopy } from '@/ui/controls/clipboard'
import { element } from '@/ui/dom'
import { showToast, updateHUD } from '@/ui/hud'
import { updateInspector } from '@/ui/inspector/inspector'
import { setupStarterFactory } from '@/world/starter'

const saveModal = element('saveModal')

const exportBox = element('exportBox', 'textarea')

const importBox = element('importBox', 'textarea')

const exportMeta = element('exportMeta')
const importError = element('importError')
const importButton = element('btnImportSave', 'button')
let exportRequest = 0

async function refreshExportCode() {
  exportMeta.textContent = '生成中...'
  const request = ++exportRequest
  exportBox.value = ''
  try {
    await settled()
    const code = await encodeSaveString(game)
    if (request !== exportRequest) return
    exportBox.value = code
    exportMeta.textContent = `${code.length} 字符 · v${SAVE_VERSION}`
  } catch {
    if (request === exportRequest) exportMeta.textContent = '导出失败，请重试'
  }
}

const resetModal = element('resetModal')
export function bindUiDialogsSave() {
  async function readBackup(key: string) {
    try {
      const raw = game.storage?.getItem(key)
      if (!raw) throw Error()
      const code = raw.trimStart().startsWith('PF') ? raw : await encodeSaveString(restoreJson(raw))
      importBox.value = code
      importError.textContent = ''
      importBox.select()
      showToast('已填入备份码。点击导入并恢复才会替换工厂')
    } catch {
      importError.textContent = '无法读取备份，当前工厂未改变'
    }
  }
  const openScale = bindScaleDialog(readBackup)
  const keys = [
    ['btnRetrofitBackup', BACKUP_KEY],
    ['readLabBackup', 'pocket_factory_z_lab_backup'],
    ['readSpaceBackup', SPACE_BACKUP_KEY],
    ['readTerrainBackup', TERRAIN_BACKUP_KEY],
  ] as const
  const backups = keys.map(([id, key]) => ({ key, backup: element(id, 'button') }))
  for (const { key, backup } of backups)
    backup.addEventListener('click', async () => {
      backup.disabled = true
      await readBackup(key)
      backup.disabled = false
    })
  element('storageNotice').addEventListener('click', () => element('btnSave', 'button').click())
  element('btnSave', 'button').addEventListener('click', () => {
    importError.textContent = ''
    ensureAudio()
    importBox.value = ''
    for (const { key, backup } of backups) {
      try {
        backup.hidden = !game.storage?.getItem(key)
      } catch {
        backup.hidden = true
      }
    }
    const details = element('worldBackups', 'details')
    details.open = false
    details.hidden = !openScale() && !backups.some(({ backup, key }) => !backup.hidden && key !== BACKUP_KEY)
    saveModal.classList.add('show')
    refreshExportCode()
  })

  element('closeSave', 'button').addEventListener('click', () => {
    saveModal.classList.remove('show')
  })

  element('closeSaveFooter', 'button').addEventListener('click', () => {
    saveModal.classList.remove('show')
  })

  saveModal.addEventListener('click', (e) => {
    if (e.target === saveModal) saveModal.classList.remove('show')
  })

  element('btnRefreshSave', 'button').addEventListener('click', () => {
    ensureAudio()
    refreshExportCode()
    sfxRotate()
  })

  exportBox.addEventListener('click', () => {
    exportBox.select()
  })

  element('btnCopySave', 'button').addEventListener('click', () => {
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

  element('btnClearImport', 'button').addEventListener('click', () => {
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
      const info = await decodeAndApplySaveString(game, raw, true)
      saveModal.classList.remove('show')
      sfxOrder()
      showToast(
        info.saved
          ? `导入成功（v${info.version} · 种子 ${info.seed}）`
          : '已恢复工厂，进度未保存，请导出备份',
      )
    } catch (err) {
      sfxDemolish()
      importError.textContent = err instanceof Error ? err.message : '导入失败'
    } finally {
      importButton.disabled = false
    }
  })

  element('btnReset', 'button').addEventListener('click', () => {
    saveModal.classList.remove('show')
    resetModal.classList.add('show')
  })

  element('closeReset', 'button').addEventListener('click', () => {
    resetModal.classList.remove('show')
  })

  element('cancelReset', 'button').addEventListener('click', () => {
    resetModal.classList.remove('show')
  })

  resetModal.addEventListener('click', (e) => {
    if (e.target === resetModal) resetModal.classList.remove('show')
  })

  element('confirmReset', 'button').addEventListener('click', () => {
    setupStarterFactory(game, randomSeedString(game), undefined, true)
    centerCamera(1)
    saveGame(game, true)
    updateHUD()
    updateInspector()
    resetModal.classList.remove('show')
    showToast(`已开启新随机地图（${game.world.mapSeed} · ${game.world.currentBiome.name}）`)
  })
}
