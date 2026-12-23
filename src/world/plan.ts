import type { Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { extendPath, type DragTool, type Crossing } from './drag'
import { isBelt, isPipe } from '@/buildings/guards'
import { getFluidTotal } from '@/simulation/fluid/properties'
import { getBuildingAt, keyOf, isHub, setBuildingAt } from './grid'
import { finishPlacement, needsDrain } from './placement'
import { isBeltType, isDragPipeTool } from '@/buildings/kinds'

// One isolated copy per gesture. Replay on the live grid on release so
// production during the preview is retained, including material transfers.
export class RoutePlan {
  private draft: GameState
  private crossing: Crossing | null = null
  private segments: { from: Position; to: Position }[] = []
  readonly tiles = new Map<string, Position>()
  readonly tool: DragTool
  constructor(game: GameState, tool: DragTool) {
    this.tool = tool
    const grid = structuredClone(
      game.world.grid.map((row) => row.map((b) => (b ? { ...b, _hist: undefined } : null))),
    )
    this.draft = {
      ...game,
      emit: () => {},
      world: { ...game.world, grid, preview: true },
      runtime: { ...game.runtime },
      economy: { ...game.economy, coins: Number.MAX_SAFE_INTEGER },
    }
  }
  get cost() {
    return Number.MAX_SAFE_INTEGER - this.draft.economy.coins
  }
  get preview() {
    return this.draft
  }
  add(from: Position, to: Position) {
    this.segments.push({ from, to })
    this.crossing = extendPath(this.draft, this.tool, from, to, this.crossing, true)
    let { x, y } = from
    while (true) {
      this.tiles.set(keyOf(x, y), { x, y })
      if (x === to.x && y === to.y) break
      if (x !== to.x) x += Math.sign(to.x - x)
      else y += Math.sign(to.y - y)
    }
  }
  blocked({ x, y }: Position) {
    const b = getBuildingAt(this.draft, x, y)
    if (b && (isBeltType(b.type) || isDragPipeTool(b.type) || b.type === 'bridge')) return false
    // Dragging from a machine or ending at a sink is intentional.
    const first = this.segments[0]?.from,
      last = this.segments[this.segments.length - 1]?.to
    const endpoint = (first?.x === x && first.y === y) || (last?.x === x && last.y === y)
    return !(endpoint && (b || isHub(this.draft, x, y)))
  }
  reason(game: GameState) {
    if (game.world.level !== this.draft.world.level || game.world.space !== this.draft.world.space)
      return '施工层已改变'
    if (this.cost > game.economy.coins) return '金币不足'
    for (const tile of this.tiles.values()) if (this.blocked(tile)) return '路线受阻'
    return ''
  }
  // Only remove newly built, still-empty stretches. Never rewind simulation time,
  // restore replaced machines or refund prices for items the player did not buy.
  commitWithUndo(game: GameState) {
    const positions = [...this.tiles.values()].filter(({ x, y }) => {
      const b = getBuildingAt(this.preview, x, y)
      return b && (isBeltType(b.type) || isDragPipeTool(b.type) || b.type === 'bridge')
    })
    const fresh = positions.length > 0 && positions.every(({ x, y }) => !getBuildingAt(game, x, y))
    const cost = this.cost
    if (!this.commit(game) || !fresh) return null
    const placed = positions.map(({ x, y }) => ({ x, y, b: getBuildingAt(game, x, y) }))
    return () => {
      for (const { x, y, b } of placed) {
        if (!b || getBuildingAt(game, x, y) !== b) return false
        if ((isBelt(b) && b.item) || (isPipe(b) && getFluidTotal(b.fluids) > 0) || needsDrain(game, b))
          return false
      }
      for (const { x, y } of placed) setBuildingAt(game, x, y, null)
      game.economy.coins += cost
      game.emit({ type: 'demolish' })
      game.emit({ type: 'hud' })
      game.emit({ type: 'save' })
      return true
    }
  }
  commit(game: GameState) {
    if (this.reason(game)) return false
    let crossing: Crossing | null = null
    for (const { from, to } of this.segments) crossing = extendPath(game, this.tool, from, to, crossing, true)
    finishPlacement(game)
    return true
  }
}
