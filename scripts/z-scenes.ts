import { sparseControl } from './perf/sparse'
// Real simulation scenes for scripts/benchmark-z.ts. No timing hooks in the game.
import { game } from '@/app/session'
import { initializeWatershed } from '@/world/watershed'
import { columnAt } from '@/world/space/surface'
import { stepLiquids } from '@/simulation/space/liquid'
import { cam, clampCamera } from '@/rendering/camera'
import { ui } from '@/ui/state'
import { dam, river, earthworks } from './watershed-sites'
import { stepSimulation } from '@/simulation/step'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { applyCandidate } from '@/persistence/apply'
import { decodeBody } from '@/persistence/codec/decode'
import { decodeEnvelope } from '@/persistence/codec/envelope'
import { cellId, siteOf, UP } from '@/world/space/geometry'
import { atLevel } from '@/world/space/levels'
import { shell, type Edit } from '@/world/space/edit'
import { build, lab, boilerLab, mixedLab } from './z-labs'
import pond from '../docs/examples/z-pool.txt?raw'
import tank from '../docs/examples/z-tank.txt?raw'

export async function scene(name: string) {
  let breach: (() => void) | undefined
  let settled: (() => boolean) | undefined
  if (['empty', 'starter', 'valley', 'spatial', 'starter3', 'starter17'].includes(name)) {
    const s = game.world.space
    if (name !== 'starter' && name !== 'empty') s.enabled = true
    if (name === 'starter3' || name === 'starter17') sparseControl(game, name === 'starter3' ? 3 : 17)
    for (let z = s.minZ; z <= s.maxZ; z++) atLevel(game, z)
    if (game.world.space.levels.size) throw Error('观察空层产生了设备层')
  } else if (name.startsWith('hyd-') || name.startsWith('proc-')) {
    const { waterScene } = await import('./hyd-scenes')
    applyCandidate(game, waterScene(name))
  } else if (['river', 'dam', 'surge'].includes(name)) {
    const g = river()
    if (name === 'river') earthworks(g)
    else {
      const walls = dam(g)
      if (name === 'surge') {
        for (let i = 0; i < 210 * 30; i++) stepLiquids(g, 1 / 30)
        breach = () =>
          build(
            game,
            walls.map(({ cell, dir }) => ({ action: 'remove', cell, dir })),
          )
        // Water crosses the broken dam until the local step is < 0.02.
        settled = () => Math.abs(columnAt(game.world, 42, 42).top - columnAt(game.world, 41, 42).top) < 0.02
      }
    }
    applyCandidate(game, g)
  } else if (name === 'stack' || name === 'all') {
    const g = boilerLab()
    if (name === 'all') {
      for (const [text, dx, dy] of [
        [pond, 6, -2],
        [tank, 10, -2],
      ] as const) {
        const src = decodeBody(await decodeEnvelope(text.trim())).candidate
        const s = src.world.space
        const shift = (id: number) => {
          const p = siteOf(id)
          return cellId(p.x + dx, p.y + dy, p.z)
        }
        const edits: Edit[] = []
        for (const id of s.changed) edits.push({ action: 'dig', cell: shift(id) })
        for (const p of s.panels.values()) edits.push({ ...p, action: 'panel', cell: shift(p.cell) })
        build(g, edits)
        for (const [id, water] of s.liquids) g.world.space.liquids.set(shift(id), water)
        for (const [id, air] of src.world.media) g.world.media.set(shift(id), air)
        g.world.space.ledger.pipeIn += s.ledger.pipeIn
      }
    }
    // Start with the turbine already under load.
    for (let i = 0; i < 77 * 30; i++) stepSimulation(g, 1 / 30)
    if (name === 'all') initializeWatershed(g, 'new')
    applyCandidate(game, g)
  } else if (name === 'mixed') {
    const { g, ids, holes } = mixedLab()
    applyCandidate(game, g)
    breach = () => build(game, holes)
    settled = () => ids.every((id) => Math.abs(readAir(game, id).pressure / 1.01325 - 1) < 0.02)
  } else if (name === 'breach') {
    const g = lab()
    const w = 12,
      d = 10,
      h = 4
    const start = cellId(9, 12, 0)
    const panels = shell(start, w, d, h)
    build(g, panels)
    const ids: number[] = []
    for (let x = 9; x < 9 + w; x++)
      for (let y = 12; y < 12 + d; y++)
        for (let z = 0; z < h; z++) {
          const id = cellId(x, y, z)
          ids.push(id)
          setAirStock(g, id, { o2: 420, n2: 1580 }, 25)
        }
    applyCandidate(game, g)
    breach = () => {
      build(
        game,
        panels.filter((p) => p.dir === UP).map((p) => ({ action: 'remove', cell: p.cell, dir: p.dir })),
      )
    }
    settled = () => ids.every((id) => Math.abs(readAir(game, id).pressure / 1.01325 - 1) < 0.02)
  } else throw Error('未知场景 ' + name)
  game.emit({ type: 'restored' })
  if (name.startsWith('proc-reflux') && game.world.space.process) {
    const at = siteOf(game.world.space.process.splitter)
    cam.zoom = 1
    cam.x = ui.viewW / 2 - (at.x + 0.5) * ui.tileSize
    cam.y = ui.viewH / 2 - (at.y + 0.5) * ui.tileSize
    clampCamera()
  }
  if (name === 'hyd-bank') name = 'dam'
  if (['river', 'dam', 'surge', 'all'].includes(name)) {
    const focus = name === 'all' ? [19, 20] : name === 'river' ? [26, 36] : [41, 42]
    cam.zoom = name === 'river' ? 0.65 : 1
    cam.x = ui.viewW / 2 - (focus[0]! + 0.5) * ui.tileSize * cam.zoom
    cam.y = ui.viewH / 2 - (focus[1]! + 0.5) * ui.tileSize * cam.zoom
    clampCamera()
  }
  return { breach, settled }
}
