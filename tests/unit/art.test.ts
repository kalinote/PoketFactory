import { describe, expect, it, vi } from 'vitest'
import '../regression/dom'
import {
  CLOSE,
  detail,
  detailFor,
  FINE,
  OVERVIEW,
  pixelRatio,
  selectDetail,
  STANDARD,
} from '@/rendering/detail'
import { FrameDensity } from '@/rendering/frame-density'
import { TextureBank } from '@/rendering/textures'
import { buildingThumbnail, getBuildingSprite } from '@/rendering/sprites'
import { outcrop, oreSeam } from '@/rendering/deposits'
import * as grid from '@/world/grid'
import { drawGround } from '@/rendering/ground'
import { drawTerrain } from '@/rendering/terrain'
import { backdrop } from '@/rendering/backdrop'
import { SliceViews } from '@/rendering/slice-views'
import { cam } from '@/rendering/camera'
import { BASE_TILE, ui } from '@/ui/state'
import { COLS } from '@/data/balance'
import { BIOMES } from '@/data/biomes'

describe('ART 画面精度与预算', () => {
  it('同档复用同一分辨率，放大到上限时一格仍有足够的物理像素', () => {
    expect(BASE_TILE).toBe(38)
    for (const [start, end, level] of [
      [0.22, 0.5, OVERVIEW],
      [0.50001, 1, STANDARD],
      [1.00001, 1.6, FINE],
      [1.60001, 2.2, CLOSE],
    ] as const) {
      for (const density of [1, 1.25, 1.5, 2, 2.625, 3]) {
        const q = detailFor(end, density)
        expect(q.level).toBe(level)
        expect(q).toEqual(detailFor(start, density))
        expect(q.pixels).toBeGreaterThanOrEqual(BASE_TILE * end * density)
        expect(q.pixels).toBeLessThanOrEqual(256)
      }
    }
    expect(detailFor(2.2, 2).pixels).toBe(192)
    expect(detailFor(2.2, 3).pixels).toBe(256)
  })
  it('高密度手机转屏保持清晰，平板和大屏限制像素总量', () => {
    expect(pixelRatio(390, 844, 3.5)).toBe(3)
    expect(pixelRatio(844, 390, 3)).toBe(3)
    expect(pixelRatio(1920, 1080, 1)).toBe(1)
    const d = pixelRatio(1440, 900, 2)
    expect(d).toBeGreaterThan(1.75)
    expect(d * d * 1440 * 900).toBeLessThanOrEqual(4 * 1024 ** 2 + 1)
    expect(pixelRatio(3840, 2160, 2)).toBe(1)
  })
  it('按字节淘汰最久未使用的图块，命中不会重绘', () => {
    const q = detailFor(1, 1)
    const bytes = 4 * q.pixels ** 2
    const bank = new TextureBank(bytes * 2)
    const paint = vi.fn()
    const a = bank.get('a', q, 64, paint)
    const b = bank.get('b', q, 64, paint)
    expect(bank.get('a', q, 64, paint)).toBe(a)
    bank.get('c', q, 64, paint)
    expect(paint).toHaveBeenCalledTimes(3)
    expect(bank.byteLength).toBe(bytes * 2)
    expect(a.width).toBe(q.pixels)
    expect(b.width).toBe(0)
    expect(bank.get('b', q, 64, paint)).not.toBe(b)
    expect(bank.byteLength).toBe(bytes * 2)
  })
  it('空闲时预绘高一档，切换视角后放弃过期任务', () => {
    const idle = vi.fn()
    vi.stubGlobal('requestIdleCallback', idle)
    try {
      const bank = new TextureBank(1024 ** 2)
      const paint = vi.fn()
      selectDetail(1, 1)
      bank.get('ore', detail, 64, paint)
      expect(idle).toHaveBeenCalledTimes(1)
      idle.mock.calls[0]![0]({ timeRemaining: () => 10 })
      expect(paint.mock.calls.map((c) => c[1])).toEqual([STANDARD, FINE])
      bank.get('ore', detailFor(1.5, 1), 64, paint)
      expect(paint).toHaveBeenCalledTimes(2)
      bank.get('machine', detail, 64, paint)
      selectDetail(0.4, 1)
      idle.mock.calls[1]![0]({ timeRemaining: () => 10 })
      expect(paint).toHaveBeenCalledTimes(3)
    } finally {
      vi.stubGlobal('requestIdleCallback', undefined)
    }
  })
  it('区分矿种、变体、矿脉方向与地貌，目录图标不随地图降级', () => {
    selectDetail(0.4, 1)
    const icon = buildingThumbnail('miner')
    const far = outcrop('iron_ore', 1, BIOMES[0])
    expect(outcrop('iron_ore', 1, BIOMES[0])).toBe(far)
    expect(oreSeam('coal', true, 0)).not.toBe(oreSeam('coal', false, 0))
    expect(outcrop('iron_ore', 0, BIOMES[0])).not.toBe(far)
    expect(outcrop('copper_ore', 1, BIOMES[0])).not.toBe(far)
    expect(outcrop('rock', 1, BIOMES[0])).not.toBe(outcrop('rock', 1, BIOMES[2]))
    expect(getBuildingSprite('miner').width).toBe(32)
    selectDetail(2.2, 3)
    expect(outcrop('iron_ore', 1, BIOMES[0]).width).toBe(256)
    expect(getBuildingSprite('miner').width).toBe(256)
    expect(buildingThumbnail('miner')).toBe(icon)
    expect(icon.width).toBe(128)
  })
  it('双指缩放跨档时保留最近两张地表纹理，切层和第三档不再分配新画布', () => {
    const source = document.createElement('canvas').getContext('2d')!
    const images: HTMLCanvasElement[] = []
    const ctx = new Proxy(source, {
      get(target, prop) {
        if (prop === 'drawImage') return (image: HTMLCanvasElement) => images.push(image)
        return Reflect.get(target, prop)
      },
    })
    function tile(zoom: number, underground = false) {
      selectDetail(zoom, 1)
      drawGround(ctx, 12, BIOMES[0], underground, 38, 4, 4, 4, 4)
      expect(images.at(-1)!.width).toBe(detail.pixels * 8)
      return images.at(-1)
    }
    const normal = tile(1),
      fine = tile(1.12, true)
    expect(normal).not.toBe(fine)
    expect(tile(0.98, true)).toBe(normal)
    expect(tile(1.04)).toBe(fine)
    expect(tile(0.42)).toBe(normal)
    expect(tile(1.2)).toBe(fine)
    expect(new Set(images).size).toBe(2)
  })
  it('静止及小幅平移复用画面，修改边界格同步更新四个相邻分块', () => {
    const paint = vi.fn()
    Object.assign(ui, { dpr: 1, viewW: 800, viewH: 800, tileSize: 38, terrainCacheDirty: true })
    Object.assign(cam, { zoom: 1, x: 0, y: 0 })
    selectDetail(1, 1)
    backdrop(paint)
    expect(paint).toHaveBeenCalledTimes(9)
    paint.mockClear()
    ui.terrainCacheDirty = false
    cam.x = -2.4
    backdrop(paint)
    expect(paint).not.toHaveBeenCalled()
    ui.terrainCells.add(COLS * 9 + 9)
    backdrop(paint)
    expect(paint).toHaveBeenCalledTimes(4)
    ui.terrainCells.clear()
    paint.mockClear()
    cam.x = -384
    backdrop(paint)
    expect(paint).toHaveBeenCalledTimes(3)
    paint.mockClear()
    ui.terrainCacheDirty = true
    backdrop(paint)
    expect(paint).toHaveBeenCalledTimes(9)
    // Same output scale, different zoom band (e.g. moving between monitors).
    ui.terrainCacheDirty = false
    ui.viewW = ui.viewH = 400
    ui.dpr = 2
    cam.x = -192
    cam.zoom = 0.5
    selectDetail(0.5, 2)
    paint.mockClear()
    backdrop(paint)
    expect(paint).toHaveBeenCalledTimes(9)
  })

  it('切层只查询可见分块和连接边，屏外修改在平移进入时生效', () => {
    const obstacle = vi.spyOn(grid, 'getObstacle')
    const draw = () => drawTerrain(COLS * 38, COLS * 38, 0, 0, 10, 10)
    try {
      Object.assign(cam, { zoom: 1, x: 0, y: 0 })
      Object.assign(ui, { tileSize: 38, viewW: 320, viewH: 320, dpr: 1, terrainCacheDirty: true })
      selectDetail(1, 1)
      // Camera changes can take the direct-paint path for one frame.
      draw()
      draw()
      expect(obstacle.mock.calls.length).toBeLessThan(200)
      expect(obstacle.mock.calls.some(([, x, y]) => x === 11 && y === 11)).toBe(true)
      obstacle.mockClear()
      ui.terrainCells.add(COLS * 4 + 15)
      draw()
      expect(obstacle).not.toHaveBeenCalled()
      cam.x = -384
      draw()
      expect(obstacle.mock.calls.some(([, x, y]) => x === 15 && y === 4)).toBe(true)
      obstacle.mockClear()
      ui.terrainCells.add(COLS * 4 + 15)
      draw()
      expect(obstacle.mock.calls.length).toBe(1)
      ui.terrainCacheDirty = true
      draw()
      expect(obstacle.mock.calls.length).toBeGreaterThan(1)
    } finally {
      obstacle.mockRestore()
      ui.terrainCacheDirty = true
    }
  })

  it('常用相邻高度和同层地貌分别缓存，任何局部编辑立即使旧图失效', () => {
    const paint = vi.fn()
    Object.assign(ui, { dpr: 2, tileSize: 38, viewW: 375, viewH: 667, terrainCacheDirty: true })
    Object.assign(cam, { zoom: 1, x: -140, y: -180 })
    selectDetail(1, 2)
    const show = (id: number) => backdrop(paint, true, id)
    try {
      show(-2)
      ui.terrainCacheDirty = false
      show(0)
      expect(paint).toHaveBeenCalledTimes(2)
      cam.x += 4
      show(-2)
      show(0)
      expect(paint).toHaveBeenCalledTimes(2)
      show(1)
      expect(paint).toHaveBeenCalledTimes(3)
      // The previous Z0 floor is still present. The third floor displaced Z-1.
      show(0)
      show(-2)
      expect(paint).toHaveBeenCalledTimes(4)
      ui.terrainCells.add(2 * COLS + 2)
      show(-2)
      ui.terrainCells.clear()
      show(0)
      expect(paint).toHaveBeenCalledTimes(6)
      ui.terrainCacheDirty = true
      show(0)
      expect(paint).toHaveBeenCalledTimes(7)
    } finally {
      ui.terrainCells.clear()
      ui.terrainCacheDirty = true
    }
  })
  it('加载地表时保留返回视图，横竖屏在预算内沿短边多留出一个手势', () => {
    const paint = vi.fn()
    Object.assign(ui, { dpr: 2, tileSize: 38, viewW: 375, viewH: 667, terrainCacheDirty: true })
    Object.assign(cam, { zoom: 1, x: -200, y: -200 })
    selectDetail(1, 2)
    try {
      backdrop(paint, false, 0)
      ui.terrainCacheDirty = false
      backdrop(paint, true, -2)
      cam.x += 60
      backdrop(paint, true, 0)
      expect(paint).toHaveBeenCalledTimes(2)
      Object.assign(ui, { viewW: 667, viewH: 375 })
      backdrop(paint, true, -2)
      cam.y += 60
      backdrop(paint, false, -2)
      expect(paint).toHaveBeenCalledTimes(3)
      cam.x -= 60
      backdrop(paint, false, -2)
      expect(paint.mock.calls.length).toBeGreaterThan(3)
    } finally {
      ui.terrainCacheDirty = true
    }
  })

  it('轻微缩放只在切层过渡时复用，稳定后、大幅移动或横竖屏切换回到原生尺寸', () => {
    const paint = vi.fn()
    const time = vi.spyOn(performance, 'now').mockReturnValue(100)
    const layers = new SliceViews()
    Object.assign(ui, { dpr: 2, tileSize: 38, viewW: 375, viewH: 667 })
    selectDetail(1, 2)
    try {
      expect(layers.draw(0, false, 2, 0, 0, paint)).toBe(false)
      expect(layers.draw(0, true, 2, 0, 0, paint)).toBe(true)
      expect(layers.draw(0, true, 1.99, 0, 0, paint)).toBe(true)
      expect(paint).toHaveBeenCalledTimes(1)
      time.mockReturnValue(301)
      expect(layers.draw(0, false, 1.99, 0, 0, paint)).toBe(false)
      expect(layers.draw(0, true, 2, 0, 0, paint)).toBe(true)
      expect(layers.draw(0, false, 2, -320, 0, paint)).toBe(false)
      expect(layers.draw(0, true, 2, 0, 0, paint)).toBe(true)
      Object.assign(ui, { viewW: 667, viewH: 375 })
      expect(layers.draw(0, false, 2, 0, 0, paint)).toBe(false)
      expect(layers.draw(0, true, 2, 0, 0, paint)).toBe(true)
      selectDetail(1.01, 2)
      expect(layers.draw(0, false, 2.02, 0, 0, paint)).toBe(false)
      Object.assign(ui, { viewW: 1440, viewH: 900 })
      expect(layers.draw(0, true, 2, 0, 0, paint)).toBe(false)
      expect(paint).toHaveBeenCalledTimes(4)
    } finally {
      time.mockRestore()
      layers.clear()
      ui.terrainCacheDirty = true
    }
  })

  it('短时卡顿不降档，连续两个慢窗口才降低地图像素比，暂停立即还原', () => {
    const view = new FrameDensity()
    let t = 0
    const frame = (dt: number) => view.sample((t += dt), 3, false)
    expect(frame(0)).toBe(3)
    for (let i = 0; i < 25; i++) expect(frame(40)).toBe(3)
    expect(frame(1500)).toBe(3)
    for (let i = 0; i < 25; i++) expect(frame(40)).toBe(3)
    for (let i = 0; i < 63; i++) expect(frame(16)).toBe(3)
    for (let i = 0; i < 49; i++) expect(frame(40)).toBe(3)
    expect(frame(40)).toBe(2)
    for (let i = 0; i < 400; i++) expect(frame(25)).toBe(2)
    expect(view.sample(t + 20, 3, true)).toBe(3)
  })

  it('升档需要持续流畅，再次遇到压力会延长等待，切屏后清空历史', () => {
    const view = new FrameDensity()
    let t = 0
    expect(view.sample(t, 2, false)).toBe(2)
    for (const seconds of [8, 16]) {
      for (let i = 0; i < 10; i++) view.sample((t += 200), 2, false)
      for (let i = 0; i < seconds * 63 - 1; i++) expect(view.sample((t += 16), 2, false)).toBe(1.5)
      expect(view.sample((t += 16), 2, false)).toBe(2)
    }
    for (let i = 0; i < 10; i++) view.sample((t += 200), 2, false)
    expect(view.sample((t += 20), 2, false)).toBe(1.5)
    expect(view.sample((t += 20), 3, false)).toBe(3)
    for (let i = 0; i < 100; i++) expect(view.sample((t += 50), 1, false)).toBe(1)
  })
})
