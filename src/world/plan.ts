import { install, prepareOrder, sameOrder, type Order } from './routing/order'
import { needsSpatial, type RouteMode } from './routing/profile'
import { flooded } from './space/lines'
import { cellId, heightOf } from './space/geometry'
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
  private readonly source: GameState
  readonly level: number
  private readonly revision: number
  private path: Position[] = []
  private spatial = false
  private pending?: Order
  mode: RouteMode
  endLevel?: number
  private readonly follow: boolean
  constructor(game: GameState, tool: DragTool, mode: RouteMode = 'auto', follow = false) {
    this.follow = follow
    this.source = game
    this.mode = mode
    this.level = game.world.level
    this.revision = game.world.space.revision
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
  // Pointermove may fire many times in a frame. Solve only when the
  // renderer, the confirmation bar or the final commit reads the result.
  get order() {
    if (!this.spatial) return
    return (this.pending ??= prepareOrder(
      this.source,
      this.path,
      this.tool,
      this.mode,
      this.level,
      this.endLevel,
      this.follow,
    ))
  }
  get needsConfirmation() {
    const o = this.order
    return !!o && (!!o.error || o.posts.size > 0 || o.ids.some((id) => heightOf(id) !== this.level))
  }
  setMode(mode: RouteMode) {
    this.mode = mode
    this.spatial = true
    this.pending = undefined
  }
  setEndLevel(z: number) {
    this.endLevel = z
    this.spatial = true
    this.pending = undefined
  }
  get cost() {
    if (this.order) return this.order.cost
    return Number.MAX_SAFE_INTEGER - this.draft.economy.coins
  }
  get preview() {
    return this.draft
  }
  add(from: Position, to: Position) {
    this.segments.push({ from, to })
    this.pending = undefined
    let { x, y } = from
    while (true) {
      this.tiles.set(keyOf(x, y), { x, y })
      const last = this.path.at(-1)
      if (!last || last.x !== x || last.y !== y) {
        if (
          this.path.length > 1 &&
          last &&
          needsSpatial(this.source.world, last, this.level, true, this.mode)
        )
          this.spatial = true
        if (needsSpatial(this.source.world, { x, y }, this.level, false, this.mode)) this.spatial = true
        const earlier = this.path.at(-2)
        if (earlier && earlier.x === x && earlier.y === y) this.path.pop()
        else this.path.push({ x, y })
      }
      if (x === to.x && y === to.y) break
      if (x !== to.x) x += Math.sign(to.x - x)
      else y += Math.sign(to.y - y)
    }
    if (!this.spatial) this.crossing = extendPath(this.draft, this.tool, from, to, this.crossing, true)
  }
  blocked({ x, y }: Position) {
    if (this.order) return this.order.conflict?.x === x && this.order.conflict.y === y
    const b = getBuildingAt(this.draft, x, y)
    if (b && (isBeltType(b.type) || isDragPipeTool(b.type) || b.type === 'bridge')) return false
    // Dragging from a machine or ending at a sink is intentional.
    const first = this.segments[0]?.from,
      last = this.segments[this.segments.length - 1]?.to
    const endpoint = (first?.x === x && first.y === y) || (last?.x === x && last.y === y)
    return !(endpoint && (b || isHub(this.draft, x, y)))
  }
  reason(game: GameState) {
    if (
      (this.endLevel ?? this.level) !== game.world.level ||
      game.world.space !== this.draft.world.space ||
      game.world.space.revision !== this.revision
    )
      return '施工层已改变'
    if (this.order?.error) return this.order.error
    if (this.cost > game.economy.coins) return '金币不足'
    if (this.order) return ''
    for (const tile of this.tiles.values()) {
      if (this.blocked(tile)) return '路线受阻'
      if (!game.world.space.enabled) continue
      const { x, y } = tile,
        old = getBuildingAt(game, x, y),
        next = getBuildingAt(this.draft, x, y)
      if (next?.type === 'belt' && flooded(game.world, cellId(x, y, this.level)))
        return '路线已进水，请改用隧道带'
      if (old && next?.type === 'bridge' && (needsDrain(game, old) || (isBelt(old) && old.item)))
        return '交叉处有库存，请先排空'
    }
    return ''
  }
  private commitOrder(game: GameState) {
    if (!this.order || this.reason(game)) return null
    const verified = prepareOrder(
      game,
      this.path,
      this.tool,
      this.mode,
      this.level,
      this.endLevel,
      this.follow,
    )
    if (!sameOrder(this.order, verified)) {
      this.pending = verified
      return null
    }
    return install(game, verified)
  }
  // Only remove newly built, still-empty stretches. Never rewind simulation time,
  // restore replaced machines or refund prices for items the player did not buy.
  commitWithUndo(game: GameState) {
    if (this.spatial) return this.commitOrder(game)
    const positions = [...this.tiles.values()].filter(({ x, y }) => {
      const b = getBuildingAt(this.preview, x, y)
      return b && (isBeltType(b.type) || isDragPipeTool(b.type) || b.type === 'bridge')
    })
    const fresh = positions.length > 0 && positions.every(({ x, y }) => !getBuildingAt(game, x, y))
    const cost = this.cost
    if (!this.commit(game) || !fresh) return null
    const revision = game.world.space.revision,
      space = game.world.space,
      creative = game.runtime.creativeMode
    const placed = positions.map(({ x, y }) => ({ x, y, b: getBuildingAt(game, x, y) }))
    return () => {
      if (
        game.world.space !== space ||
        space.revision !== revision ||
        game.runtime.creativeMode !== creative ||
        game.world.level !== this.level
      )
        return false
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
    if (this.spatial) return !!this.commitOrder(game)
    if (this.reason(game)) return false
    let crossing: Crossing | null = null
    for (const { from, to } of this.segments) crossing = extendPath(game, this.tool, from, to, crossing, true)
    finishPlacement(game)
    return true
  }
}
