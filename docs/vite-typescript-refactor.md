# 《口袋自动化工厂》Vite + TypeScript 重构方案

**状态：待实施 · 基线：`06db653` · 建议目标版本：v2.0.0**

本次重构让 IDE 能准确定位跨文件引用、推断建筑类型，并让模拟引擎可以在 Node.js 中独立测试。保留原生 Canvas 2D、DOM 界面、游戏数值、旧存档和单 HTML 离线发布能力。

当前项目仍使用 Python 构建，运行方式见 [README](../README.md)。下文的目录、命令和接口均为设计目标。

## 1. 现状与迁移策略

[build.py](../build.py) 按 [manifest.json](../manifest.json) 的顺序，将 3 个 CSS 文件和 13 个 JavaScript 文件拼入 [HTML 模板](../src/template.html)。脚本从 `constants.js` 开始，到 `main.js` 结束，共享一个立即执行函数的作用域。

| 当前约束 | 影响 | 迁移方式 |
| --- | --- | --- |
| 文件依赖由拼接顺序决定 | IDE 难以追踪引用，单独导入文件会破坏作用域 | 先保留闭包，再逐个提取 ES 模块 |
| 地图、资金、选择状态和环境温度分散在不同文件 | 难以区分存档数据与临时状态 | 按生命周期拆分状态，显式传入系统 |
| 建筑工厂根据类型返回不同字段 | 误用字段往往要运行时才暴露 | 用 `type` 作为联合类型的判别字段 |
| [模拟逻辑](../src/js/sim_step.js) 约 3,478 行，直接刷新 HUD 和保存进度 | 难以独立测试，也容易在拆分时改变更新顺序 | 保留原有遍历顺序，分阶段提取系统并隔离副作用 |
| [回归测试](../tests/regression.mjs) 在闭包末尾注入测试接口 | 打包器改写代码后，字符串定位可能失效 | 过渡期保留原始测试入口，逐组迁移到模块测试 |

优先完成 P0–P2，让开发服务器、源码调试和显式依赖尽早可用。模拟性能优化、玩法调整和存档缺陷修复分别提交，方便排查行为差异。

## 2. 里程碑与验收

| 阶段 | 工作内容 | 完成标准 |
| --- | --- | --- |
| P0 基线 | 记录首版构建结果、固定场景和 v1 存档样本 | 原有 26 组回归测试通过，能重复生成对照数据 |
| P1 脚手架 | 配置 Vite、TypeScript、npm 锁文件、开发入口和兼容插件 | 开发服务器、标准网页、离线单文件均可启动，旧测试仍可执行 |
| P2 模块化 | 提取配置、数学、随机数、物性和编解码工具，逐步消除共享闭包 | 模块依赖显式可追踪，移除兼容插件后游戏可运行，原有断言有对应测试 |
| P3 类型与状态 | 建立建筑、物品、流体类型和状态模型 | IDE 能按建筑类型补全字段，非法访问在类型检查中失败 |
| P4 模拟拆分 | 分离物流、生产、流体、热力、电网和环境模拟 | 无浏览器环境可运行模拟，新旧引擎场景对照通过 |
| P5 存档与进度 | 拆分存储、协议、校验、迁移和任务逻辑 | 旧 JSON 与 PF 存档可恢复，导入失败不改变原进度 |
| P6 交互与渲染 | 拆分输入、相机、绘制、面板与音效 | 浏览器端建造、拆除、暂停、倍速和存档流程通过 |
| P7 发布 | 完成严格类型检查、CI、发布验证，清理旧构建工具 | 全新检出可复现两种构建，离线版无需网络加载资源 |

建议保留 `06db653` 作为回退基线，可为其添加 `v1.0.0` 标签。在 `refactor/vite-ts` 分支按阶段提交，每次提交保留可运行入口。确认新流程覆盖旧功能后，再移除 Python 构建脚本、拼接清单和自动生成的符号索引，并同步更新 README 和云端启动说明。

## 3. 脚手架与开发体验

采用 Node.js 24 LTS、npm、Vite、TypeScript 和 ES Modules。提交 `package-lock.json`，用 `npm ci` 复现依赖。使用 Vitest 做模块测试，Playwright 验证浏览器交互，ESLint 和 Prettier 统一代码检查与格式。通过 GitHub Actions 执行自动化检查。

### 过渡期入口

1. 将页面入口迁至根目录 `index.html`，由 `src/main.ts` 启动游戏。按原清单顺序引入样式，保留 DOM 元素 ID。
2. 编写临时 Vite 插件，将旧脚本按清单组合成一个虚拟模块。监听所有源文件和清单变化，保留缺失文件、遗漏文件检查。禁止将共享闭包的片段直接作为独立模块加载。
3. 每迁出一个模块，在兼容入口显式导入它，删除旧实现，并让测试入口使用同一份实现。测试针对未压缩的源码运行，避免依赖生产包中的函数名和结尾字符串。
4. 样式支持热更新。引擎修改初期使用整页刷新，避免重复注册事件、计时器和动画循环。最后一个旧模块迁出后删除临时插件。

