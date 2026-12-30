import { selectProject } from '../processProjects'
import { selectConstruction, showSection } from '../space/workshop'
import { PROCESS_GOALS } from '@/core/types/engineering'
import { CELL_L, TILE_M, LEVEL_M } from '@/data/scale'
import { STEAM_TRAP_RATE_LS } from '@/data/balance'
import { element } from '../dom'
import { waterworks, waterDiagram, tracking } from './waterworks'
import { projects } from '@/progression/engineering'
import { chooseStudy } from '../projects'

// The diagrams are explanatory only. A tracker requests explicit
// measurement points after the book is closed and cannot place anything.
const guides = [
  [
    '蓄水池',
    '挖坑与引水',
    '水位低于渠底时，水会留在池中。',
    '从「全部 → 地形改造」选挖掘，调到两层，框出池底。',
    '先留一格河岸。水下挖掘会加深池底，填充会把液体向上挤。',
    '把挖掘调回一层，挖通进水沟，观察水线变化。',
    '进水太少时，先看河水是否高于渠底，再检查沟里有没有隔板。',
  ],
  [
    '密闭储罐',
    '加压与排气',
    '液体进入密闭空间后，剩余气体会被压缩。',
    '从「全部 → 建筑」选底板铺底，再用围墙圈出四壁。',
    '在低处安装进液口，在高处留排气阀。',
    '封顶，少量注液，对比开阀和关阀时的气压。',
    '气压始终不变时，检查顶盖和接缝。开盖前先停泵泄压。',
  ],
  [
    '蒸汽锅炉',
    '冷态启动与带载',
    '底部受热，水变成蒸汽。蒸汽从高处引出，靠压差推动气轮机。',
    '围出内腔，底部用导热板，侧壁和顶盖用隔热板。',
    '低处接进水管，高处留蒸汽出口，另装独立泄压阀。',
    '先加水，留出气相空间。确认排汽通畅后，从底部供热。',
    '等出汽稳定再接负载。功率下降时，查看水位、供热和尾汽背压。',
  ],
  [
    '分层取料',
    '高低双口',
    '不同液层可从不同高度的开口分别取出。',
    '在同一侧墙上预留高、低两个接口。',
    '加入能够稳定分层的两种液体，静置。',
    '让两个接口分别落在不同液层内，再小流量取料。',
    '液面下降时上口可能吸空，界面移动也会改变出料成分。',
  ],
  [
    '蒸馏与冷凝',
    '加热与冷却',
    '较易挥发的组分优先进入蒸气，冷却后形成馏出液。',
    '给原液容器留出气相空间，底部接热源。',
    '从顶部引出蒸气，接入冷却支路。',
    '把冷凝液导入单独的收集容器。',
    '检查蒸气通道和冷端温度，对比原液与收集液的成分。',
  ],
  [
    '铸造与疏通',
    '熔体输送与凝固',
    '把熔体保持到模口，再在需要成型的地方散热。',
    '用导热面给熔体容器供热。',
    '缩短输送距离，在易冷却的管段保温。',
    '熔体进入模具后，降低温度让它凝固。',
    '若管内堵塞，先检查固相存量，再对堵点局部加热。',
  ],
  [
    '蒸发结晶',
    '浓缩与析出',
    '溶剂减少，溶液达到饱和后可析出晶体。',
    '选择含可析出溶质的溶液。',
    '保持顶部排气，给底部缓慢供热。',
    '观察液面降低与底部沉积，保留取料通道。',
    '未见晶体时，核对溶液成分与饱和度，检查蒸气能否排出。',
  ],
  [
    '跨坑与贴底',
    '支架、排放与换热',
    '同一个水池可以有两条管线。上面一条跨过水面，下面一条借池水冷却热料。',
    '选低压管道，用「自动支架」从一岸拖到对岸。宽 3 格以内可直接跨过，宽 7 格时中间补一根。',
    '在岸边或柱顶接排液口，箭头对准池内空格。悬挑最多 4 步，排口也算一步。两根支架中心最多相隔 7 步。',
    '换到旁边一排，切为「贴底铺设」。坑内同高台阶间的空隙小于 4 格时，管道会平跨过去。',
    '在剖面里点选管段看高度，再到设备参数查看浸没和热流。若要运货，液底用隧道传送带，每走一格最多升降一层。',
    `抽水上坡每升一层约少 0.10 bar。先查供电、最高点压力和排口背压。排液口最多通过 ${STEAM_TRAP_RATE_LS} L/s。`,
  ],
  ...waterworks,
] as const

