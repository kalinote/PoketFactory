import { element } from '@/ui/dom'
import { ITEMS } from '@/data/items'
import { FLUIDS } from '@/data/fluids'

// Keyboard and touch users can search chemical subscripts using ordinary digits.
export function normalizeQuery(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

export function tokenIcon(key: string, fluid = false) {
  const item = ITEMS[key],
    liquid = FLUIDS[key]
  const shape = fluid ? liquid?.kind : item?.shape
  const color = (fluid ? liquid?.color : item?.color) ?? '#ffca73'
  const path =
    shape === 'liquid'
      ? 'M16 2Q5 15 6 20A10 10 0 0 0 26 20Q27 15 16 2Z'
      : shape === 'gas'
        ? 'M11 12A8 8 0 1 0 11 28A8 8 0 1 0 11 12M22 4A6 6 0 1 0 22 16A6 6 0 1 0 22 4M25 20A4 4 0 1 0 25 28A4 4 0 1 0 25 20'
        : shape === 'ingot'
          ? 'M2 19 7 10 24 6 30 16 25 22 7 26ZM2 19 20 15 24 6M20 15 25 22'
          : shape === 'gear'
            ? 'M12 3H20L21 7 25 6 29 13 26 16 29 20 25 26 20 25 19 29H12L11 25 6 26 3 20 6 16 3 12 7 6 11 7ZM16 11A5 5 0 1 0 16 21A5 5 0 1 0 16 11'
            : shape === 'circuit'
              ? 'M4 4H28V28H4ZM11 11H21V21H11ZM7 9H11V6M24 24V19H27M6 23H10V19'
              : shape === 'core'
                ? 'M16 2 29 9V23L16 30 3 23V9ZM16 9 22 13V20L16 23 10 20V13ZM16 2V9M16 23V30M3 9 10 13M29 9 22 13M3 23 10 20M29 23 22 20'
                : 'M3 12 13 3 24 7 29 18 20 28 7 25ZM3 12 15 15 24 7M15 15 20 28'
  return `<svg class="token" viewBox="0 0 32 32" aria-hidden="true"><path d="${path}" fill-rule="evenodd" fill="${color}" stroke="#0e191f" stroke-linejoin="round" stroke-width="1.7"/><path d="M8 12L14 7" stroke="#ffffff85" stroke-width="2"/></svg>`
}

type Entry = { id: string; name: string; icon: string; meta: string; detail: () => string }
export function showBook(
  kind: 'recipe' | 'wiki' | 'structure',
  entries: Entry[],
  selected: string | null,
  onSelect: (id: string | null) => void,
) {
  const title = kind.charAt(0).toUpperCase() + kind.slice(1)
  const list = element('dynamic' + title + 'List')
  const article = element(kind + 'Detail')
  const shelf = element('panel' + title + (kind === 'wiki' ? '' : 's'))
  const attr = { recipe: 'rid', wiki: 'wid', structure: 'article' }[kind]
  const active = entries.find((it) => it.id === selected)
  // When a phone hides the list it loses its scroll position.
  const previous = shelf.classList.contains('reading') ? Number(list.dataset.offset ?? 0) : list.scrollTop
  if (active) list.dataset.offset = String(previous)
  shelf.classList.toggle('reading', !!active)
  const current = active ?? entries[0]
  list.innerHTML =
    entries
      .map(
        (it) =>
          `<button class="book-row" data-${attr}="${it.id}" aria-pressed="${it === current}"><span class="specimen">${it.icon}</span><span><strong>${it.name}</strong><small>${it.meta}</small></span><span aria-hidden="true">›</span></button>`,
      )
      .join('') || '<p class="book-empty">没有匹配的条目。试试其他名称或分类。</p>'
  article.innerHTML = current
    ? `<button class="book-back">‹ 返回目录</button><header class="book-title"><span class="specimen">${current.icon}</span><div><small>${current.meta}</small><h2>${current.name}</h2></div></header>${current.detail()}`
    : ''
  article.scrollTop = 0
  list.querySelectorAll<HTMLButtonElement>('button').forEach(
    (btn) =>
      (btn.onclick = () => {
        const value = btn.dataset[attr]
        if (value) {
          onSelect(value)
          const target = article.querySelector<HTMLButtonElement>('.book-back')
          if (target?.offsetWidth) target.focus({ preventScroll: true })
          else list.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
        }
      }),
  )
  const back = article.querySelector<HTMLButtonElement>('.book-back')
  if (back)
    back.onclick = () => {
      onSelect(null)
      list.scrollTop = previous
      Array.from(list.querySelectorAll('button'))
        .find((b) => b.dataset[attr] === selected)
        ?.focus({ preventScroll: true })
    }
}
