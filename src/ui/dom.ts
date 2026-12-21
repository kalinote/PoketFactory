/** index.html 中必需的节点。动态生成的可选节点由面板自行查询。 */
export function element(id: string): HTMLElement
export function element<K extends keyof HTMLElementTagNameMap>(id: string, tag: K): HTMLElementTagNameMap[K]
export function element(id: string, tag?: keyof HTMLElementTagNameMap): HTMLElement {
  const node = document.getElementById(id)
  if (!node || (tag && node.tagName.toLowerCase() !== tag)) {
    throw new Error(`页面缺少 ${tag ?? '元素'} #${id}`)
  }
  return node
}

export function canvasContext(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('此浏览器无法创建 2D 画布')
  return context
}