### IDE 与类型检查

- 在 Vite 和 TypeScript 中同步配置 `@/` 指向 `src/`，确保开发、测试和编辑器解析一致。
- 分开配置浏览器代码与 Node.js 工具脚本。应用侧采用 `target: ES2022`、`module: ESNext`、`moduleResolution: Bundler`。
- 迁移期用 `allowJs` 接纳旧文件。新增 TypeScript 代码开启 `strict`，逐步覆盖 `noUncheckedIndexedAccess`，尤其检查地图边界和稀疏物料表。
- Vite 负责转译，独立运行 `tsc --noEmit` 检查类型。配置 Source Map、VS Code 调试入口、推荐扩展和 `.editorconfig`，支持断点、跳转、引用查找和安全重命名。

### 目标命令

| 命令 | 用途 |
| --- | --- |
| `npm ci` | 按锁文件安装开发依赖 |
| `npm run dev` | 启动 Vite 开发服务器 |
| `npm run typecheck`、`npm run lint`、`npm run format` | 类型检查、静态检查和格式化 |
| `npm run test`、`npm run test:watch` | 单次执行或监听测试 |
| `npm run test:e2e` | 执行浏览器交互测试 |
| `npm run build`、`npm run preview` | 构建并预览标准网页 |
| `npm run build:single` | 构建单文件离线版 |
| `npm run check` | 汇总类型、静态检查和回归测试 |
| `npm run release` | 检查通过后构建并验证两种发布产物 |

## 4. 目标目录与依赖

按功能逐步创建目录。功能较小时保留一个模块，避免预建空文件。

```text
PoketFactory/
├── index.html
├── package.json / package-lock.json
├── vite.config.ts / vitest.config.ts / playwright.config.ts
├── tsconfig.json / tsconfig.app.json / tsconfig.node.json
├── src/
│   ├── main.ts
│   ├── app/           启动、生命周期、GameLoop
│   ├── core/          类型、状态、事件、数学与随机数工具
│   ├── data/          建筑、物质、配方、关卡与平衡参数
│   ├── world/         地图生成、地形、放置与拆除
│   ├── buildings/     建筑工厂、设备初始化与端口规则
│   ├── simulation/    物流、生产、流体、热力、化学、电网与环境
│   ├── progression/   阶段、合同与专精
│   ├── rendering/     Canvas、相机、粒子与叠加层
│   ├── ui/            HUD、工具栏、设备面板、弹窗与引导
│   ├── input/         指针、触屏与键盘
│   ├── persistence/   存档结构、校验、编解码、存储与版本迁移
│   ├── audio/         音效
│   └── styles/        样式变量、布局、面板与弹窗
├── tests/             unit、integration、regression、e2e、fixtures
├── scripts/           工程辅助脚本
├── docs/              架构与开发文档
├── dist/              标准网页产物
└── release/           单 HTML 发布产物
```

```mermaid
flowchart TD
    Input[玩家输入] --> Commands[建造和操作指令]
    Commands --> State[游戏状态]
    Loop[游戏循环] --> Sim[模拟系统]
    Data[游戏配置] --> Sim
    Data --> Commands
    Sim --> State
    State --> Render[Canvas 渲染]
    State --> UI[界面]
    Sim --> Events[游戏事件]
    Events --> UI
    Events --> Audio[音效]
    Events --> Save[存档管理]
    State <--> Save
    Save <--> Storage[本地存储和存档码]
```

应用层组装各模块。模拟层只依赖游戏数据、状态和显式传入的服务。渲染层读取状态，输入层通过操作指令改变世界。保留原生 Canvas 和 DOM，暂缓引入 UI 框架、ECS 或 Web Worker，后续根据界面复杂度和性能测量决定。

## 5. 类型、状态与模拟接口

### 状态按生命周期划分

| 状态 | 典型字段 | 存档原则 |
| --- | --- | --- |
| `GameState` | 地图种子、建筑网格、环境温度、资金、交付数、任务与专精 | 通过显式映射转换为存档结构 |
| `RuntimeState` | 暂停、倍速、时间累积、帧调度 | 沿用旧协议已保存的字段，排除计时器和浏览器句柄 |
| `UIState` | 选中格、工具、面板与相机 | 独立于物理模拟，按实际需求恢复 |

### 用建筑类型缩小字段范围

以下片段仅展示类型关系，完整实现需保留 [建筑工厂](../src/js/entities.js) 的所有字段。

