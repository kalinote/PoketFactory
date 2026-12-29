import type { Container } from '@/core/types/building'
import type { Site } from '@/core/types/space'
import { isContainer } from '@/buildings/guards'
import { game } from '@/app/session'
import { P_ATM_BAR } from '@/data/balance'
import { buildingAt, siteOf } from '@/world/space/geometry'
import { actionButton, beginSelection, endSelection, locate } from './selection'

export function traceLine(b: Container, origin: Site, refresh: () => void) {
  const h = b.head
  if (!h) return
  const { state, dock } = beginSelection(refresh)
  const stop = siteOf(h.limit ?? h.highest)
  dock.classList.add('picking')
  const note = document.createElement('small')
  const read = () => {
    const head = b.head
    note.textContent =
      head?.reason ??
      (head
        ? (head.pumped ? '泵送' : head.flowLS ? '自流' : '静压') +
          ' ' +
          Number(head.flowLS.toFixed(2)) +
          ' L/s　净压差 ' +
          (head.availableBar ?? 0).toFixed(4) +
          ' bar · 管损 ' +
          (head.lossBar ?? 0).toFixed(4) +
          ' bar'
        : '管路已断开')
    if (head && !head.reason) {
      const crest = buildingAt(game.world, head.highest)
      if (isContainer(crest))
        note.textContent += ' · 高点绝压 ' + (P_ATM_BAR + crest.pressure).toFixed(4) + ' bar'
    }
    const id = head?.limit ?? head?.highest
    const point = id === undefined ? stop : siteOf(id)
    state.marks = [
      { ...origin, label: '选中管段' },
      { ...point, label: head?.limit !== undefined ? '受限段' : '最高点', bad: head?.limit !== undefined },
    ]
  }
  state.update = read
  dock.append(
    note,
    actionButton('返回管段', () => endSelection()),
  )
  read()
  locate(stop)
}
