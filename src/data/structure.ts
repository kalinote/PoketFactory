import { areaFactor, type WorldScale } from './scale'
import type { Fitting, Panel, Plate } from '@/core/types/space'
import { SUBSTANCES } from './substances'

function metal(key: 'fe' | 'cu', name: string, price: number, color: string) {
  const s = SUBSTANCES[key]
  return {
    name,
    price,
    color,
    capacity: (50 * s.density.solid * s.cp.solid) / s.molarMass,
    conductance: 520 * s.solidProps.conductivity,
  }
}

export const plates: Record<Plate, ReturnType<typeof metal>> = {
  iron: metal('fe', '铁板', 2, '#a4b8ce'),
  copper: metal('cu', '铜板', 3, '#ef955c'),
  insulated: { name: '隔热板', price: 3, color: '#e8cf92', capacity: 120, conductance: 0.24 },
}
// Reference plate is a full side face. Price remains per crafted piece.
export function plateCapacity(scale: WorldScale, panel: Panel) {
  return plates[panel.material].capacity * panel.thickness * areaFactor({ scale }, panel.dir)
}

export function plateConductance(scale: WorldScale, panel: Panel) {
  return (plates[panel.material].conductance * areaFactor({ scale }, panel.dir)) / panel.thickness
}

export const fittings: Record<Fitting, { name: string; price: number; hint: string }> = {
  charge: {
    name: '穿板料口',
    price: 3,
    hint: '从料床侧墙安装。外侧传送带指向墙内进料，背向墙外取整件。下方需封底。',
  },
  riser: {
    name: '升气孔板',
    price: 4,
    hint: '装在层间。液位低于管口时留住液体并通气，淹没后需压差鼓泡，液体可向下溢流',
  },
  spill: {
    name: '降液口',
    price: 3,
    hint: '超过堰高才排液。侧面向外一格再向下，需留空井。底面直落，背压过高会停流',
  },
  diffuser: { name: '多孔板', price: 3, hint: '小孔增加阻力。气压克服液柱后，气泡增加接触面积' },
  sieve: { name: '滤网', price: 3, hint: '拦截不小于网孔的颗粒。溶解物随液通过，反向加压可冲洗' },
  baffle: { name: '导流板', price: 1, hint: '用留缝控制流路与溢流高度，允许双向通行' },
  wall: { name: '封板', price: 0, hint: '隔开气液，热量经板材传递' },
  valve: { name: '开孔阀', price: 2, hint: '两侧直接连通。浸水部分过液，露出部分通气，可手调或自动开闸' },
  tap: { name: '双向液口', price: 2, hint: '池内向外接管，压高侧送液。可回流，露出液面时停止取液' },
  inlet: { name: '进料口', price: 2, hint: '从面外的管道向所选格注液或进气' },
  outlet: { name: '出料口', price: 2, hint: '从所选格取样，接面外的管道或轮机' },
  pipe: { name: '穿板管', price: 2, hint: '在管道之间接通。竖管用上、下表面，墙外不漏气' },
  heat: { name: '导热接头', price: 2, hint: '将面外的热源接到内侧，或连接上下导热管' },
}
export const faceNames = ['北', '东', '南', '西', '顶', '底'] as const
export const formatLevel = (n: number) => 'Z' + (n > 0 ? '+' : '') + n
export function panelPrice(material: Plate, fitting: Fitting, thickness: number) {
  return Math.ceil(plates[material].price * thickness) + fittings[fitting].price
}
