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

function switchGuideTab(tab: string) {
  ui.activeGuideTab = tab
  document.querySelectorAll<HTMLElement>('#guideTabs .guide-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab)
  })
  element('panelGoals').classList.toggle('active', tab === 'goals')
  element('panelRecipes').classList.toggle('active', tab === 'recipes')
  element('panelWiki').classList.toggle('active', tab === 'wiki')
  element('panelGuide').classList.toggle('active', tab === 'guide')
  if (tab === 'goals') renderGoalsTab()
  else if (tab === 'recipes') renderRecipesTab()
  else if (tab === 'wiki') renderWikiTab()
  else renderGuideTab()
}

function openGuideModal(tab = 'recipes') {
  recipesModal.classList.add('show')
  switchGuideTab(tab)
}

export function bindUiGuideTabs() {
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

  element('closeRecipes', 'button').addEventListener('click', () => {
    recipesModal.classList.remove('show')
  })

  recipesModal.addEventListener('click', (e) => {
    if (e.target === recipesModal) recipesModal.classList.remove('show')
  })

  document.querySelectorAll<HTMLElement>('#guideTabs .guide-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchGuideTab(btn.dataset.tab ?? 'recipes'))
  })

  document.querySelectorAll<HTMLElement>('#recipeFilters .filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      ui.recipeFilter = pill.dataset.filter ?? 'all'
      document.querySelectorAll<HTMLElement>('#recipeFilters .filter-pill').forEach((p) => {
        p.classList.toggle('active', p.dataset.filter === ui.recipeFilter)
      })
      renderRecipesTab()
    })
  })

  element('recipeSearch', 'input').addEventListener('input', () => {
    ui.recipeQuery = element('recipeSearch', 'input').value
    renderRecipesTab()
  })

  document.querySelectorAll<HTMLElement>('#wikiFilters .filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      ui.wikiFilter = pill.dataset.filter ?? 'all'
      document.querySelectorAll<HTMLElement>('#wikiFilters .filter-pill').forEach((p) => {
        p.classList.toggle('active', p.dataset.filter === ui.wikiFilter)
      })
      renderWikiTab()
    })
  })

  element('wikiSearch', 'input').addEventListener('input', () => {
    ui.wikiQuery = element('wikiSearch', 'input').value
    renderWikiTab()
  })
}
