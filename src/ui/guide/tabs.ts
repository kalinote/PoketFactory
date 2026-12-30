import { workshop } from '../space/state'
import { showToast } from '../hud'
import { bindStructures, openStructures } from './structures'
import { ports } from './pathways'
import { isBuildable } from '@/data/buildings'
import { selectTool } from '@/ui/toolbar'
import { game } from '@/app/session'
import { ensureAudio } from '@/audio/effects'
import { refreshFreeContracts } from '@/progression/contracts'
import { element } from '@/ui/dom'
import { renderGuideTab } from '@/ui/guide/buildings'
import { renderGoalsTab } from '@/ui/guide/goals'
import { renderRecipesTab } from '@/ui/guide/recipes'
import { renderWikiTab } from '@/ui/guide/wiki'
import { ui } from '@/ui/state'

// ===== Scalable Goals, Recipes & Guide System =====
const recipesModal = element('recipesModal')

const panels = {
  goals: 'panelGoals',
  recipes: 'panelRecipes',
  wiki: 'panelWiki',
  guide: 'panelGuide',
  structures: 'panelStructures',
}
const buttons = recipesModal.querySelectorAll<HTMLButtonElement>('#guideTabs .guide-tab')
const visited = new Set<string>()
const offsets = new Map<string, number>()
let from: HTMLElement | null = null

function closeGuide() {
  recipesModal.classList.remove('show')
  recipesModal.dispatchEvent(new Event('close'))
  from?.focus({ preventScroll: true })
}
function leaveForAction() {
  closeGuide()
  if (!workshop.preview && !ui.pendingRoute) return true
  showToast('先完成或取消当前施工预览')
  return false
}
function switchGuideTab(tab: string, refresh = false, chapter?: string) {
  const body = recipesModal.querySelector<HTMLElement>('.guide-body')!
  if (visited.has(ui.activeGuideTab)) offsets.set(ui.activeGuideTab, body.scrollTop)
  ui.activeGuideTab = tab
  buttons.forEach((btn) => {
    const active = btn.dataset.tab === tab
    btn.classList.toggle('active', active)
    btn.setAttribute('aria-pressed', String(active))
  })
  for (const [key, panel] of Object.entries(panels)) element(panel).classList.toggle('active', key === tab)
  if (tab === 'goals') renderGoalsTab()
  else if (refresh || !visited.has(tab)) {
    if (tab === 'recipes') renderRecipesTab()
    else if (tab === 'wiki') renderWikiTab()
    else if (tab === 'structures') openStructures(chapter)
    else renderGuideTab()
  }
  visited.add(tab)
  body.scrollTop = offsets.get(tab) ?? 0
}
function openGuideModal(tab: string) {
  from = document.activeElement instanceof HTMLElement ? document.activeElement : null
  visited.clear()
  offsets.clear()
  recipesModal.classList.add('show')
  switchGuideTab(tab)
  buttons.forEach((b) => {
    if (b.dataset.tab === tab) b.focus({ preventScroll: true })
  })
}

export function bindUiGuideTabs() {
  bindStructures(leaveForAction)
  element('structureHelp').onclick = () => {
    ensureAudio()
    openGuideModal('structures')
  }
  recipesModal.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeGuide()
    } else if (e.key === 'Tab') {
      const items = Array.from(
        recipesModal.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input,select,summary,[tabindex="0"]',
        ),
      ).filter((b) => b.offsetWidth)
      const start = items[0],
        end = items.at(-1)
      if (e.shiftKey ? document.activeElement === start : document.activeElement === end) {
        e.preventDefault()
        ;(e.shiftKey ? end : start)?.focus()
      }
    }
  })
  recipesModal.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return
    const button = e.target.closest('button')
    if (!button) return
    if (button.dataset.toStructure) {
      switchGuideTab('structures', true, button.dataset.toStructure)
      element('readStructures').focus({ preventScroll: true })
      return
    }
    if (button.dataset.turn) {
      const p = button.closest<HTMLElement>('.port-guide')
      if (p) p.outerHTML = ports(button.dataset.turn, (Number(p.dataset.orient) + 1) % 4, button.dataset.path)
      return
    }
    const { toRecipe, toWiki, build } = button.dataset
    if (build && isBuildable(build)) {
      if (leaveForAction()) selectTool(build)
      return
    }
    if (!toRecipe && !toWiki) return
    const kind = toRecipe ? 'recipe' : 'wiki'
    if (toRecipe) {
      ui.recipeQuery = ''
      ui.recipeFilter = 'all'
      ui.expandedRecipeId = toRecipe
    } else if (toWiki) {
      ui.wikiQuery = ''
      ui.wikiFilter = 'all'
      ui.expandedWikiId = toWiki
    }
    element(kind + 'Search', 'input').value = ''
    element(kind + 'Filters')
      .querySelectorAll<HTMLButtonElement>('button')
      .forEach((b) => b.classList.toggle('active', b.dataset.filter === 'all'))
    switchGuideTab(toRecipe ? 'recipes' : 'wiki', true)
    const match = recipesModal.querySelector<HTMLElement>('.active .book-row[aria-pressed=true]')
    match?.scrollIntoView({ block: 'nearest' })
  })
  element('btnRecipes', 'button').addEventListener('click', () => {
    ensureAudio()
    openGuideModal('recipes')
  })

  element('showGoals').addEventListener('click', () => {
    element('taskDrawer').hidden = true
    element('orderBar').setAttribute('aria-expanded', 'false')
    ensureAudio()
    openGuideModal('goals')
  })

  element('btnRefreshContracts', 'button')?.addEventListener('click', () => {
    ensureAudio()
    refreshFreeContracts(game, true)
  })

  element('closeRecipes', 'button').addEventListener('click', closeGuide)

  recipesModal.addEventListener('click', (e) => {
    if (e.target === recipesModal) closeGuide()
  })

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => switchGuideTab(btn.dataset.tab ?? 'recipes'))
  })

  document.querySelectorAll<HTMLElement>('#recipeFilters .filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      ui.expandedRecipeId = null
      ui.recipeFilter = pill.dataset.filter ?? 'all'
      document.querySelectorAll<HTMLElement>('#recipeFilters .filter-pill').forEach((p) => {
        p.classList.toggle('active', p.dataset.filter === ui.recipeFilter)
      })
      renderRecipesTab()
    })
  })

  element('recipeSearch', 'input').addEventListener('input', () => {
    ui.expandedRecipeId = null
    ui.recipeQuery = element('recipeSearch', 'input').value
    renderRecipesTab()
  })

  document.querySelectorAll<HTMLElement>('#wikiFilters .filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      ui.expandedWikiId = null
      ui.wikiFilter = pill.dataset.filter ?? 'all'
      document.querySelectorAll<HTMLElement>('#wikiFilters .filter-pill').forEach((p) => {
        p.classList.toggle('active', p.dataset.filter === ui.wikiFilter)
      })
      renderWikiTab()
    })
  })

  element('wikiSearch', 'input').addEventListener('input', () => {
    ui.expandedWikiId = null
    ui.wikiQuery = element('wikiSearch', 'input').value
    renderWikiTab()
  })
}
