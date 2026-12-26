import { backupKeys, SPACE_BACKUP_KEY, TERRAIN_BACKUP_KEY } from '@/persistence/backups'
import { game } from '@/app/session'
import { METRIC, CELL_L, LEVEL_M, TILE_M } from '@/data/scale'
import { activateMetricCopy, metricBackups, previewMetricCopy } from '@/persistence/metric'
import { element } from '../dom'
import { showToast } from '../hud'

export function bindScaleDialog(readBackup: (key: string) => Promise<void>) {
  const check = element('checkScale', 'button')
  const enter = element('applyScale', 'button')
  const result = element('scaleResult')
  const history = element('metricBackups', 'select')
  let preview: ReturnType<typeof previewMetricCopy> | undefined

  function fail(err: unknown) {
    enter.hidden = true
    preview = undefined
    result.hidden = false
    result.textContent =
      err instanceof Error && !(err instanceof DOMException) ? err.message : '存储空间不足，已保留原厂'
  }
  check.onclick = () => {
    if (!game.runtime.paused) element('btnPause', 'button').click()
    try {
      preview = previewMetricCopy(game)
      const { maxDelta, changedPorts, wetBelts } = preview
      const notes = ['保留库存和温度，液位会随格容变化。']
      if (maxDelta >= 0.001) notes.push('气压最大变化 ' + maxDelta.toFixed(3) + ' bar。')
      if (changedPorts) notes.push(changedPorts + ' 处接口需复查。')
      if (wetBelts) notes.push(wetBelts + ' 格传送带将浸液。')
      result.textContent = notes.join('') + ' 可在“恢复备份”中找回原厂。'
      result.hidden = false
      enter.hidden = false
    } catch (err) {
      fail(err)
    }
  }
  enter.onclick = () => {
    if (!preview) return
    try {
      activateMetricCopy(game, preview)
      preview = undefined
      element('saveModal').classList.remove('show')
      showToast('已进入米制副本 · 游戏已暂停')
    } catch (err) {
      fail(err)
    }
  }
  history.onchange = async () => {
    const key = history.value
    if (!key) return
    history.disabled = true
    await readBackup(key)
    history.selectedIndex = 0
    history.disabled = false
  }

  return () => {
    const metric = game.world.space.scale === METRIC
    preview = undefined
    element('scaleName').textContent = metric ? '米制世界' : '原尺度世界'
    element('scaleInfo').textContent = metric
      ? TILE_M + ' × ' + TILE_M + ' × ' + LEVEL_M + ' m · ' + CELL_L.toLocaleString('zh-CN') + ' L/格'
      : '保留旧格容 · 可尝试创建米制副本'
    check.hidden = metric || game.runtime.saveStatus === 'protected'
    enter.hidden = result.hidden = true
    history.replaceChildren(new Option('选择历史备份…', ''))
    try {
      const keys = game.storage ? metricBackups(game.storage) : []
      for (let i = keys.length - 1; i >= 0; i--) {
        history.add(
          new Option('米制转换前 · 备份 ' + (i + 1) + (i === keys.length - 1 ? '（最近）' : ''), keys[i]),
        )
      }
      if (game.storage) {
        for (const [first, label] of [
          [TERRAIN_BACKUP_KEY, '水域升级前'],
          [SPACE_BACKUP_KEY, '空间升级前'],
        ] as const) {
          const extra = backupKeys(game.storage, first)
          // The first slot still has a dedicated restore button.
          for (let i = extra.length - 1; i >= 1; i--)
            history.add(new Option(label + ' · 备份 ' + (i + 1), extra[i]))
        }
      }
    } catch {
      /* local storage unavailable */
    }
    history.hidden = history.options.length <= 1
    return !history.hidden
  }
}
