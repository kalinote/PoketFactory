import { BASE_TILE } from '@/ui/state'

// Zoom selects the artwork. Pixel density only selects the backing store.
// Neither is a world dimension, a picking radius or a simulation input.
export const OVERVIEW = 0
export const STANDARD = 1
export const FINE = 2
export const CLOSE = 3
const bands = [0.5, 1, 1.6, 2.2] as const
const minimum = [32, 64, 128, 192] as const
const sizes = [32, 64, 96, 128, 192, 256] as const

export interface Detail {
  readonly level: number
  readonly pixels: number
}
export function detailFor(zoom: number, dpr: number): Detail {
  const level = zoom <= bands[0] ? OVERVIEW : zoom <= bands[1] ? STANDARD : zoom <= bands[2] ? FINE : CLOSE
  const target = Math.max(minimum[level], BASE_TILE * bands[level] * dpr)
  // One resolution for the entire band, even during a continuous pinch.
  const pixels = sizes.find((size) => size >= target) ?? 256
  return { level, pixels }
}
export const iconDetail = detailFor(1.6, 2)
export let detail = iconDetail
export let nextDetail: typeof detail | undefined
let lastZoom = 0,
  lastDensity = 0
export function selectDetail(zoom: number, dpr: number) {
  if (zoom === lastZoom && dpr === lastDensity) return
  const selected = detailFor(zoom, dpr)
  lastZoom = zoom
  if (selected.level === detail.level && dpr === lastDensity) return
  lastDensity = dpr
  detail = selected
  // Warming a complete overview would touch almost the entire art catalog.
  nextDetail =
    detail.level === STANDARD || detail.level === FINE ? detailFor(bands[detail.level + 1]!, dpr) : undefined
}

// Use native phone pixels when they fit. Limit the backing store on tablets
// and large monitors, without downscaling a desktop below its CSS dimensions.
export function pixelRatio(width: number, height: number, device = window.devicePixelRatio || 1) {
  const budget = Math.sqrt((4 * 1024 * 1024) / (width * height))
  return Math.min(device, 3, Math.max(1, Math.min(budget, 4096 / Math.max(width, height))))
}

// Changing a canvas dimension also discards its pixels and transform.
// A repeated ResizeObserver notification should not recreate GPU storage.
export function fitCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  dpr = pixelRatio(width, height),
) {
  const w = Math.round(width * dpr),
    h = Math.round(height * dpr)
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  return dpr
}
