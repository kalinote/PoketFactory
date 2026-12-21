import { game } from '@/app/session'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { getHeatPortLockedMask } from '@/buildings/connections'
import { isTankBuilding } from '@/buildings/guards'
import { getPortFilterList, setPortFilterList } from '@/buildings/ports'
import { DIRECTIONS } from '@/core/directions'
import type { Direction, TankTile } from '@/core/types/building'
import { DX, DY } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { element } from '@/ui/dom'
import { showToast } from '@/ui/hud'
import {
  buildPortFilterBadgeHTML,
  ensureSelectedPortDir,
  hidePortConfigDrawer,
  renderPortConfigDrawer,
} from '@/ui/ports/drawer'
import { getNeighborPortTag, getPortDirArrow } from '@/ui/ports/layout'
import { ui } from '@/ui/state'
import { getBuildingAt, inBounds } from '@/world/grid'
import { renderPortCrossDiagram, type PortNode } from './cross'

export function renderTankPortBar(x: number, y: number, b: TankTile) {
  if (!element('portsCrossGrid')) return
  const tm = b.topPortMask || 0
  const cm = b.closedMask || 0
  const heatMask = getHeatPortLockedMask(game, x, y)
  let connMask = 0
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    const nb = inBounds(nx, ny) ? getBuildingAt(game, nx, ny) : null
    if (
      nb &&
      (isTankBuilding(nb) || nb.type === 'tank_ext') &&
      (b.type === 'tank_ext' || nb.type === 'tank_ext')
    ) {
      connMask |= 1 << d
    }
  }
  let defaultDir: Direction = 0
  for (const d of DIRECTIONS) {
    if (((connMask | heatMask) & (1 << d)) === 0) {
      defaultDir = d
      break
    }
  }
  let selDir = ensureSelectedPortDir(x, y, defaultDir)
  if (((connMask | heatMask) & (1 << selDir)) !== 0) {
    selDir = defaultDir
    ui.selectedPortDir = selDir
  }

  const pfSig = JSON.stringify(b.portFilters || {})
  const sig = `TK:${x},${y}:${tm}:${cm}:${connMask}:${heatMask}:${selDir}:${ui.portPickerExpanded}:${pfSig}`
  if (sig === ui.storagePortLastSig) return
  ui.storagePortLastSig = sig

  const ports: PortNode[] = []
  for (const d of DIRECTIONS) {
    const isInternal = (connMask & (1 << d)) !== 0
    if (isInternal) {
      ports.push({
        arrow: getPortDirArrow(d, 'bi'),
        role: '连通',
        cls: 'is-conn',
        style: '',
        roleStyle: '',
        nb: getNeighborPortTag(x, y, d),
        title: '内部与相邻储罐模块直接贯通',
        onClick: () => {
          showToast('内部连通壁，与主储罐共享容积与压力')
        },
      })
      continue
    }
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
        title: '已连接导热管/换热器，此接口固定为导热（仅双向传热）',
        onClick: () => {
          ensureAudio()
          showToast('已连接导热管/换热器，此接口固定为导热（仅传热，不区分输入输出）')
        },
      })
      continue
    }
    const isClosed = (cm & (1 << d)) !== 0
    const isTop = !isClosed && (tm & (1 << d)) !== 0
    const mode = isClosed ? 'closed' : 'bi'
    const role = isClosed ? '关' : isTop ? '顶口' : '底口'
    const cls = isClosed ? 'is-closed' : isTop ? 'is-out' : ''
    const style = isTop ? 'background:rgba(56,189,248,0.16);border-color:#38bdf8;' : ''
    const roleStyle = isTop ? 'background:rgba(56,189,248,0.28);color:#e0f2fe;' : ''
    ports.push({
      arrow: getPortDirArrow(d, mode),
      role,
      cls,
      style,
      roleStyle,
      selected: d === selDir,
      filterBadge: !isClosed ? buildPortFilterBadgeHTML(b, d) : '',
      nb: getNeighborPortTag(x, y, d),
      title: '点击选中该方向，在下方配置顶/底口及输出白名单',
      onClick: () => {
        ensureAudio()
        ui.selectedPortDir = d
        ui.portPickerExpanded = false
        ui.storagePortLastSig = ''
        sfxRotate()
        renderTankPortBar(x, y, b)
      },
    })
  }
  renderPortCrossDiagram(x, y, b, ports, '点击方向选中接口，在下方切换底口/顶口/关，并配置多选输出白名单')

  if (((connMask | heatMask) & (1 << selDir)) !== 0) {
    hidePortConfigDrawer()
  } else {
    const isClosed = (cm & (1 << selDir)) !== 0
    const isTop = !isClosed && (tm & (1 << selDir)) !== 0
    const isBot = !isClosed && !isTop
    const bit = 1 << selDir
    renderPortConfigDrawer(x, y, b, selDir, {
      redraw: () => renderTankPortBar(x, y, b),
      roles: [
        {
          label: '底口 (下层)',
          active: isBot,
          onSelect: () => {
            b.closedMask = (b.closedMask || 0) & ~bit
            b.topPortMask = (b.topPortMask || 0) & ~bit
          },
        },
        {
          label: '顶口 (上层)',
          active: isTop,
          onSelect: () => {
            b.closedMask = (b.closedMask || 0) & ~bit
            b.topPortMask = (b.topPortMask || 0) | bit
            setPortFilterList(
              b,
              selDir,
              getPortFilterList(b, selDir).filter((k) => !!FLUIDS[k]),
            )
          },
        },
        {
          label: '关闭',
          active: isClosed,
          activeCls: 'role-closed',
          onSelect: () => {
            b.topPortMask = (b.topPortMask || 0) & ~bit
            b.closedMask = (b.closedMask || 0) | bit
            setPortFilterList(b, selDir, [])
          },
        },
      ],
      filterScope: isClosed ? null : isTop ? 'fluid' : 'tank_bottom',
    })
  }
}
