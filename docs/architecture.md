# 架构与开发指引

## 从一次启动读起

[页面](../index.html) 加载 [main.ts](../src/main.ts)。入口按布局、检查面板、弹窗的顺序加载 CSS，绑定事件和输入，再调用 [startGame](../src/app/loop.ts)。能读取本地进度时恢复工厂，否则生成一座起始工厂。浏览器端只创建一个[页面会话](../src/app/session.ts)。

| 模块                        | 职责                                      | 入口                                                                                                                |
| --------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `core`、`data`              | 状态工厂、公共类型、价格、配方和物性      | [createGame](../src/core/state.ts)、[数据目录](../src/data/)                                                        |
| `world`、`buildings`        | 生成地图、连通规则、建筑构造与建拆        | [地图](../src/world/map.ts)、[放置](../src/world/placement.ts)、[建筑工厂](../src/buildings/factory.ts)             |
| `simulation`、`progression` | 推进物理、生产、合同与阶段目标            | [模拟步](../src/simulation/step.ts)、[阶段](../src/progression/stages.ts)                                           |
| `app`、`input`              | 浏览器生命周期、游戏事件、指针和快捷键    | [事件分发](../src/app/events.ts)、[指针](../src/input/pointer.ts)、[键盘](../src/input/keyboard.ts)                 |
| `rendering`、`ui`、`audio`  | 绘制地图、选择设备、显示状态和音效        | [渲染](../src/rendering/renderer.ts)、[检查面板](../src/ui/inspector/inspector.ts)、[音效](../src/audio/effects.ts) |
| `persistence`               | 本地存储、格式校验、旧字段迁移、PF 编解码 | [本地读写](../src/persistence/local.ts)、[二进制协议](../src/persistence/codec/)                                    |

## 状态归属与无界面模拟

[GameState](../src/core/types/game.ts) 将数据分为 `world`、`economy`、`progress` 和 `runtime`。模拟函数接收实例与秒数。随机序列、事件接收函数和存储服务可按需注入。同一进程可以创建多个互不共享地图、建筑和进度的实例。

在 Vitest 的 `*.test.ts` 中可直接执行以下最小场景。地图种子控制地形，注入的随机函数控制运行时随机序列。

```ts
import { expect, test } from 'vitest'
import { mulberry32 } from '@/core/random'
import { createGame } from '@/core/state'
import { stepSimulation } from '@/simulation/step'
import { setupStarterFactory } from '@/world/starter'

test('初始矿线可以自动交付', () => {
  const game = createGame({ random: mulberry32(462) })
  setupStarterFactory(game, 'F-2026')
  for (let i = 0; i < 240; i++) stepSimulation(game, 1 / 30)
  expect(game.economy.deliveredCounts.iron_ore).toBeGreaterThan(0)
})
```

[UIState](../src/ui/state.ts) 保存选区、工具、相机、粒子和画面缓存。计时器和时间累积留在页面循环中。领域代码通过 `game.emit` 通知应用层刷新、保存或播放音效。`core`、`data`、`world`、`buildings`、`simulation` 和 `progression` 之间允许显式依赖，禁止反向引用存档、页面会话或界面。存档模块也不引用界面。

[模块测试](../tests/tooling/modules.test.ts) 检查从入口可达的源码、静态运行时循环依赖和领域边界。[ESLint](../eslint.config.js) 限制领域及存档代码直接读取浏览器全局对象。只用作类型的依赖写为 `import type`。

## 一帧与一个模拟步

[时钟](../src/app/clock.ts) 把浏览器时间戳换算为固定的 1/30 秒模拟步。单帧按最多 0.1 秒真实时间追赶。倍速增加模拟步数，暂停时清空累积，界面与绘制仍运行。

[stepSimulation](../src/simulation/step.ts) 的调用顺序会影响同一步内的物资流向。按行遍历的阶段先处理上方的行，同一行从左到右。后面的设备可能在这一模拟步内就读到之前格子的写入。

1. 更新传送带动画时间、经济救助。由地表统一调度[有设备的高度层](../src/world/space/levels.ts)，重置各层本步移动标记。地形、板、液层、沉积物和气体通过共享的 `world.space` 与 `world.media` 索引。
2. [生产与物流](../src/simulation/production/update.ts) 处理设备、物品、热腔与反应。各类设备仍在同一轮遍历内运行。
3. [储罐及管道压力](../src/simulation/fluid/pressure.ts) 保留上一步压力，随后[按实际组分泵送](../src/simulation/fluid/pump.ts)、更新进气和传播压力。
4. [流体设备](../src/simulation/fluid/devices.ts) 收集导热设备。[热网络](../src/simulation/thermal/conduction.ts) 在发现节点的过程中处理局部换热，再按连接次序做四次传热子步。扩展块共用主机热容。调压设备改变负载时重算电网。
5. 先应用压力变化造成的温变，再[转移流体](../src/simulation/fluid/flow.ts)。各层平面处理完成后，[空间接口](../src/simulation/space/ports.ts)按共享库存和下游容量分配输运请求。随后计算[自由液体](../src/simulation/space/liquid.ts)的下落、分层置换、液柱压差和排气，再结算[壁面传热](../src/simulation/space/thermal.ts)、[溶解与析出](../src/simulation/space/solutions.ts)、[凝固与复熔](../src/simulation/space/fusion.ts)和[气液相变](../src/simulation/space/phase.ts)。
6. 每累计 0.2 秒，[环境介质](../src/simulation/environment/media.ts)分别交换水域及气体组分。首次空间改造前沿用[原输运](../src/simulation/environment/transport.ts)，此后由[六面空气输运](../src/simulation/space/atmosphere.ts)处理局地压差、外界开口、风、浮力与反应。各设备层每个模拟步[更新环境温度](../src/simulation/environment/temperature.ts)。
7. 全厂统一累计稳态阶段目标，按每秒模拟时间采样各层运行统计，发送一次 `tick` 事件。切换观察层不改变推进顺序。

