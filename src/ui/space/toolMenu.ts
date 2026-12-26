import { glyph } from '../icons'
import { toolArt } from './toolArt'
import type { Action } from './state'

type Tool = Exclude<Action, 'pour'>
const labels: Record<Tool, string> = {
  dig: '向下挖掘',
  grade: '挖到指定层',
  fill: '回填',
  tunnel: '开隧道',
  dredge: '疏浚',
  floor: '底板',
  wall: '砌墙',
  rim: '围墙',
  roof: '顶盖',
  post: '支架',
  panel: '改装接口',
  remove: '拆除此面',
}
function tool(key: Tool) {
  const hint = key === 'tunnel' ? '只挖本层，保留头顶岩层' : key === 'dredge' ? '挖深池底，保留液体' : ''
  return `<button data-act="${key}">${toolArt(key)}<span>${labels[key]}${hint ? '<small>' + hint + '</small>' : ''}</span></button>`
}
function utility(key: string, icon: string, label: string) {
  return `<button data-act="${key}">${glyph(icon, 18)}${label}</button>`
}
interface Options {
  wet: boolean
  underground: boolean
  raised: boolean
  panel: boolean
  creative: boolean
  cover: boolean
  reveal: boolean
}
export function toolMenu(opts: Options) {
  const terrain: Tool[] = opts.wet ? ['dredge'] : opts.underground ? ['tunnel'] : ['dig', 'grade', 'fill']
  const kits: { id: string; icon: string; label: string; tools: Tool[] }[] = [
    { id: 'earth', icon: 'dig', label: '改造地形', tools: terrain },
    { id: 'build', icon: 'shape', label: '搭建结构', tools: ['floor', 'wall', 'rim', 'roof', 'post'] },
  ]
  if (opts.panel) kits.unshift({ id: 'part', icon: 'panel', label: '部件', tools: ['panel', 'remove'] })
  const active = opts.panel ? 'part' : opts.raised ? 'build' : 'earth'
  return `<div class="z-kits" role="group" aria-label="工具分类">
    ${kits.map((k) => `<button data-kit="${k.id}" aria-controls="kit-${k.id}" aria-pressed="${active === k.id}">${glyph(k.icon, 19)}${k.label}</button>`).join('')}
  </div>
  ${kits.map((k) => `<div class="z-tools" id="kit-${k.id}" role="group" aria-label="${k.label}" ${active === k.id ? '' : 'hidden'}>${k.tools.map(tool).join('')}</div>`).join('')}
  <div class="z-utility">
    ${utility('section', 'section', '剖面')}
    ${utility('probe', 'observe', '检查')}
    ${opts.cover ? utility('reveal', 'ghost', opts.reveal ? '还原' : '揭顶') : ''}
    ${opts.creative ? utility('pour', 'pour', '投料') : ''}
  </div>`
}

export function selectKit(body: HTMLElement, id: string) {
  for (const button of body.querySelectorAll<HTMLButtonElement>('[data-kit]')) {
    const selected = button.dataset.kit === id
    button.setAttribute('aria-pressed', String(selected))
    body.querySelector<HTMLElement>('#kit-' + button.dataset.kit)!.hidden = !selected
  }
}

// All input methods activate the same category button. A swipe that
// reaches the end of the shelf must not select the tile under the finger.
export function changeKit(body: HTMLElement, step: number, keyboard = false) {
  const buttons = Array.from(body.querySelectorAll<HTMLButtonElement>('[data-kit]'))
  const index = buttons.findIndex((button) => button.getAttribute('aria-pressed') === 'true')
  const button = buttons[index + step]
  if (!button) return
  button.click()
  if (keyboard) button.focus({ preventScroll: true })
}
export function bindKitSwipe(body: HTMLElement) {
  let start: Touch | undefined
  body.addEventListener(
    'touchstart',
    (e) => {
      start = body.dataset.sheet === 'menu' && e.touches.length === 1 ? e.touches[0] : undefined
    },
    { passive: true },
  )
  // Claim horizontal movement before the browser starts a fling. Otherwise
  // the first tap on the next tool can be consumed to stop scrolling.
  body.addEventListener(
    'touchmove',
    (e) => {
      const point = e.touches[0]
      if (!start || !point || !e.cancelable) return
      const dx = Math.abs(point.clientX - start.clientX)
      if (dx >= Math.max(10, Math.abs(point.clientY - start.clientY) * 1.5)) e.preventDefault()
    },
    { passive: false },
  )
  body.addEventListener('touchcancel', () => {
    start = undefined
  })
  body.addEventListener(
    'touchend',
    (e) => {
      const end = e.changedTouches[0],
        from = start
      start = undefined
      if (!from || !end || body.dataset.sheet !== 'menu' || body.hidden) return
      const dx = end.clientX - from.clientX
      if (Math.abs(dx) < Math.max(44, Math.abs(end.clientY - from.clientY) * 1.5)) return
      if (e.cancelable) e.preventDefault()
      changeKit(body, dx < 0 ? 1 : -1)
    },
    { passive: false },
  )
}
