import { game } from '@/app/session'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { getHeatPortLockedMask } from '@/buildings/connections'
import { setPortFilterList } from '@/buildings/ports'
import { getEffectiveStorageOutMask, getStorageForcedInputMask } from '@/buildings/storage'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import { element } from '@/ui/dom'
import { showToast } from '@/ui/hud'
import { buildPortFilterBadgeHTML, ensureSelectedPortDir, renderPortConfigDrawer } from '@/ui/ports/drawer'
import { getNeighborPortTag, getPortDirArrow } from '@/ui/ports/layout'
import { ui } from '@/ui/state'
import { renderPortCrossDiagram, type PortNode } from './cross'

export function renderStoragePortBar(x: number, y: number, b: Building<'storage'>) {
  if (!element('portsCrossGrid')) return
  const forced = getStorageForcedInputMask(game, x, y)
  const heatMask = getHeatPortLockedMask(game, x, y)
  const cm = b.closedMask || 0
  const effOut = getEffectiveStorageOutMask(game, x, y, b)
  let defaultDir = b.dir
  if ((heatMask & (1 << defaultDir)) !== 0) {
    for (const d of DIRECTIONS) {
      if ((heatMask & (1 << d)) === 0) {
        defaultDir = d
        break
      }
    }
  }
  let selDir = ensureSelectedPortDir(x, y, defaultDir)
  if ((heatMask & (1 << selDir)) !== 0) {
    selDir = defaultDir
    ui.selectedPortDir = selDir
  }
  const pfSig = JSON.stringify(b.portFilters || {})
  const sig = `ST:${x},${y}:${forced}:${heatMask}:${cm}:${effOut}:${selDir}:${ui.portPickerExpanded}:${pfSig}`
  if (sig === ui.storagePortLastSig) return
  ui.storagePortLastSig = sig

  const ports: PortNode[] = []
  for (const d of DIRECTIONS) {
    if ((heatMask & (1 << d)) !== 0) {
      ports.push({
        arrow: getPortDirArrow(d, 'bi'),
        role: '🔥导热',
        cls: 'is-conn',
        style: 'background:rgba(249,115,22,0.20);border-color:#fb923c;',
        roleStyle: 'background:rgba(249,115,22,0.34);color:#ffedd5;',
        selected: false,
        filterBadge: '',
        nb: getNeighborPortTag(x, y, d),
        title: '已连接导热管/换热器，固定为导热接口',
        onClick: () => {
          ensureAudio()
          showToast('已连接导热管/换热器，此接口固定为导热')
        },
      })
      continue
    }
    const isClosed = (cm & (1 << d)) !== 0
    const isForcedIn = !isClosed && (forced & (1 << d)) !== 0
    const isOut = !isClosed && (effOut & (1 << d)) !== 0
    const mode = isClosed ? 'closed' : isOut ? 'out' : 'in'
    const role = isClosed ? '关' : isForcedIn ? '入🔒' : isOut ? '出' : '入'
    const cls = isClosed ? 'is-closed' : isForcedIn ? 'is-locked' : isOut ? 'is-out' : ''
    ports.push({
      arrow: getPortDirArrow(d, mode),
      role,
      cls,
      style: '',
      roleStyle: '',
      selected: d === selDir,
      filterBadge: isOut ? buildPortFilterBadgeHTML(b, d) : '',
      nb: getNeighborPortTag(x, y, d),
      title: '点击选中该方向，在下方配置输入/输出及多选白名单',
      onClick: () => {
        ensureAudio()
        ui.selectedPortDir = d
        ui.portPickerExpanded = false
        ui.storagePortLastSig = ''
        sfxRotate()
        renderStoragePortBar(x, y, b)
      },
    })
  }
  renderPortCrossDiagram(x, y, b, ports, '点击方向选中接口，在下方切换输入/输出/关，并为输出口配置多选白名单')

  const isClosed = (cm & (1 << selDir)) !== 0
  const isForcedIn = !isClosed && (forced & (1 << selDir)) !== 0
  const isOut = !isClosed && (effOut & (1 << selDir)) !== 0
  const isIn = !isClosed && !isOut
  const bit = 1 << selDir
  const curMask = typeof b.outMask === 'number' ? b.outMask : 1 << (b.dir & 3)
  renderPortConfigDrawer(x, y, b, selDir, {
    redraw: () => renderStoragePortBar(x, y, b),
    roles: [
      {
        label: isForcedIn ? '输入🔒' : '输入',
        active: isIn,
        onSelect: () => {
          b.closedMask = (b.closedMask || 0) & ~bit
          b.outMask = curMask & ~bit
          setPortFilterList(b, selDir, [])
        },
      },
      {
        label: '输出',
        active: isOut,
        activeCls: 'role-solid',
        disabled: isForcedIn,
        title: isForcedIn ? '外部传入方向已锁定，无法设为输出' : '固体输出口',
        onSelect: () => {
          b.closedMask = (b.closedMask || 0) & ~bit
          b.outMask = curMask | bit
        },
      },
      {
        label: '关闭',
        active: isClosed,
        activeCls: 'role-closed',
        onSelect: () => {
          b.outMask = curMask & ~bit
          b.closedMask = (b.closedMask || 0) | bit
          setPortFilterList(b, selDir, [])
        },
      },
    ],
    filterScope: isOut ? 'solid' : null,
  })
}
