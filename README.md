# 口袋自动化工厂

在 48 × 48 的种子地图上铺设产线，向枢纽交付物资，完成六个阶段的工程目标。游戏使用 TypeScript、原生 Canvas 2D 和 DOM。Vite 可以生成标准网页或一个可离线运行的 HTML 文件，无需后端或数据库。

## 本地开发

在仓库根目录用 Node.js 24 和 npm 执行以下命令。使用 nvm 时可先运行 `nvm use`，版本由 [.nvmrc](.nvmrc) 指定。

```sh
npm ci
npm run dev
```

打开 [http://localhost:5173/](http://localhost:5173/)。开发服务器使用固定端口，按 Ctrl+C 停止。修改 CSS 可以即时查看效果。修改引擎代码会刷新页面，建议先导出重要进度。

用 VS Code 打开仓库根目录，安装[推荐扩展](.vscode/extensions.json)，选择工作区 TypeScript 版本。启动开发服务器后按 F5，可在 [src/main.ts](src/main.ts) 或 [模拟入口](src/simulation/step.ts) 设置断点。`@/` 指向 `src/`，新增模块直接使用 `import`。

## 构建与运行

| 目标                   | 操作                                      | 产物及用法                                                                                    |
| ---------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------- |
| 标准网页               | `npm run build`，再运行 `npm run preview` | 浏览器打开终端输出的地址。部署时复制整个 `dist/`，保留 `index.html` 和 `assets/` 的相对位置。 |
| 离线单文件             | `npm run build:single`                    | 双击 `release/口袋自动化工厂.html`。脚本和样式都在文件内，游玩时不需要 Node.js 或网络。       |
| 同时验证并生成两种版本 | 安装测试浏览器后运行 `npm run release`    | 依次检查源码、构建两个版本、运行浏览器测试。两份产物分别写入独立目录。                        |

两个独立构建命令都会先检查类型。网页构建包含 Source Map。`dist/` 和 `release/` 仅保存生成文件，重新构建会清理对应目录。

## 检查与测试

```sh
npm run check
npx playwright install --only-shell chromium
npm run release
```

- `npm run check` 依次执行 `typecheck`、`lint`、`format:check` 和 Vitest。日常开发可以用 `npm run test:watch` 监听变更，或运行 `npm test -- tests/integration/pressure.test.ts`。`npm run format` 会直接格式化文件。
- Linux 环境缺少浏览器系统库时用 `npx playwright install --with-deps --only-shell chromium`。也可以设置环境变量 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 指向已有的兼容 Chromium 可执行文件。
- 已经构建两个版本时，可以单独运行 `npm run test:e2e`。Playwright 自动启动本地网页预览，并直接以 `file://` 验证断网单文件。修改源码后应先重新构建两份产物。
- 在包含首版提交的 Git 检出中，可运行 `npm run verify:v1`，独立重算历史样本并与仓库中的文件比对。日常检查和发布可直接读取已提交的样本。
- [GitHub Actions](.github/workflows/ci.yml) 对推送及拉取请求执行验证，成功后分别上传网页和离线文件。

## 操作与存档

| 按键               | 操作                           |
| ------------------ | ------------------------------ |
| `1` 或 `V`         | 平移视角                       |
| `2`、`3`、`4`、`5` | 打开生产、制造、物流、电力菜单 |
| `6` 或 `X`         | 拆除                           |
| `E` 或 `R`         | 旋转放置方向                   |
| `P`                | 切换电网显示                   |
| 空格               | 暂停或继续，暂停时仍可布置工厂 |
| `Esc` 或右键       | 取消当前操作                   |

本地进度沿用 `pocket_factory_v1`，可读取首版 JSON 和 PF 存档码。种子上限为 24 个 UTF-16 代码单元，可使用 24 个常用汉字。游戏版本 2.0.0 与两种存档格式的版本分别维护。

浏览器按来源隔离本地进度。切换站点、端口或离线文件前，请先导出 PF 码并保留原存档。不同浏览器对 `file://` 的存储策略有差异。PF v1 对部分数值取整，且未包含完整环境温度场和自由合同等数据。导入成功会替换当前进度。

读取旧进度失败时会暂停自动覆盖，原数据仍留在浏览器中。写入失败时请点击页面提示导出当前工厂。主动重置、换图或成功导入会尝试写入新进度。

## 开发文档

- [架构与开发指引](docs/architecture.md) 介绍入口、状态、模拟顺序、存档和新增设备的修改位置。
- [Vite + TypeScript 重构方案与实施记录](docs/vite-typescript-refactor.md) 对照 P0–P7 目标和实际提交。
- [首版回归对照表](docs/v1-regression.md) 对应原有 26 组断言、六条产线和存档样本。
