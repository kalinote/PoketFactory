import type { Project } from '@/core/types/engineering'
import { pressureStages } from '@/data/components'
import { GATE_KW } from '@/data/balance'

export const waterworks = [
  [
    '水库与溢洪道',
    '蓄水 · 自动泄洪',
    '水从最低的连通缺口溢出。上游涨水前，先给它留一条绕开厂区的路。',
    '在河边挖一条低于正常水面的支渠，留一格隔断。挖出下游出口，点河道看剖面。',
    '用填充或围墙抬高岸顶，只留一格较低的溢洪口。点剖面的金色标记读池面、下游液位和漫顶余量。',
    '需要调流时，点墙边 → 开孔 → 参数 → 开孔阀。侧墙选中心高 50 cm、开口高 100 cm。点闸门拖动开度，底部先过液，上部通气。',
    '也可接自动控制。在同层接输电端，选上游池底的探头液深。按岸顶设高启低停，失效开度按下游承受能力选择。自动驱动占用 ' +
      GATE_KW * 1000 +
      ' W，手动闸门和缺口无需供电。',
    '先记录来量，再挖通隔断加大进水。若水漫向厂区，比较进、出流量，拓宽泄流口或降低尾水。',
  ],
  [
    '水塔供液',
    '用落差替代持续泵送',
    '顶部补气通畅，液面越高，低位取液口的静压越大。两端也可改用同一条双向管均压。',
    '用底板和围墙围出三层高的敞口池。点最低层侧墙 → 开孔 → 参数，选双向液口，孔高设在底部。',
    '面板朝外，接低压管道通到低池侧壁。低池设双向液口或进料口，进料口只收不送。管线穿过隔板时用穿板管。',
    '用河水泵向高池独立进料口补水。关下游阀并量压，常温水 3 m 落差约有 0.294 bar。停泵后开阀，观察低池净流入。',
    '停流先看取液口是否露出、低池是否已满。高池封顶后要留通气孔，否则负压可能抵消落差。',
  ],
  [
    '虹吸过墙',
    '灌注 · 排气 · 停泵续流',
    '液体必须先越过高点并充满整条管线。停泵后，较低的接收液面才能维持自流。',
    '在上游低位装出料口，下游低位装进料口。用低压管搭倒 U 形，跨过一层高的墙，支架或穿板管支撑两侧竖管。',
    '把已接河水的液体泵接到上升段侧支路。高点若积气，接排气口，开泵排到管内没有滞留气体。确认下降段也灌满。',
    '先拆高点排气口或封住通往它的管口，再点液体泵 → 设备参数 → 手动停机。点管段查流量和最高点压力。重新开放负压高点的通气口可观察断流。',
    '积气后要重新开泵排气、封口再停。高点过热或绝压太低时，降低管顶或先冷却。尾水高过上游时，重新灌注也不能持续供水。',
  ],
  [
    '锅炉自动补水',
    '跨层液位 · 稳定供汽',
    '用锅炉底部探头控制进水。液位低时补水，高时停止，给蒸汽留空间。',
    '按「蒸汽锅炉」搭好内腔与独立泄压口。低位进料口接液体泵和管道阀，高位出料口接带负载的气轮发电机。',
    '点泵或管道阀 → 设备参数 → 自动控制 → 选取测点。用高度菜单切到锅炉底层，点内腔，选空间的探头液深。',
    '选低启高停。单格底面的米制小炉可先试 0.007 m 启、0.010 m 停，进料口开度约 1.2%。泵和阀可各自绑定同一点。其他尺寸按蒸发量和缓冲调整。',
    '观察稳定供汽后，关进料口 10 秒再开。追踪时给正常水位留出波动余量。投料前和断水时先检查水位，避免干烧。',
    '出汽不稳先检查进料是否过快、气口是否浸没，再看热量和尾汽背压。失电时不要依赖主动补水。',
  ],
  [
    '小水电',
    '水轮 · 尾水 · 净功率',
    '水轮消耗真实压差。只有持续过流且电网有负载，才有可用输出。',
    '准备有落差的高池和低池。高池低位开双向液口，接低压管道，从背面送入「全部 → 电力 → 水轮发电机」。',
    '正面接低压管通向低池进料口，也可直接面向可容纳液体的下游空格。给两池留通气口。',
    '整条管路充液后自动按低水头过流。接同层输电端和负载，检查实际用电。水轮最多 ' +
      pressureStages.hydro_turbine.maxLiquid +
      ' L/s，1 m 落差时可观察瓦级输出。',
    '关出路或抬高尾水，看转速和功率下降。若另有泵把水抬回高池，追踪时选上回水泵并扣除耗电。闭环循环不能免费发电。',
  ],
] as const

export const tracking: Partial<Record<number, Project>> = {
  0: 'intake',
  8: 'flood',
  9: 'gravity',
  10: 'gravity',
  11: 'boiler',
  12: 'wheel',
}