```ts
type Direction = 0 | 1 | 2 | 3

interface BuildingBase {
  dir: Direction
  powered: boolean
  powerRatio: number
}

type Building = BuildingBase & (
  | { type: 'miner', timer: number }
  | { type: 'smelter' | 'furnace', chamberTemp: number, chamberPress: number }
)

function updateMiner(building: Building, dt: number) {
  if (building.type !== 'miner' || !building.powered) return
  building.timer += dt * building.powerRatio
}
```

在矿机分支访问 `chamberTemp` 时，IDE 应报告类型错误。配置表用 `as const` 保留字面量类型，以 `keyof typeof BUILDING_DEFINITIONS` 推导合法 ID。建筑价格、功耗和物质属性沿用原始数据，避免在界面和模拟模块重复定义。

### 模拟系统边界

```ts
interface SimulationContext {
  state: GameState
  dt: number
  random: () => number
  emit: (event: GameEvent) => void
}
```

沿用 [主循环](../src/js/main.js) 的 1/30 秒固定模拟步长。渲染跟随浏览器帧率，倍速改变每帧执行的模拟步数，暂停时保留布局交互。

拆分时先提取原有循环中的设备处理函数，保留同一步内的读写顺序。特别注意压力计算、设备处理、导热、流动与环境扩散之间的依赖。不要把逐格处理直接改成每种建筑各扫一次全图，以免改变物资到达时间。

用事件替代模拟内部的 `updateHUD()`、`saveGame()` 和设备面板更新。应用层处理刷新、存档和音效。随机来源由上下文注入，使测试可以重放相同序列。

## 6. 存档兼容与异常恢复

应用版本、存档结构版本、二进制协议版本分别维护。即使应用升级至 v2.0.0，也要保留 [现有存档](../src/js/save.js) 的 `pocket_factory_v1` 键、v1 JSON 恢复能力和 PF 存档码兼容性。保留旧物品、流体和建筑的编码映射，避免配置表重排改变旧数据含义。

```text
读取输入 → 解码与校验 → 版本迁移 → 构造候选状态 → 完整性检查 → 替换当前状态
```

- **长中文种子**：保留 21 个和 22 个“铁”两种历史样本。旧解码器的 64 字节上限会拒绝后一种。统一新输入和解码规则，并验证历史长种子可以恢复。
- **写入失败**：模拟浏览器禁用存储和空间不足，向玩家提示未保存，并允许导出备份。
- **导入失败**：在交付、任务等尾部字段解析失败时，原地图、资金、建筑和本地存档均须保持不变。
- **切换站点**：浏览器按来源隔离本地存储。更换开发端口或部署地址时，使用 PF 存档码验证迁移。

## 7. 测试与交付

### 回归测试迁移

给现有 26 组测试建立对应清单，记录旧断言、迁移后的测试文件和覆盖行为。Vitest 直接导入模块，覆盖数学、物性、压力、配方、建筑连接与存档往返。确认对应断言均已运行后，再移除旧 VM 注入方式。

### 新旧引擎对照

固定地图种子、初始状态、操作序列、随机序列和模拟步数。地图种子无法单独控制模拟中的 `Math.random()`，测试要同时控制该随机来源。

| 场景 | 主要比较指标 |
| --- | --- |
| 矿机 → 传送带 → 枢纽 | 物品顺序、交付数、资金和阶段进度 |
| 矿机 → 熔炉 → 仓库 | 投料、温度、生产进度与库存 |
| 水泵 → 管道 → 储罐 | 流体总量、压力和流速 |
| 热腔 → 蒸汽 → 汽轮机 | 热量传递、蒸汽量与电力供需 |
| 电解槽 → 气体分离与存储 | 各组分数量和端口流向 |
| 打包机 → 运输 → 解包 | 包内物品、材质和罐装流体 |

在多个模拟步记录快照，离散字段精确比较，浮点字段按物理量设定并记录误差容限。遇到差异先定位首次偏离的模拟步，再排查遍历顺序和状态更新。

### 两种构建的发布验收

- **标准网页**生成 `dist/index.html` 和带哈希的静态资源。用 Playwright 验证启动、画布、建造、拆除、暂停、倍速、导入导出与刷新恢复。
- **单文件版**计划用 `vite-plugin-singlefile` 生成 `release/口袋自动化工厂.html`。检查脚本、样式与必要资源已内联，断网后通过 `file://` 实测启动、音效和存档。若测试环境限制本地文件访问，单独记录未验证项，不能用 HTTP 测试代替离线验收。
- **持续集成**从干净检出执行依赖安装、类型检查、静态检查、单元与回归测试、双模式构建和浏览器测试。只发布通过对应验收的产物。
