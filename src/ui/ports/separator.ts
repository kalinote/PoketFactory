import { game } from '@/app/session'
import { ensureAudio } from '@/audio/effects'
import { getHeatPortLockedMask } from '@/buildings/connections'
import { isPortClosed } from '@/buildings/masks'
import { getGasSepOutMask, getPortFilterList, setPortFilterList } from '@/buildings/ports'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import { FLUIDS } from '@/data/fluids'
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
import { renderPortCrossDiagram, type PortNode } from './cross'

export function renderGasSepPortBar(x: number, y: number, b: Building<'gas_sep'>) {
  if (!element('portsCrossGrid')) return
  const forced = getMachineForcedInMask(x, y, true)
  const outMask = getGasSepOutMask(b)
  const cm = b.closedMask || 0
  const heatMask = getHeatPortLockedMask(game, x, y)
  const selDir = ensureSelectedPortDir(x, y, 0)
  const pfSig = JSON.stringify(b.portFilters || {})
  const sig = `GS:${x},${y}:${forced}:${heatMask}:${cm}:${outMask}:${pfSig}:${selDir}:${ui.portPickerExpanded ? 1 : 0}`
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
        nb: getNeighborPortTag(x, y, d),
        selected: selDir === d,
        title: '已连接导热管/换热器，固定为导热接口',
        onClick: () => {
          ensureAudio()
          showToast('已连接导热管/换热器，此接口固定为导热')
        },
      })
      continue
    }
    const isClosed = (cm & (1 << d)) !== 0
    const isForced = !isClosed && (forced & (1 << d)) !== 0
    const isOut = !isClosed && !isForced && (outMask & (1 << d)) !== 0
    const flt = isOut ? getPortFilterList(b, d).filter((k) => FLUIDS[k]?.kind === 'gas') : []
    const mode = isClosed ? 'closed' : isOut ? 'out' : 'in'
    const role = isClosed
      ? '关'
      : isForced
        ? '进气🔒'
        : isOut
          ? flt.length > 0
            ? '滤气出'
            : '余气出'
          : '进气'
    const cls = isClosed ? 'is-closed' : isForced ? 'is-locked' : isOut ? 'is-out' : ''
    const style = isOut && flt.length > 0 ? 'background:rgba(167,139,250,0.18);border-color:#a78bfa;' : ''
    const roleStyle = isOut && flt.length > 0 ? 'background:rgba(167,139,250,0.3);color:#e9d5ff;' : ''
    ports.push({
      arrow: getPortDirArrow(d, mode),
      role,
      cls,
      style,
      roleStyle,
      filterBadge: isOut ? buildPortFilterBadgeHTML(b, d) : '',
      nb: getNeighborPortTag(x, y, d),
      selected: selDir === d,
      title: '点击选择此方向，并在下方配置进气 / 出气及气体白名单过滤',
      onClick: () => {
        ensureAudio()
        ui.selectedPortDir = d
        ui.portPickerExpanded = false
        ui.storagePortLastSig = ''
        renderGasSepPortBar(x, y, b)
      },
    })
  }
  renderPortCrossDiagram(x, y, b, ports, '仅允许气体出入：点击任意方向设为进气、出气（可设气体白名单）或关闭')

  if ((heatMask & (1 << selDir)) !== 0) {
    hidePortConfigDrawer()
  } else {
    const isClosed = (cm & (1 << selDir)) !== 0
    const isForced = !isClosed && (forced & (1 << selDir)) !== 0
    const isOut = !isClosed && !isForced && (outMask & (1 << selDir)) !== 0
    const isIn = !isClosed && !isOut
    const syncLegacyDirs = () => {
      const m = getGasSepOutMask(b)
      let pD = -1,
        wD = -1
      for (const dd of DIRECTIONS) {
        if ((m & (1 << dd)) === 0 || isPortClosed(b, dd)) continue
        const fl = getPortFilterList(b, dd).filter((k) => FLUIDS[k]?.kind === 'gas')
        if (fl.length > 0 && pD < 0) {
          pD = dd
          b.targetGas = requiredAt(fl, 0)
        } else if (fl.length === 0 && wD < 0) {
          wD = dd
        }
      }
      b.pureOutDir = pD
      b.wasteOutDir = wD
    }
    renderPortConfigDrawer(x, y, b, selDir, {
      redraw: () => renderGasSepPortBar(x, y, b),
      roles: [
        {
          label: isForced ? '进气🔒' : '进气',
          active: isIn,
          onSelect: () => {
            b.closedMask = (b.closedMask || 0) & ~(1 << selDir)
            b.outMask = getGasSepOutMask(b) & ~(1 << selDir)
            setPortFilterList(b, selDir, [])
            syncLegacyDirs()
          },
        },
        {
          label: '出气',
          active: isOut,
          activeCls: 'is-out',
          disabled: isForced,
          title: isForced
            ? '上游管路正朝此方向供气，已锁定为进气'
            : '设为此方向出气，并可在下方选择允许通过的气体',
          onSelect: () => {
            b.closedMask = (b.closedMask || 0) & ~(1 << selDir)
            b.outMask = getGasSepOutMask(b) | (1 << selDir)
            syncLegacyDirs()
          },
        },
        {
          label: '关',
          active: isClosed,
          activeCls: 'is-closed',
          onSelect: () => {
            b.closedMask = (b.closedMask || 0) | (1 << selDir)
            b.outMask = getGasSepOutMask(b) & ~(1 << selDir)
            setPortFilterList(b, selDir, [])
            syncLegacyDirs()
          },
        },
      ],
      filterScope: isOut ? 'gas' : null,
    })
  }
}