// These cutaways contain no world coordinates or construction commands.
export function waterDiagram(index: number, mini: boolean) {
  let svg = '<svg viewBox="0 0 320 174" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">'
  const water = '#68d6f8',
    power = '#ffd180',
    green = '#88f0bc',
    slate = '#587787'
  function rect(x: number, y: number, width: number, height: number, color: string) {
    svg +=
      '<rect x="' + x + '" y="' + y + '" width="' + width + '" height="' + height + '" fill="' + color + '"/>'
  }
  function path(d: string, color: string, width = 2, dashed = false) {
    svg +=
      '<path d="' +
      d +
      '" fill="none" stroke="' +
      color +
      '" stroke-width="' +
      width +
      '" stroke-linejoin="round" ' +
      (dashed ? 'stroke-dasharray="4 4"' : '') +
      '/>'
  }
  function label(x: number, y: number, text: string, color = water) {
    if (!mini)
      svg +=
        '<text x="' +
        x +
        '" y="' +
        y +
        '" font-size="12" font-weight="bold" text-anchor="middle" fill="' +
        color +
        '">' +
        text +
        '</text>'
  }
  function tank(x: number, width: number, level: number, top = 41) {
    rect(x, level, width, 138 - level, '#175577')
    rect(x, level, width, 3, water)
    path('M' + x + ' ' + top + 'V139h' + width + 'V' + top, slate, 8)
    for (let i = top; i < 139; i += 20) rect(x - 4, i, 8, 2, '#162731')
  }
  function pipe(d: string, c = water) {
    path(d, '#7694a1', 12)
    path(d, '#0d2838', 8)
    path(d, c, 3)
  }
  function arrow(x: number, y: number, c = green) {
    path('M' + (x - 5) + ' ' + (y - 5) + 'l6 5 -6 5', c, 3)
  }
  if (index === 8) {
    rect(8, 89, 300, 52, '#845736')
    rect(9, 50, 123, 85, '#246c8a')
    rect(9, 49, 123, 2, water)
    rect(169, 112, 139, 23, '#246c8a')
    rect(169, 110, 139, 2, water)
    rect(132, 60, 37, 75, '#ab794d')
    rect(132, 58, 37, 4, power)
    path('M55 45H148Q201 45 208 109', water, 4)
    arrow(102, 45)
    path('M200 102l9 8 5-11', water)
    rect(130, 106, 41, 15, '#17384a')
    path('M87 114H213', green, 3)
    arrow(179, 114)
    rect(145, 76, 10, 34, '#bfb890')
    label(62, 27, '上游液面')
    label(155, 27, '最低堰口', power)
    label(262, 98, '尾水')
    label(152, 161, '开闸可提前泄流', green)
  } else if (index === 11) {
    tank(131, 92, 103)
    rect(127, 37, 100, 8, slate)
    pipe('M183 42V20H263', power)
    arrow(250, 20, power)
    pipe('M17 120H151')
    rect(47, 109, 24, 22, '#237e9b')
    arrow(63, 120)
    rect(153, 125, 10, 9, green)
    path('M158 126V61H59V109', green, 2, true)
    for (const x of [148, 176, 204]) path('M' + x + ' 165v-15l-4 6m4-6 4 6', power, 3)
    label(60, 98, '补水泵')
    label(71, 52, '低启高停', green)
    label(177, 90, '液深测点', green)
    label(276, 42, '带载出汽', power)
    label(258, 158, '供热', power)
  } else {
    const crest = index === 10
    tank(22, 78, crest ? 79 : 46, crest ? 61 : 31)
    tank(219, 78, 111, 92)
    if (crest) {
      pipe('M82 119H128V40H194V119H244')
      path('M161 36V12', power, 3, true)
      rect(147, 33, 27, 5, power)
      pipe('M128 132V95')
      rect(115, 125, 26, 21, '#267d97')
      path('M128 139v-11l-5 5m5-5 5 5', green)
      arrow(180, 40)
      label(216, 19, '排气后封口', power)
      label(129, 163, '灌注支路', green)
      label(58, 65, '上游')
    } else {
      pipe('M82 119H245')
      path('M86 48H200V109H286', water, 1.5, true)
      label(74, 20, '高位敞口')
      label(151, 74, '可用落差', green)
      if (index === 12) {
        svg += '<circle cx="157" cy="119" r="19" fill="#193240" stroke="' + power + '" stroke-width="3"/>'
        for (let i = 0; i < 6; i++)
          svg +=
            '<path d="M157 119l8 -12h-6Z" fill="' + water + '" transform="rotate(' + i * 60 + ' 157 119)"/>'
        label(153, 162, '带载取功', power)
      } else label(150, 157, '低位取液 · 管道送出', green)
      arrow(122, 119)
    }
    arrow(234, 119)
    label(262, 83, '低池')
  }
  return svg + '</svg>'
}
