import type { Panel } from '@/core/types/space'
import type { Group, DemolitionTargets } from '@/world/selection'
import type { Box, Chamber, Direction, Position, Tank } from '@/core/types/building'
import type { Tool } from '@/data/tools'
import type { RoutePlan } from '@/world/plan'

export const BASE_TILE = 38
type WaterTile = Position & { wT: boolean; wR: boolean; wB: boolean; wL: boolean }
type Particle = Position & { vy: number; color: string; life: number; maxLife: number } & (
    { kind: 'text'; text: string } | { kind: 'dot'; vx: number } | { kind: 'pulse'; radius: number }
  )

/** 相机、交互、面板和画面缓存只在当前页面中存在，永不序列化。 */
export interface UIState {
  terrainCacheCanvas: HTMLCanvasElement | null
  terrainCacheDirty: boolean
  terrainCells: Set<number>
  cachedWaterTiles: WaterTile[]
  muted: boolean
  airMotion: boolean
  activeTool: Tool
  airView: {
    mode: 'gas' | 'temp' | 'pressure' | 'flow'
    gas: string
    layer: 0 | 1
    pinned: Position | null
  } | null
  showPowerOverlay: boolean
  showThermalOverlay: boolean
  selectedCell: Position | null
  selectedTerrain: Position | null
  incomeLog: { time: number; amount: number }[]
  particles: Particle[]
  hoverTile: Position | null
  targetTile: Position | null
  buildPreview: Position | null
  isPointerDown: boolean
  pointerId: number | null
  dragMoved: boolean
  lastDragTile: Position | null
  route: RoutePlan | null
  pendingRoute: RoutePlan | null
  downTile: Position | null
  downClientX: number
  downClientY: number
  longPressTimer: number | null
  longPressTile: Position | null
  longPressStartTs: number
  boxSelecting: boolean
  boxSelection:
    (Box & { single?: Panel; selected?: DemolitionTargets; excluded?: Set<Group>; signature?: string }) | null
  tileSize: number
  viewW: number
  viewH: number
  dpr: number
  pinchStartDist: number
  pinchStartZoom: number
  pinchWorldCenter: { wx: number; wy: number } | null
  toastTimer: number | null
  chamberFilterSignature: string
  inUpdateInspector: boolean
  inspectorTab: 'info' | 'ports' | 'observe' | 'stats'
  statsActiveMetric: string
  statsLastBKey: string
  lastVisibleSelection: string
  observationTime: number
  reactionBoxLastSig: string
  reactionPickerTarget: Chamber | Tank | null
  storageCustomItemKey: string | null
  storageLastSig: string
  portSignature: string
  beltItemLastSig: string
  selectedPortKey: string
  selectedPortDir: Direction
  portPickerExpanded: boolean
  cameraInitialized: boolean
  panLastX: number
  panLastY: number
  activeMenuCat: string
  activeGuideTab: string
  recipeFilter: string
  recipeQuery: string
  expandedRecipeId: string | null
  guideFilter: string
  guideQuery: string
  expandedGuideId: string | null
  wikiFilter: string
  wikiQuery: string
  expandedWikiId: string | null
  rightButtonDown: boolean
  rightDemolishTimer: number | null
  rightDemolishTile: Position | null
  rightDemolishStartTs: number
  rightDemolishDuration: number
  rightDemolishRingDelay: number
  rightDemolishDone: boolean
}

export const ui: UIState = {
  terrainCacheCanvas: null,
  terrainCacheDirty: true,
  terrainCells: new Set(),
  cachedWaterTiles: [],
  muted: false,
  airMotion: true,
  activeTool: 'pan',
  airView: null,
  showPowerOverlay: false,
  showThermalOverlay: false,
  selectedCell: null,
  selectedTerrain: null,
  incomeLog: [],
  particles: [],
  hoverTile: null,
  targetTile: null,
  buildPreview: null,
  isPointerDown: false,
  pointerId: null,
  dragMoved: false,
  lastDragTile: null,
  route: null,
  pendingRoute: null,
  downTile: null,
  downClientX: 0,
  downClientY: 0,
  longPressTimer: null,
  longPressTile: null,
  longPressStartTs: 0,
  boxSelecting: false,
  boxSelection: null,
  tileSize: BASE_TILE,
  viewW: 360,
  viewH: 480,
  dpr: 1,
  pinchStartDist: 0,
  pinchStartZoom: 1,
  pinchWorldCenter: null,
  toastTimer: null,
  chamberFilterSignature: '',
  inUpdateInspector: false,
  inspectorTab: 'info',
  statsActiveMetric: '',
  statsLastBKey: '',
  lastVisibleSelection: '',
  observationTime: 0,
  reactionBoxLastSig: '',
  reactionPickerTarget: null,
  storageCustomItemKey: null,
  storageLastSig: '',
  portSignature: '',
  beltItemLastSig: '',
  selectedPortKey: '',
  selectedPortDir: 0,
  portPickerExpanded: false,
  cameraInitialized: false,
  panLastX: 0,
  panLastY: 0,
  activeMenuCat: 'pan',
  activeGuideTab: 'goals',
  recipeFilter: 'all',
  recipeQuery: '',
  expandedRecipeId: null,
  guideFilter: 'all',
  guideQuery: '',
  expandedGuideId: null,
  wikiFilter: 'all',
  wikiQuery: '',
  expandedWikiId: null,
  rightButtonDown: false,
  rightDemolishTimer: null,
  rightDemolishTile: null,
  rightDemolishStartTs: 0,
  rightDemolishDuration: 380,
  rightDemolishRingDelay: 100,
  rightDemolishDone: false,
}
