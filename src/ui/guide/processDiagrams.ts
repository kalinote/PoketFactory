import type { ProcessGoal } from '@/core/types/engineering'

type Process = Exclude<ProcessGoal, 'first'>
const steam = '#ffce77',
  water = '#78e4ff',
  mint = '#80f4c6',
  heat = '#ff9762',
  alarm = '#ff897f'
const shell = '#183646',
  steel = '#7592a2'

export const sectionNotes: Record<Process, string> = {
  filter: '大颗粒留在滤网上游，清液穿网流出。底部供气经多孔板进入液体。',
  convert: '蒸气绕过导流板下缘，掠过受热的碳料床，产气从右上方排出。',
  purify: '蒸气从高缝进入升气仓。冷凝液从两侧降液口分流，左侧回到接触仓，右侧落入接收罐。',
  guard: '虚线表示控制信号。温度或压力任一超限，联锁就会切断底部热桥。',
}

// A cutaway and a text-free shelf thumbnail share the same geometry.
export function processDiagram(kind: Process, mini = false) {
  let svg = '<svg viewBox="0 0 320 212" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
  function rect(x: number, y: number, w: number, h: number, c: string) {
    svg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`
  }
  function line(d: string, c: string, width = 2, dashed = false) {
    svg += `<path d="${d}" stroke="${c}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" fill="none" ${dashed ? 'stroke-dasharray="4 5"' : ''}/>`
  }
  function dot(x: number, y: number, r: number, c: string, fill = 'none') {
    svg += `<circle cx="${x}" cy="${y}" r="${r}" stroke="${c}" stroke-width="1.6" fill="${fill}"/>`
  }
  function label(x: number, y: number, text: string, c = '#ecf5f3') {
    if (!mini)
      svg += `<text x="${x}" y="${y}" text-anchor="middle" font-size="15" font-weight="600" fill="${c}" stroke="#102431" stroke-width="3" paint-order="stroke">${text}</text>`
  }
  function wall(d: string) {
    line(d, '#0c1c27', 9)
    line(d, steel, 6)
    line(d, '#b4cdd4', 1)
  }
  function liquid(x: number, y: number, w: number, h: number, c = water) {
    rect(x, y, w, h, c === mint ? '#19645e' : '#1e6280')
    rect(x, y, w, 2, c)
    for (let i = x + 5; i < x + w - 12; i += 23) rect(i, y + 6, 10, 1, '#80dee480')
  }
  function pipe(d: string, c: string) {
    line(d, steel, 12)
    line(d, '#0b2130', 8)
    line(d, c, 3)
  }
  function ports(x: number, y: number, count: number) {
    for (let i = 0; i < count; i++) rect(x + i * 10, y - 4, 6, 8, steel)
  }
  function heater(x: number, y: number, active = true) {
    rect(x - 29, y - 4, 58, 9, '#cc7149')
    rect(x - 26, y - 2, 52, 4, steam)
    if (active) for (const dx of [-16, 0, 16]) line(`M${x + dx} ${y + 20}v-10m-4 4l4 -4 4 4`, heat, 2.5)
  }

  if (kind === 'purify') {
    // Front plane of the playable column (scripts/column.ts), omitting the rear drain.
    rect(40, 28, 240, 104, shell)
    rect(40, 132, 80, 52, '#503831')
    liquid(40, 158, 80, 26)
    liquid(40, 112, 80, 20, mint)
    liquid(120, 60, 80, 20)
    liquid(200, 111, 80, 21)
    wall('M40 184V28H280V132H120V184H40 M120 28V54 M200 28V54 M120 80V69 M200 69V132 M120 100V132')
    ports(40, 132, 8)
    ports(120, 80, 8)
    heater(80, 184)
    rect(121, 24, 78, 8, '#358eb1')
    line('M125 27H195', water, 3)
    for (const x of [136, 160, 184]) line(`M${x} 37q-7 11 0 11t0 -11`, water, 2)
    line('M106 152V91H175V65m-5 6l5 -6 5 6M101 111l5 -6 5 6M139 86l6 5 -6 5', steam, 3)
    line('M155 62H62V103m-5 -6l5 6 5 -6', mint, 3)
    line('M187 62H258V103m-5 -6l5 6 5 -6', water, 3)
    for (const [i, z] of ['Z+2', 'Z+1', 'Z0'].entries()) label(18, 60 + i * 52, z, steam)
    label(160, 17, '冷凝面', water)
    label(80, 51, '回流', mint)
    label(240, 51, '采出', water)
    label(73, 126, '接触仓')
    label(160, 119, '升气仓', steam)
    label(240, 126, '接收罐')
    label(80, 176, '釜液')
    label(160, 202, '釜底加热', heat)
    line('M113 132L130 149H152L162 159H177', steel, 1.5)
    label(205, 164, '多孔板', steam)
  } else if (kind === 'filter') {
    rect(45, 36, 230, 122, shell)
    liquid(45, 59, 89, 99)
    liquid(134, 71, 141, 87, mint)
    rect(184, 158, 73, 23, shell)
    wall('M45 74V36H275V112M45 93V158H275V132 M184 159V181H257V159')
    pipe('M13 84H45', water)
    pipe('M275 122H307', mint)
    pipe('M221 199V181', steam)
    wall('M134 36V56 M134 146V158')
    for (let y = 56; y < 146; y += 9) line(`M128 ${y}l12 9m0 -9l-12 9`, '#d0e2e1', 1.6)
    for (const [x, y] of [
      [65, 113],
      [84, 78],
      [99, 141],
      [118, 128],
      [119, 113],
      [116, 76],
      [120, 144],
    ] as const) {
      line(`M${x} ${y - 4}l4 4 -4 4 -4 -4z`, steam, 3)
    }
    wall('M172 158V85')
    ports(184, 158, 8)
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++)
        dot(196 + i * 15 + (j % 2) * 4, 144 - j * 21 - (i % 2) * 5, 2 + ((i + j) % 3), water)
    line('M49 84H58L69 98H151L167 71H187L240 122H302m-6 -5l6 5 -6 5M145 93l6 5 -6 5', mint, 3)
    line('M221 177v-11m-4 4l4 -4 4 4', steam, 2.5)
    label(31, 66, '进液', water)
    label(134, 21, '滤网')
    line('M134 26V49', '#c9dede', 1.5)
    label(225, 59, '鼓泡', water)
    label(297, 104, '清液', mint)
    label(78, 139, '截留', steam)
    line('M172 163v11h-10', steel)
    label(127, 179, '导流板')
    line('M253 158l16 17', steel)
    label(287, 192, '多孔板')
    label(194, 205, '供气', steam)
  } else if (kind === 'convert') {
    rect(53, 39, 214, 121, shell)
    rect(53, 121, 214, 39, '#503831')
    wall('M53 61V39H267V61 M267 79V160H53V138 M53 116V79 M124 39V94')
    pipe('M14 70H53', steam)
    pipe('M267 70H306', mint)
    rect(9, 125, 62, 15, '#47667b')
    for (let x = 17; x < 71; x += 12) dot(x, 133, 4, '#89a2af', '#19252f')
    rect(48, 114, 10, 26, '#a0bbbe')
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 10; j++) {
        if (i === 2 && (j === 0 || j > 7)) continue
        const x = 74 + j * 18 + (i % 2) * 7,
          y = 152 - i * 11
        svg += `<path d="M${x - 8} ${y}l5 -7 9 2 2 7 -9 4z" fill="#17232e" stroke="#8797a5" stroke-width="1.5"/>`
      }
    line('M12 121H64m-6 -5l6 5 -6 5', water, 3)
    line('M53 70H84Q98 70 98 84V95Q98 109 112 109H157m-6 -5l6 5 -6 5', steam, 3)
    line('M168 109H206Q225 109 225 90V82Q225 70 237 70H301m-6 -5l6 5 -6 5', mint, 3)
    heater(160, 160)
    label(29, 52, '蒸气', steam)
    label(291, 52, '产气', mint)
    label(29, 106, '进料', water)
    label(124, 22, '导流板')
    label(180, 76, '反应仓')
    label(160, 147, '碳料床')
    label(160, 201, '导热接头', heat)
  } else {
    rect(86, 37, 148, 109, shell)
    liquid(86, 99, 148, 47)
    wall('M86 146V37H234V146H86')
    heater(160, 146, false)
    for (const x of [113, 207]) {
      const temp = x === 113
      const c = temp ? steam : water
      const end = temp ? 120 : 80
      line(`M${x} 35V${end}`, steel, 6)
      line(`M${x} 35V${end}`, c, 2)
      dot(x, end, 5, c, '#102431')
      rect(x - 7, 30, 14, 14, c)
      label(x, 19, temp ? '温度' : '压力', c)
    }
    // Both probes are logical inputs, not pipes or additional buildings.
    line('M113 37H39V188H142 M207 37H281V188H178', alarm, 2.6, true)
    line('M34 122l5 6 5 -6M276 122l5 6 5 -6', alarm, 2.5)
    dot(160, 188, 17, alarm, '#522f32')
    label(160, 193, '或')
    line('M160 171V159m-4 4l4 -4 4 4', alarm, 2.5)
    rect(148, 134, 24, 24, '#552827')
    line('M153 139l14 14m0 -14l-14 14', alarm, 3)
    label(39, 84, '超温', alarm)
    label(281, 84, '超压', alarm)
    label(160, 79, '气室')
    label(160, 127, '釜液')
    label(103, 175, '保护锁定', alarm)
    label(218, 175, '切断热桥', heat)
  }
  return svg + '</svg>'
}
