import { readFileSync } from 'node:fs'
import { vi } from 'vitest'

/** 只实现回归断言依赖的 DOM 行为。真实的布局、点击与音频由 Playwright 验证。 */
class StubElement {
  tagName: string
  id: string
  className = ''
  style = { cssText: '', display: '' }
  textContent = ''
  title = ''
  disabled = false
  hidden = false
  private attributes = new Map<string, string>()
  setAttribute(key: string, value: string) {
    this.attributes.set(key, value)
  }
  dataset = {}
  children: StubElement[] = []
  drawnTexts: string[] = []
  private html = ''
  private classes = new Set<string>()
  private listeners = new Map<string, (() => void)[]>()

  constructor(tag = 'div', id = '') {
    this.tagName = tag.toUpperCase()
    this.id = id
    this.hidden = id === 'taskDrawer'
  }

  get innerHTML() {
    return this.html
  }
  set innerHTML(value: string) {
    this.children.length = 0
    this.html = value
  }
  classList = {
    add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
    remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
    toggle: (c: string, force = !this.classes.has(c)) => {
      if (force) this.classes.add(c)
      else this.classes.delete(c)
      return force
    },
    contains: (c: string) => this.classes.has(c),
  }

  append(...nodes: StubElement[]) {
    this.children.push(...nodes)
  }
  prepend(...nodes: StubElement[]) {
    this.children.unshift(...nodes)
  }
  appendChild(ch: StubElement) {
    this.children.push(ch)
    return ch
  }
  addEventListener(event: string, fn: () => void) {
    const handlers = this.listeners.get(event) ?? []
    handlers.push(fn)
    this.listeners.set(event, handlers)
  }
  click() {
    for (const fn of this.listeners.get('click') ?? []) fn()
  }
  getBoundingClientRect() {
    return { width: 800, height: 600, top: 0, left: 0 }
  }
  getContext() {
    return new Proxy(
      {},
      {
        get: (_, prop) => {
          if (prop === 'createLinearGradient' || prop === 'createRadialGradient')
            return () => ({ addColorStop() {} })
          if (prop === 'measureText') return () => ({ width: 20 })
          if (prop === 'fillText') return (text: string) => this.drawnTexts.push(text)
          return () => {}
        },
      },
    )
  }
  querySelector() {
    return null
  }
  querySelectorAll() {
    return []
  }
  focus() {}
  select() {}
  remove() {}

  reset() {
    this.innerHTML = ''
    this.textContent = ''
    this.classes.clear()
    this.attributes.clear()
    this.drawnTexts.length = 0
    this.listeners.clear()
  }
}

const nodes = new Map<string, StubElement>()
const html = readFileSync('index.html', 'utf8')
const tags = new Map(Array.from(html.matchAll(/<(\w+)[^>]*?\sid="([^"]+)"/g), ([, tag, id]) => [id, tag]))

export function getNode(id: string) {
  let node = nodes.get(id)
  if (!node) {
    node = new StubElement(tags.get(id), id)
    nodes.set(id, node)
  }
  return node
}

export const store: Record<string, string> = {}
export function resetDOM() {
  for (const node of nodes.values()) node.reset()
  for (const key of Object.keys(store)) delete store[key]
}

const document = {
  getElementById: getNode,
  createElement: (tag: string) => new StubElement(tag),
  querySelector: () => new StubElement(),
  querySelectorAll: () => [],
  addEventListener() {},
  body: new StubElement('body'),
  documentElement: new StubElement('html'),
}
const localStorage = {
  getItem: (key: string) => store[key] ?? null,
  setItem: (key: string, value: string) => {
    store[key] = String(value)
  },
  removeItem: (key: string) => {
    delete store[key]
  },
}
for (const [key, value] of Object.entries({
  document,
  localStorage,
  window: { devicePixelRatio: 1, setTimeout, clearTimeout },
  requestAnimationFrame: () => 1,
})) {
  vi.stubGlobal(key, value)
}