function diagram(i: number, mini = false) {
  if (i >= 8) return waterDiagram(i, mini)
  const heat = [2, 4, 5, 6].includes(i),
    open = i === 0 || i === 6,
    ink = '#b6ccce',
    sky = '#90e8ff',
    gold = '#ffc16a',
    mint = '#86edc3'
  let s = `<svg aria-hidden="true" viewBox="${mini ? '57 14 203 159' : '0 0 320 180'}" xmlns="http://www.w3.org/2000/svg">`
  function box(x: number, y: number, w: number, h: number, c: string) {
    s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`
  }
  function l(d: string, c: string, w = 2, end = false) {
    s += `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" ${end ? 'stroke-dasharray="4 4"' : ''}/>`
  }
  function t(x: number, y: number, a: string, c = ink) {
    if (!mini)
      s += `<text font-size="12" x="${x}" y="${y}" fill="${c}" font-weight="600" text-anchor="middle">${a}</text>`
  }
  function pipe(d: string, c: string) {
    l(d, '#638196', 12)
    l(d, '#0c2639', 8)
    l(d, c, 2.5)
  }
  if (i === 7) {
    // Separate parallel runs projected into one cut, with a free jet.
    box(22, 62, 276, 91, '#79553d')
    box(70, 62, 180, 73, '#112531')
    box(70, 93, 180, 42, '#1b6183')
    box(70, 92, 180, 2, sky)
    for (let y = 57; y < 130; y += 14) l(`M153 ${y} l14 14 M167 ${y} l-14 14`, '#aa8049', 1.5)
    for (const x of [152, 167]) box(x, 56, 2, 80, gold)
    box(147, 54, 26, 5, gold)
    box(146, 131, 28, 5, gold)
    pipe('M36 51 H284', mint)
    pipe('M36 72 H63 L86 95 V122 H234 V95 L257 72 H284', sky)
    box(77, 43, 17, 16, '#157394')
    l('M86 61 v26', sky, 3, true)
    l('M81 80 l5 7 l5 -7', sky)
    l('M134 82 H151', gold, 1.5)
    t(85, 31, '排液口', sky)
    t(199, 31, '自动支架', mint)
    t(116, 86, '支架', gold)
    t(160, 170, '另一排 · 贴底换热', sky)
    return s + '</svg>'
  }
  box(94, 40, 130, 98, '#1a3849')
  box(97, 83, 125, 50, i === 5 ? '#cb5925' : '#206b88')
  box(97, 81, 125, 3, i === 5 ? gold : sky)
  if (i === 3) {
    box(98, 69, 123, 34, '#be8543')
    box(98, 69, 123, 3, gold)
  }
  if (i === 6 || i === 5)
    for (let a = 0; a < 12; a++) {
      const y = 113 + ((a * 7) % 13)
      box(99 + a * 10, y, 10, 133 - y, i === 5 ? '#8f5840' : '#99c9da')
    }
  for (const a of [85, 224])
    for (let j = 0; j < 4; j++) {
      box(a, 34 + j * 26, 12, 24, open ? '#a77a4b' : '#8ba0a5')
      box(a + 3, 37 + j * 26, 6, 18, open ? '#64482d' : '#486370')
    }
  for (let a = 0; a < 5; a++)
    for (const y of open ? [136] : [28, 136]) {
      box(85 + 31 * a, y, 29, 10, y === 136 && heat ? '#c27b47' : open ? '#73523c' : '#93a4ab')
      box(87 + 31 * a, y + 2, 25, 3, y === 136 && heat ? '#ffbe78' : open ? '#b58450' : '#455f71')
    }
  if (i === 0) {
    box(44, 41, 54, 16, '#48acc5')
    box(45, 40, 53, 2, sky)
    l('M49 49H108V70l-5-5m5 5 5-5', mint)
    t(48, 29, '进水沟', sky)
    t(159, 111, '蓄水区', sky)
    t(275, 62, '坑壁')
    l('M241 72l12-14h5', ink, 1.5)
    t(160, 166, '坑底')
  }
  if (i === 1 || i === 2 || i === 3) {
    pipe('M38 111H113', sky)
    l(i === 3 ? 'M46 106l-7 5 7 5' : 'M105 106l7 5-7 5', sky)
    t(48, 97, i === 3 ? '低位取料' : '进水', sky)
    if (i !== 3) {
      pipe('M117 46V12', gold)
      box(106, 14, 22, 7, '#d9874a')
      box(109, 9, 16, 4, gold)
      t(66, 17, i === 1 ? '排气阀' : '泄压阀', gold)
      l('M89 14H102', gold, 1)
    }
  }
  if (i === 2 || i === 4) {
    pipe('M202 48V14H275', mint)
    l('M265 9l8 5-8 5', mint)
    t(281, 33, i === 4 ? '去冷凝端' : '去气轮机', mint)
  }
  if (i === 3) {
    pipe('M209 85H279', gold)
    l('M271 80l7 5-7 5', gold)
    t(275, 72, '高位取料', gold)
    t(159, 93, '上层', gold)
    t(159, 125, '下层', sky)
  }
  if (i === 5) {
    pipe('M209 110H276V131', gold)
    t(274, 98, '去模具', gold)
    t(160, 96, '熔体', gold)
  }
  if (i === 6) {
    t(161, 103, '浓溶液', sky)
    t(280, 124, '结晶', mint)
    l('M208 127L259 121', mint)
  }
  if (heat) {
    for (const x of [123, 149, 175, 201]) l(`M${x} 170v-17l-5 6m5-6 5 6`, gold, 3)
    t(54, 161, '热量', gold)
    if (i !== 5) for (const x of [133, 156, 179]) l(`M${x} 74q9-8 0-14t1-13`, mint, 2, true)
    if (i === 2) {
      t(161, 109, '液态水', sky)
      l('M185 61H252', mint, 1)
      t(273, 65, '蒸汽', mint)
      l('M212 140l28 18h12', gold, 1)
      t(278, 162, '导热板', gold)
    }
  }
  if (i === 1) {
    t(159, 61, '压缩气体', mint)
    t(159, 110, '液体', sky)
    t(161, 165, '密封底板')
  }
  return s + '</svg>'
}

