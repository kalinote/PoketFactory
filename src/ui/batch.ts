import { ensureSelectedVisibleAboveInspector, releaseInspectorOffset } from '@/rendering/camera'
import { game } from '@/app/session'
import { faceNames, formatLevel, plates } from '@/data/structure'
import { element } from '@/ui/dom'
import { showToast } from '@/ui/hud'
import { ui } from '@/ui/state'
import { holdTime, releaseTime, workshop } from './space/state'
import { heightOf } from '@/world/space/geometry'
import {
  demolishTargets,
  targetsInBox,
  filterTargets,
  previewDemolition,
  groups,
  panelGroup,
} from '@/world/selection'

const labels = { building: '建筑', post: '支架', wall: '墙体', floor: '底板', roof: '顶盖' }

export function clearBoxSelection() {
  if (ui.boxSelection) {
    releaseTime()
    releaseInspectorOffset()
  }
  ui.boxSelecting = false
  ui.boxSelection = null
  ui.longPressTile = null
  if (ui.longPressTimer) {
    clearTimeout(ui.longPressTimer)
    ui.longPressTimer = null
  }
  element('batchDemolishBar').classList.remove('show')
}

export function updateBatchDemolishBar() {
  const bar = element('batchDemolishBar')
  const box = ui.boxSelection
  if (!box || ui.boxSelecting) {
    bar.classList.remove('show')
    return
  }
  const { single } = box
  const all = targetsInBox(game, box, single, workshop)
  if (!all.buildings.length && !all.panels.length && !all.posts.length) {
    clearBoxSelection()
    showToast('选区内没有可拆除的建筑、支架或板件')
    return
  }
  holdTime()
  const counts = { building: all.buildings.length, post: all.posts.length, wall: 0, floor: 0, roof: 0 }
  for (const panel of all.panels) counts[panelGroup(panel)]++
  const choices = groups.filter((k) => counts[k])
  const filters = element('batchGroups')
  if (!box.excluded) {
    box.excluded = new Set()
    filters.hidden = choices.length < 2
    filters.innerHTML = filters.hidden
      ? ''
      : choices
          .map(
            (k) =>
              '<label><input type="checkbox" value="' +
              k +
              '" checked>' +
              labels[k] +
              ' ' +
              counts[k] +
              '</label>',
          )
          .join('')
  }
  for (const k of choices) {
    const input = filters.querySelector<HTMLInputElement>('input[value="' + k + '"]')
    if (input && !input.checked) box.excluded.add(k)
    else box.excluded.delete(k)
  }
  const selected = filterTargets(all, box.excluded)
  box.selected = selected
  const plan = previewDemolition(game, selected)
  box.signature = plan.signature
  const title = single
    ? plates[single.material].name + labels[panelGroup(single)] + ' · ' + faceNames[single.dir] + '面'
    : choices.length === 1
      ? labels[choices[0]!] + ' × ' + plan.count
      : '框选拆除'
  const levels = new Set([
    ...selected.buildings.map((b) => b.z),
    ...selected.posts.map((p) => heightOf(p.cell)),
    ...selected.panels.map((p) => heightOf(p.cell)),
  ])
  const scope = levels.size > 1 ? '地貌' : formatLevel(levels.values().next().value ?? game.world.level)
  element('batchTitle').textContent = scope + ' · ' + title
  element('batchInfo').textContent = game.runtime.creativeMode
    ? '创造模式'
    : plan.error
      ? ''
      : '退还 +$' + plan.totalRefund
  const status = element('batchRisk')
  status.textContent = plan.error || plan.warning
  status.hidden = !status.textContent
  const confirm = element('btnConfirmBatchDemolish', 'button')
  confirm.disabled = !!plan.error
  confirm.textContent = single ? '确认拆除' : `批量拆除 (${plan.count})`
  bar.classList.add('show')
  ensureSelectedVisibleAboveInspector()
}

export function executeBatchDemolish() {
  const box = ui.boxSelection
  if (!box?.signature || !box.excluded || ui.boxSelecting) return false
  const selected = filterTargets(targetsInBox(game, box, box.single, workshop), box.excluded)
  const result = demolishTargets(game, selected, box.signature)
  if (!result) {
    updateBatchDemolishBar()
    return false
  }
  clearBoxSelection()
  ui.selectedCell = null
  showToast(
    '已拆除 ' + result.count + ' 项' + (game.runtime.creativeMode ? '' : ' · 退还 +$' + result.totalRefund),
  )
  return true
}
