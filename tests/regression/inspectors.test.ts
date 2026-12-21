import './dom.mjs'
import { beforeAll, expect, it } from 'vitest'
import { game } from '@/app/session'
import { createBuilding } from '@/buildings/factory'
import { BUILDING_NAMES, COSTS, isBuildingId } from '@/data/buildings'
import { serializeGame } from '@/persistence/json/serialize'
import { render } from '@/rendering/renderer'
import { element } from '@/ui/dom'
import { renderBuildingStatsChart } from '@/ui/inspector/chart'
import { updateInspector } from '@/ui/inspector/inspector'
import { getStatsMetricsForBuilding } from '@/ui/inspector/metrics'
import { renderObservation } from '@/ui/inspector/observation'
import { hasObserveView, hasPortConfig } from '@/ui/inspector/tabState'
import { ui } from '@/ui/state'
import { makeEmptyGrid, setBuildingAt } from '@/world/grid'
import { setupStarterFactory } from '@/world/starter'

beforeAll(() => {
  setupStarterFactory(game, 'F-2026')
  game.world.grid = makeEmptyGrid()
  ui.showPowerOverlay = true
  ui.showThermalOverlay = true
})

it.each(Object.keys(COSTS).filter(isBuildingId))('%s 各视图均可绘制，打开面板不改变存档', (type) => {
  const x = 2,
    y = 2
  const b = createBuilding(type, 1)
  setBuildingAt(game, x, y, b)
  ui.selectedCell = { x, y }
  ui.inspectorTab = 'info'
  const before = structuredClone(serializeGame(game))
  const original = structuredClone(b)
  element('inspName').textContent = ''
  updateInspector()
  expect(element('inspName').textContent).toBe(BUILDING_NAMES[type])
  render()
  if (hasPortConfig(type)) {
    ui.inspectorTab = 'ports'
    element('portsCrossGrid').innerHTML = ''
    updateInspector()
    expect(element('portsCrossGrid').children).toHaveLength(5)
  }
  if (hasObserveView(type)) {
    ui.inspectorTab = 'observe'
    updateInspector()
    const footer = element('tankObserveFooter')
    footer.innerHTML = ''
    renderObservation(1 / 30)
    expect(footer.innerHTML).toContain('tank-obs-pills')
    expect(footer.innerHTML).not.toMatch(/NaN|undefined/)
  }
  ui.inspectorTab = 'stats'
  updateInspector()
  const metrics = getStatsMetricsForBuilding(b)
  for (const metric of metrics) {
    const footer = element('inspStatsFooter')
    footer.innerHTML = ''
    ui.statsActiveMetric = metric.id
    renderBuildingStatsChart(true)
    expect(element('statsMetricPills').children).toHaveLength(metrics.length)
    expect(ui.statsActiveMetric).toBe(metric.id)
    expect(footer.innerHTML).toContain('每秒更新')
    expect(footer.innerHTML).not.toMatch(/NaN|undefined/)
  }
  expect(serializeGame(game)).toEqual(before)
  expect(b).toEqual(original)
})
