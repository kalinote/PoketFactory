import { game } from '@/app/session'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import {
  getChamberFuelInMask,
  getChamberGasOutMask,
  getChamberHost,
  getChamberSolidOutMask,
} from '@/buildings/chambers'
import { getHeatPortLockedMask } from '@/buildings/connections'
import { isChamber } from '@/buildings/guards'
import { setChamberPortRole } from '@/buildings/ports'
import { DIRECTIONS } from '@/core/directions'
import type { Building, Chamber, ChamberTile, Direction } from '@/core/types/building'
import { DX, DY } from '@/data/balance'
import { element } from '@/ui/dom'
import { showToast } from '@/ui/hud'
import {
  buildPortFilterBadgeHTML,
  ensureSelectedPortDir,
  hidePortConfigDrawer,
  renderPortConfigDrawer,
} from '@/ui/ports/drawer'
import { getMachineForcedInMask, getNeighborPortTag, getPortDirArrow } from '@/ui/ports/layout'
import { ui } from '@/ui/state'
import { getBuildingAt } from '@/world/grid'
import { renderPortCrossDiagram, type PortNode } from './cross'
import type { PortRole } from './drawer'

function renderChamberPortBarCommon(x: number, y: number, b: ChamberTile, isExt: boolean) {
  if (!element('portsCrossGrid')) return
  const forced = getMachineForcedInMask(x, y, true)
  const heatMask = getHeatPortLockedMask(game, x, y)
  let connMask = 0
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    const neighbor = getBuildingAt(game, nx, ny)
    if (isChamber(neighbor) || neighbor?.type === 'chamber_ext') {
      connMask |= 1 << d
    }
  }
  const hostInfo = isExt ? getChamberHost(game, x, y) : { b }
  const isFurn = isExt ? !!(hostInfo && hostInfo.b && hostInfo.b.type === 'furnace') : b.type === 'furnace'
  const cm = b.closedMask || 0
  const sm = getChamberSolidOutMask(b)
  const gm = getChamberGasOutMask(b)
  const fm = isFurn ? getChamberFuelInMask(b) : 0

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
  const sig = `${isExt ? 'CE' : 'SM'}:${x},${y}:${forced}:${connMask}:${heatMask}:${cm}:${sm}:${gm}:${fm}:${selDir}:${ui.portPickerExpanded}:${pfSig}`
  if (sig === ui.storagePortLastSig) return
  ui.storagePortLastSig = sig

  const ports: PortNode[] = []
  for (const d of DIRECTIONS) {
    const isConn = (connMask & (1 << d)) !== 0
    const isHeat = !isConn && (heatMask & (1 << d)) !== 0
    if (isHeat) {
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
    const isClosed = !isConn && (cm & (1 << d)) !== 0
    const isFuel = isFurn && !isConn && !isClosed && (fm & (1 << d)) !== 0
    const isForced = !isConn && !isClosed && !isFuel && (forced & (1 << d)) !== 0
    const isSolid = !isConn && !isClosed && !isFuel && !isForced && (sm & (1 << d)) !== 0
    const isGas = !isConn && !isClosed && !isFuel && !isForced && (gm & (1 << d)) !== 0
    const mode = isConn ? 'bi' : isClosed ? 'closed' : isSolid || isGas ? 'out' : 'in'
    const role = isConn
      ? '连通'
      : isClosed
        ? '关'
        : isFuel
          ? '🔥燃入'
          : isForced
            ? '入🔒'
            : isSolid
              ? '固出'
              : isGas
                ? '流出'
                : '入'
    const cls = isConn ? 'is-conn' : isClosed ? 'is-closed' : isForced ? 'is-locked' : isSolid ? 'is-out' : ''
    let style = ''
    let roleStyle = ''
    if (isGas) {
      style = 'background:rgba(167,139,250,0.16);border-color:#a78bfa;'
      roleStyle = 'background:rgba(167,139,250,0.28);color:#e9d5ff;'
    } else if (isFuel) {
      style = 'background:rgba(249,115,22,0.18);border-color:#fb923c;'
      roleStyle = 'background:rgba(249,115,22,0.3);color:#ffedd5;'
    }
    ports.push({
      arrow: getPortDirArrow(d, mode),
      role,
      cls,
      style,
      roleStyle,
      selected: !isConn && d === selDir,
      filterBadge: isSolid || isGas ? buildPortFilterBadgeHTML(b, d) : '',
      nb: getNeighborPortTag(x, y, d),
      title: isConn ? '内部连通壁' : '点击选中该方向，在下方配置角色与多选过滤',
      onClick: () => {
        ensureAudio()
        if (isConn) {
          showToast('内部连通壁，共享腔室物质与热量')
          return
        }
        ui.selectedPortDir = d
        ui.portPickerExpanded = false
        ui.storagePortLastSig = ''
        sfxRotate()
        renderChamberPortBarCommon(x, y, b, isExt)
      },
    })
  }
  renderPortCrossDiagram(x, y, b, ports, '点击方向选中接口，在下方自由多开固出/流出并配置多选白名单')

  if (((connMask | heatMask) & (1 << selDir)) !== 0) {
    hidePortConfigDrawer()
  } else {
    const isClosed = (cm & (1 << selDir)) !== 0
    const isFuel = isFurn && !isClosed && (fm & (1 << selDir)) !== 0
    const isForced = !isClosed && !isFuel && (forced & (1 << selDir)) !== 0
    const isSolid = !isClosed && !isFuel && !isForced && (sm & (1 << selDir)) !== 0
    const isGas = !isClosed && !isFuel && !isForced && (gm & (1 << selDir)) !== 0
    const isAutoIn = !isClosed && !isFuel && !isSolid && !isGas
    const roles: PortRole[] = [
      {
        label: isForced ? '入🔒' : '自动进',
        active: isAutoIn,
        onSelect: () => setChamberPortRole(b, selDir, 'in'),
      },
      {
        label: '固出',
        active: isSolid,
        activeCls: 'role-solid',
        disabled: isForced,
        title: isForced ? '外部传送带/机器正朝此面输入，无法设为输出' : '固体输出口（可同块多开）',
        onSelect: () => setChamberPortRole(b, selDir, 'solid'),
      },
      {
        label: '流/气出',
        active: isGas,
        activeCls: 'role-gas',
        disabled: isForced,
        title: isForced ? '外部正朝此面输入' : '液体/气体输出口（可同块多开）',
        onSelect: () => setChamberPortRole(b, selDir, 'gas'),
      },
    ]
    if (isFurn) {
      roles.push({
        label: '🔥燃入',
        active: isFuel,
        activeCls: 'role-fuel',
        title: '独立燃料注入口（仅烧燃料，不参与腔内反应）',
        onSelect: () => setChamberPortRole(b, selDir, 'fuel'),
      })
    }
    roles.push({
      label: '关闭',
      active: isClosed,
      activeCls: 'role-closed',
      onSelect: () => setChamberPortRole(b, selDir, 'closed'),
    })
    renderPortConfigDrawer(x, y, b, selDir, {
      redraw: () => renderChamberPortBarCommon(x, y, b, isExt),
      roles,
      filterScope: isSolid ? 'solid' : isGas ? 'fluid' : null,
    })
  }
}

export function renderSmelterPortBar(x: number, y: number, b: Chamber) {
  renderChamberPortBarCommon(x, y, b, false)
}

export function renderChamberExtPortBar(x: number, y: number, b: Building<'chamber_ext'>) {
  renderChamberPortBarCommon(x, y, b, true)
}