空间结构使用[批量编辑事务](../src/world/space/edit.ts)和[规范化面键](../src/world/space/geometry.ts)。分区、连通搜索与观察统计都是派生值。测试输入和读数见[立体建造实验](z-level-implementation.md)。

修改遍历顺序前，使用[首版产线](v1-regression.md)比对第一个发生偏移的时间点。针对单个子系统，可以直接运行 `npm test -- tests/integration/conduction.test.ts` 等用例。

## 新增物质

在[物质库](../src/data/species.ts)的 `substancesDefinitions` 增加一条记录。[流体注册表](../src/data/fluids.ts)校验运输键、物性和溶剂引用，[相态索引](../src/data/phase.ts)按所声明的相态生成规则。[创造模式投料](../src/ui/space/materials.ts)和[库存核算](../src/simulation/fluid/balance.ts)直接使用这些索引。只具备固液两相时可以省略气相字段。

[配置与验收指南](matter-implementation.md)列出字段、单位、示例和适用范围。`npm run verify:matter` 在临时目录生成随机身份，验证同物性改名、打乱顺序、更改单个参数和缺失配置时的行为。

## 追踪一次放置或新增设备

1. [工具配置](../src/data/tools.ts) 与 [UI 工具栏](../src/ui/toolbar.ts) 控制选择。指针输入通过 [evaluatePlacement、placeAt](../src/world/placement.ts) 验证并执行放置。连续路径由 [drag.ts](../src/world/drag.ts) 处理，完成后统一结算。框选拆除见 [selection.ts](../src/world/selection.ts)。
2. [COSTS](../src/data/buildings.ts) 的键推导 `BuildingId`。[Building](../src/core/types/building.ts) 按 `type` 区分 38 种建筑。新增设备时提供专有状态与工厂初始值，共用行为通过[类型守卫](../src/buildings/guards.ts)缩小范围。朝向与端口遵循[方向约定](../src/core/directions.ts)，旋转时同步处理掩码和过滤器。
3. 把运行逻辑接入对应模拟阶段，补齐[机器绘制](../src/rendering/machines.ts)、面板和指南。面板查询应只读，容量更新等写操作放在模拟阶段。[检查面板测试](../tests/regression/inspectors.test.ts) 比较查看前后的状态。
4. 同步考虑下面两种存档格式、旧数据默认值、编码位宽及基于历史样本的回归测试。执行 `npm run check`，涉及玩家交互时执行 `npm run release`。

## 存档边界

[版本常量](../src/persistence/version.ts) 与应用版本彼此独立。两条路径都在隔离的候选实例上处理输入，通过后由 [applyCandidate](../src/persistence/apply.ts) 重算电网并替换状态，保留页面的服务、事件订阅和暂停状态。

| 路径      | 读写实现                                                                                                                                                | 兼容原则                                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 本地 JSON | [显式序列化](../src/persistence/json/serialize.ts)、[Valibot 校验](../src/persistence/json/schema.ts)、[恢复与迁移](../src/persistence/json/restore.ts) | 使用 `pocket_factory_v1`。接受首版缺少结构版本号的记录。旧字段在还原建筑时转换，保留环境温度和合同数据。                              |
| PF 存档码 | [编码](../src/persistence/codec/encode.ts)、[解码](../src/persistence/codec/decode.ts)、[长度与校验](../src/persistence/codec/envelope.ts)              | [固定代码表](../src/persistence/codec/tables.ts) 的顺序决定二进制含义。更改位宽、字段顺序或枚举值时保留旧解码器，并给新协议独立版本。 |

[环境存档](../src/persistence/air.ts)供 JSON 和 PF 数据体 8 共用。地图背景与局部偏差分别保存，空库存要显式编码。旧档沿用原始背景。[空气与环境物质系统](atmosphere-implementation.md)保留旧版编号解释。新增气体与液体一律使用稳定运输键，旧编号表保持冻结。

[空间存档](../src/persistence/space.ts)从版本 1 升至 2，继续使用外层 PF v1。启用三维模拟、引用新键或需要保留多组分精度时，使用数据体 11 封装经过校验的具名快照。仍可解码旧数据体 1 至 10。符合条件的平面工厂沿用紧凑编码。

旧数据体采用紧凑字段，会量化数值、限制部分队列长度，并省略一些本地字段。导入先检查版本、校验和、长度及尾部位。解压后的数据上限为 16 MiB。地图种子最多 24 个 UTF-16 代码单元，对应最多 72 字节 UTF-8。

本地读取或还原异常时进入 `protected`，自动保存不会覆盖原记录。玩家主动换图、重置或成功导入后可以恢复保存。写入失败为 `failed`，玩家仍可导出正在运行的工厂。导入本身失败与导入成功后写盘失败分别提示。

## 发布前检查

运行方式见 [README](../README.md)。[Vite 配置](../vite.config.ts) 对两个模式共用入口与相对资源路径。`single` 模式将脚本与 CSS 内联到一个中文文件名的 HTML 中。[Playwright](../playwright.config.ts) 从产物目录启动网页预览，并单独打开断网的本地文件。`npm run release` 只在本地执行检查与生成文件，不会推送代码或发布到站点。
