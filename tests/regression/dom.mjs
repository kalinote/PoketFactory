import { readFileSync } from 'node:fs'
import { vi } from 'vitest'
function makeEl(tag = 'div', id = '') {
  let html = ''
  return {
    tagName: tag.toUpperCase(),
    id,
    className: '',
    style: { cssText: '', display: '' },
    textContent: '',
    get innerHTML() {
      return html
    },
    set innerHTML(value) {
      this.children.length = 0
      html = value
    },
    title: '',
    disabled: false,
    dataset: {},
    children: [],
    _listeners: {},
    classList: {
      _set: new Set(),
      add(...cs) {
        cs.forEach((c) => this._set.add(c))
      },
      remove(...cs) {
        cs.forEach((c) => this._set.delete(c))
      },
      toggle(c, f) {
        if (f === undefined) {
          if (this._set.has(c)) this._set.delete(c)
          else this._set.add(c)
        } else if (f) this._set.add(c)
        else this._set.delete(c)
      },
      contains(c) {
        return this._set.has(c)
      },
    },
    appendChild(ch) {
      this.children.push(ch)
      return ch
    },
    addEventListener(ev, fn) {
      ;(this._listeners[ev] ||= []).push(fn)
    },
    getBoundingClientRect() {
      return { width: 800, height: 600, top: 0, left: 0 }
    },
    getContext() {
      return new Proxy(
        {},
        {
          get: (_, prop) => {
            if (prop === 'createLinearGradient' || prop === 'createRadialGradient')
              return () => ({ addColorStop() {} })
            if (prop === 'measureText') return () => ({ width: 20 })
            return () => {}
          },
        },
      )
    },
    querySelector() {
      return null
    },
    querySelectorAll() {
      return []
    },
    focus() {},
    select() {},
    remove() {},
  }
}

export const domMap = {}
const html = readFileSync('index.html', 'utf8')
const tags = new Map(Array.from(html.matchAll(/<(\w+)[^>]*?\sid="([^"]+)"/g), ([, tag, id]) => [id, tag]))
const getEl = (id) => (domMap[id] ||= makeEl(tags.get(id) ?? 'div', id))

export const store = {}
const document = {
  getElementById: getEl,
  createElement: (tag) => makeEl(tag),
  querySelector: () => makeEl(),
  querySelectorAll: () => [],
  addEventListener: () => {},
  body: makeEl('body'),
  documentElement: makeEl('html'),
}
const localStorage = {
  getItem: (key) => store[key] ?? null,
  setItem: (key, value) => {
    store[key] = String(value)
  },
  removeItem: (key) => {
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
