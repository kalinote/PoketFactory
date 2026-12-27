import type { BuildingId } from '@/data/buildings'
import { buildingThumbnail } from '@/rendering/sprites'
import { canvasContext } from './dom'

const paths: Record<string, string> = {
  above: 'M5 15 12 8 19 15',
  below: 'M5 9 12 16 19 9',
  layers: 'M2 8 12 3 22 8 12 13Z M2 12 12 17 22 12 M2 16 12 21 22 16',
  ghost: 'M2 7 12 2 22 7 12 12Z M2 13 6 15 M10 17 12 18 14 17 M18 15 22 13 M2 17 12 22 22 17',
  observe: 'M3 8V3H8 M16 3H21V8 M3 16V21H8 M16 21H21V16 M7 12A5 5 0 1 0 17 12A5 5 0 1 0 7 12 M11 12H13',
  pour: 'M8 3H16M10 3V9L4 18Q3 21 6 21H18Q21 21 20 18L14 9V3M8 13H16M11 17H12',
  panel: 'M4 3H20V21H4ZM7 6H8M16 18H17M8 12A4 4 0 1 0 16 12A4 4 0 1 0 8 12',
  dig: 'M16 2 22 8 19 10 14 5Z M16 8 10 14 M7 11 13 17 10 20 3 21 4 14Z',
  shape: 'M3 7 12 2 21 7V17L12 22 3 17Z M3 7 12 12 21 7 M12 12V22 M7 5 16 10V19',
  section: 'M3 5H21V19H3Z M3 12H9V16H15V9H21 M11 2V8 M11 20V22',
  coin: 'M12 2 21 7V17L12 22 3 17V7Z M12 7 16 10V14L12 17 8 14V10Z',
  power: 'M14 2 4 14H11L10 22 20 10H13Z',
  pause: 'M7 5H9V19H7Z M15 5H17V19H15Z',
  play: 'M6 4 20 12 6 20Z',
  menu: 'M3 6H21M3 12H21M3 18H21',
  close: 'M5 5 19 19M19 5 5 19',
  wind: 'M3 7H13A2.5 2.5 0 1 0 10.5 4.5M2 12H19A2.5 2.5 0 1 0 16.5 9.5M5 17H14A2.5 2.5 0 1 1 11.5 19.5',
  heat: 'M9 14V5A3 3 0 0 1 15 5V14A5 5 0 1 1 9 14M12 17V9M18 7H21M18 11H20',
  book: 'M12 6Q8 3 2 5V19Q8 17 12 20Q16 17 22 19V5Q16 3 12 6V20',
  save: 'M3 3H17L21 7V21H3ZM8 3V9H16V3M7 21V14H17V21',
  map: 'M2 6 9 3 15 6 22 3V18L15 21 9 18 2 21ZM9 3V18M15 6V21',
  audio: 'M3 9H7L12 4V20L7 15H3ZM16 9Q19 12 16 15M19 5Q25 12 19 19',
  infinite: 'M12 12C2 -3 -3 27 12 12C27 -3 22 27 12 12Z',
  grid: 'M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 14H21V21H14Z',
  trash: 'M3 6H21M9 6V3H15V6M5 6 7 21H17L19 6M10 10V17M14 10V17',
  copy: 'M8 8H21V21H8ZM4 16H3V3H16V4',
  rotate: 'M20 11A8 8 0 1 0 18 18M20 4V11H13',
}
export function glyph(name: string, size = 22) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[name] ?? ''}"/></svg>`
}
export function bindIcons() {
  document.querySelectorAll<HTMLElement>('[data-glyph]').forEach((node) => {
    node.innerHTML = glyph(node.dataset.glyph ?? '')
  })
}

// Transport tiles normally draw directly onto the world canvas.
export const buildingSymbols: Readonly<Partial<Record<BuildingId, string>>> = {
  belt: 'M2 5H22V19H2Z M6 9L9 12L6 15M13 9L16 12L13 15',
  insulated_belt: 'M2 7H22V17H2ZM7 4H17V20H7Z',
  pipe: 'M1 9H23M1 15H23M6 6V18M18 6V18',
  hp_pipe: 'M1 8H23M1 16H23M6 5V19M18 5V19M10 12H14',
  heat_pipe: 'M1 12H5L8 6L12 18L16 6L19 12H23',
  insulated_pipe: 'M1 9H23M1 15H23M6 5H18V19H6Z',
  valve: 'M3 6L21 18V6L3 18ZM12 12V3M8 3H16',
  steam_trap:
    'M2 3H12Q17 3 17 8V10H11V9H2ZM9 10H19M14 13C13 15 10.5 17 10.5 19A3.5 3.5 0 0 0 17.5 19C17.5 17 15 15 14 13Z',
  bridge: 'M2 18V7H22V18M5 18A7 7 0 1 1 19 18M2 4H22',
  packer: 'M3 7L12 3L21 7V17L12 22L3 17ZM3 7L12 12L21 7M12 12V22',
  bottler: 'M9 3H15V8L18 12V21H6V12L9 8ZM6 15H18',
  placeholder: 'M3 3H21V21H3ZM8 9A4 4 0 1 1 12 13V15M12 17V19',
}
const images = new Map<BuildingId, string>()
export function buildingIcon(id: BuildingId) {
  const path = buildingSymbols[id]
  if (path)
    return `<svg class="machine-icon ${id}" aria-hidden="true" viewBox="0 0 24 24" fill="#253137" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${path}"/></svg>`
  if (!images.has(id)) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const ctx = canvasContext(canvas)
    ctx.scale(canvas.width / 80, canvas.height / 80)
    ctx.drawImage(buildingThumbnail(id), 0, 0, 80, 80)
    if (id === 'terminal') {
      ctx.fillStyle = '#ffd578'
      ctx.fill(new Path2D('M46 20L25 43H38L34 60L55 36H42Z'))
    }
    if (id === 'miner') {
      ctx.strokeStyle = '#83e7ef'
      ctx.lineWidth = 5
      for (let i = 0; i < 4; i++) {
        ctx.translate(40, 40)
        ctx.rotate(Math.PI / 2)
        ctx.translate(-40, -40)
        ctx.stroke(new Path2D('M45 25L53 34L47 41'))
      }
    }
    images.set(id, canvas.toDataURL())
  }
  return `<img class="machine-icon" alt="" src="${images.get(id)}">`
}