function processDiagram(kind: 'filter' | 'purify' | 'convert') {
  const layers =
    kind === 'purify'
      ? [
          ['热源', '釜液', '加热'],
          ['升气', '接触仓', '回液井'],
          ['回流', '冷凝面', '采出'],
        ]
      : kind === 'convert'
        ? [
            ['料带', '料床', '热桥'],
            ['蒸气', '导流板', '产气'],
          ]
        : [['上游', '滤网', '清液']]
  const block = (row: string[], z: number) =>
    '<div class="plant-row"><b>Z+' +
    z +
    '</b>' +
    row.map((key, i) => '<span>' + key + (i < 2 ? ' ›' : '') + '</span>').join('') +
    '</div>'
  return (
    '<div class="process-diagram"><small>俯视 · 逐层查看</small>' +
    layers
      .map((row, i) => block(row, i))
      .reverse()
      .join('') +
    '<small>可换用不同板材调节换热。图示只说明连接关系。</small><div class="link-strip"><button data-site="rim">选围墙</button><button data-project="' +
    kind +
    '">追踪工程</button><button data-slice>看现场剖面</button></div></div>'
  )
}

export function bindStructureBook() {
  const book = element('structureBook', 'dialog')
  const header = element('structureTitle'),
    body = element('structureContent')
  const back = element('structureBack', 'button'),
    mark = element('structureMark')
  let last = 0,
    scroll = 0
  function index() {
    header.textContent = '指南'
    back.hidden = true
    mark.hidden = false
    body.innerHTML =
      '<h2>结构建议</h2><p>米制世界每格 ' +
      TILE_M +
      ' × ' +
      TILE_M +
      ' m，每层高 ' +
      LEVEL_M +
      ' m。挖空一格可装 ' +
      CELL_L.toLocaleString('zh-CN') +
      ' L。旧厂按检查中的格容计算。</p>' +
      '<details><summary>分仓、筛分与鼓泡</summary>' +
      processDiagram('filter') +
      '<p>从「全部 → 建筑」筑墙或铺板，点选两仓之间的面，在「开孔」的参数里选用途。点回板面可查看净开口和流向。</p>' +
      '<p>导流板留高缝可蓄液，留低缝可排液。两端交错留缝，液体就要绕行。反压会让它倒流。</p>' +
      '<p>让可析晶的浓溶液冷却析出颗粒，再用来流卷起沉积。滤网拦下大于或等于孔径的颗粒，溶解物随液体通过。堵住时从下游反向送液，给上游留出回收空间。输送颗粒要用连续充液且有接收端的管路，其他接口会留下颗粒。</p>' +
      '<p>把多孔板开在液面下，从另一侧供气。气压克服液柱后才会鼓泡，记得留出气体能到达的上部空间。</p></details>' +
      '<details><summary>空间反应与料床</summary>' +
      processDiagram('convert') +
      '<p>用底板、侧墙和顶盖围出接触仓。从仓内点侧墙，选「开孔 → 穿板料口」。外侧传送带朝墙送入煤炭，朝外取走整件。余料留在床内。</p>' +
      '<p>另开进料口接蒸气管，出料口接空管。从底板的导热接头持续供热。蒸气和露出的碳都达到 800 °C 后，气化会吸热，生成氢气和一氧化碳。用导流板让蒸气先经过料床。料面被液体覆盖时先排液。</p>' +
      '<p>让一氧化碳和蒸气在下游相遇，350 °C 起可发生水煤气变换。露出铁料可加速。700 °C 以上富含产物时可逆转。打开「检查 → 空间反应」计量本格，对比改道前后的转化率和流出量。</p></details>' +
      '<details><summary>多级蒸馏与回流</summary>' +
      processDiagram('purify') +
      '<p>先围好釜和上方接触仓。给混合液留出气室，釜底接热源。点层间板开孔，用多孔板鼓泡，或用升气孔板留住一层液体。液面淹没管口时，气压要能顶开液柱。</p>' +
      '<p>将蒸气从高缝引到旁边，再向上接冷壁。集液格一侧开降液口去独立接收罐，另一侧降液口回到接触仓。侧口先横移一格再下降一层，外侧井底要留空。底口直落一层。堰高决定保留多少液体。</p>' +
      '<p>点降液口旁的「计量」，或从集液格打开「检查 → 馏出与回流」。选两路后开始计量。管线回流还要选对应的回仓口，避免和进料重复计数。先关回流，再小幅开大，对比相同采出量的纯度、回收和耗热。点剖面看各层温度和组成。若回液停住，检查下层背压、井底和堰高。</p></details>' +
      '<button id="waterIndex">水利工程 · 选址、供液与取功　↓</button>' +
      guides
        .map(
          ([name, sub], i) =>
            (i === 8 ? '<h3 id="waterGuides">水利工程</h3>' : '') +
            '<button class="structure-entry" data-article="' +
            i +
            '"><span>' +
            diagram(i, true) +
            '</span><strong>' +
            name +
            '<small>' +
            sub +
            '</small></strong><i aria-hidden="true">›</i></button>',
        )
        .join('')
    body.scrollTop = scroll
  }
  function open() {
    scroll = 0
    index()
    book.showModal()
  }
  function detail(i: number) {
    const info = guides[i]
    if (!info) return
    last = i
    scroll = body.scrollTop
    const [name, subtitle, principle, ...parts] = info
    header.textContent = '结构建议'
    back.hidden = false
    mark.hidden = true
    body.innerHTML =
      '<strong class="structure-caption">' +
      subtitle +
      '</strong><h2>' +
      name +
      '</h2><p>' +
      principle +
      '</p><div class="structure-plan" role="img" aria-label="' +
      name +
      '剖面">' +
      diagram(i) +
      '</div><h3>搭建思路</h3><ol>' +
      parts
        .slice(0, -1)
        .map((t) => '<li>' + t + '</li>')
        .join('') +
      '</ol><p class="structure-tip"><strong>调试提示</strong> ' +
      parts.at(-1) +
      '</p>'
    const project = tracking[i]
    if (project) {
      const watch = document.createElement('button')
      watch.id = 'trackProject'
      watch.textContent = '追踪目标 · ' + projects[project].name
      watch.onclick = () => {
        book.close()
        chooseStudy(project)
      }
      body.append(watch)
    }
    body.scrollTop = 0
    back.focus({ preventScroll: true })
  }
  body.onclick = (e) => {
    if (e.target instanceof Element) {
      const btn = e.target.closest('button')
      if (btn?.hasAttribute('data-slice')) {
        book.close()
        showSection()
        return
      }
      if (btn?.dataset.site === 'rim') {
        book.close()
        selectConstruction('rim')
        return
      }
      const project = PROCESS_GOALS.find((k) => k === btn?.dataset.project)
      if (project) {
        book.close()
        selectProject(project)
        return
      }
      if (e.target.closest('#waterIndex')) element('waterGuides').scrollIntoView({ block: 'start' })
      const entry = e.target.closest<HTMLElement>('[data-article]')
      if (entry) detail(Number(entry.dataset.article))
    }
  }
  back.onclick = () => {
    index()
    body.querySelectorAll<HTMLElement>('[data-article]')[last]?.focus({ preventScroll: true })
  }
  element('readStructures').onclick = () => {
    element('recipesModal').classList.remove('show')
    open()
  }
  element('structureHelp').onclick = open
  element('closeStructureBook').onclick = () => book.close()
  book.onclick = (e) => {
    const r = book.getBoundingClientRect()
    if (
      e.target === book &&
      (e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom)
    )
      book.close()
  }
}
