import { ensureAudio } from '@/audio/effects'
import { game } from '@/app/session'
import { refreshFreeContracts } from '@/progression/contracts'
import { renderGoalsTab } from '@/ui/guide/goals'
import { renderGuideTab } from '@/ui/guide/buildings'
import { renderRecipesTab } from '@/ui/guide/recipes'
import { renderWikiTab } from '@/ui/guide/wiki'
import { ui } from '@/ui/state'

// ===== Scalable Goals, Recipes & Guide System =====
const recipesModal = document.getElementById('recipesModal')

function switchGuideTab(tab) {
  ui.activeGuideTab = tab
  document.querySelectorAll('#guideTabs .guide-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab)
  })
  document.getElementById('panelGoals').classList.toggle('active', tab === 'goals')
  document.getElementById('panelRecipes').classList.toggle('active', tab === 'recipes')
  document.getElementById('panelWiki').classList.toggle('active', tab === 'wiki')
  document.getElementById('panelGuide').classList.toggle('active', tab === 'guide')
  if (tab === 'goals') renderGoalsTab()
  else if (tab === 'recipes') renderRecipesTab()
  else if (tab === 'wiki') renderWikiTab()
  else renderGuideTab()
}

function openGuideModal(tab = 'recipes') {
  recipesModal.classList.add('show')
  switchGuideTab(tab)
}

function openRecipeDetail(itemId) {
  ui.recipeFilter = 'all'
  ui.recipeQuery = ''
  document.getElementById('recipeSearch').value = ''
  document.querySelectorAll('#recipeFilters .filter-pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.filter === 'all')
  })
  ui.expandedRecipeId = itemId
  switchGuideTab('recipes')
}
export function bindUiGuideTabs() {
  document.getElementById('btnRecipes').addEventListener('click', () => {
    ensureAudio()
    openGuideModal('recipes')
  })

  document.getElementById('orderBar').addEventListener('click', () => {
    ensureAudio()
    openGuideModal('goals')
  })

  document.getElementById('btnRefreshContracts')?.addEventListener('click', () => {
    ensureAudio()
    refreshFreeContracts(game, true)
  })

  document.getElementById('closeRecipes').addEventListener('click', () => {
    recipesModal.classList.remove('show')
  })

  recipesModal.addEventListener('click', (e) => {
    if (e.target === recipesModal) recipesModal.classList.remove('show')
  })

  document.querySelectorAll('#guideTabs .guide-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchGuideTab(btn.dataset.tab))
  })

  document.querySelectorAll('#recipeFilters .filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      ui.recipeFilter = pill.dataset.filter
      document.querySelectorAll('#recipeFilters .filter-pill').forEach((p) => {
        p.classList.toggle('active', p.dataset.filter === ui.recipeFilter)
      })
      renderRecipesTab()
    })
  })

  document.getElementById('recipeSearch').addEventListener('input', (e) => {
    ui.recipeQuery = e.target.value
    renderRecipesTab()
  })

  document.querySelectorAll('#wikiFilters .filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      ui.wikiFilter = pill.dataset.filter
      document.querySelectorAll('#wikiFilters .filter-pill').forEach((p) => {
        p.classList.toggle('active', p.dataset.filter === ui.wikiFilter)
      })
      renderWikiTab()
    })
  })

  document.getElementById('wikiSearch').addEventListener('input', (e) => {
    ui.wikiQuery = e.target.value
    renderWikiTab()
  })
}
