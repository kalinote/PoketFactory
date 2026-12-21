# 口袋自动化工厂

一款在浏览器中运行的单人自动化工厂游戏。玩家在 48 × 48 的种子地图上铺设产线，向枢纽交付物资，完成六个阶段的工程目标。游戏使用原生 JavaScript 和 Canvas 2D，构建后只需一个 HTML 文件，无需后端或数据库。

工程规划见 [Vite + TypeScript 重构方案](docs/vite-typescript-refactor.md)。

## 构建与运行

在仓库根目录执行以下命令。已验证 Python 3.12 和 Node.js 24，无需安装第三方包。

```sh
python3 build.py
python3 -m http.server 8080 --bind 127.0.0.1 --directory ../output
```

在浏览器中访问本机 8080 端口的 `/口袋自动化工厂.html`。修改源码后重新构建并刷新页面。按 Ctrl+C 停止服务。

- 构建产物位于**仓库上一级目录**的 `output/口袋自动化工厂.html`，路径由 [manifest.json](manifest.json) 决定。再次构建会覆盖同名文件。
- 默认构建检查清单和遗漏文件，生成 [符号索引](src/INDEX.md)，再对拼接后的脚本执行语法检查和 [26 组回归测试](tests/regression.mjs)。看到 `All 26 regression suites` 和 `[DONE]` 即表示本次完整构建通过。
- 回归测试通过 Node.js 的 VM 和模拟 DOM 运行。界面改动还需在浏览器中检查画布、暂停、倍速和存档。在独立浏览器配置中切换创造模式，导出存档，关闭创造模式，再导入并刷新，确认种子和创造模式恢复。导入会替换当前进度。

## 代码导航

[build.py](build.py) 将三个 CSS 文件和十三个 JS 文件按清单顺序插入 [HTML 模板](src/template.html)。脚本共享一个立即执行函数的作用域，起点在 `constants.js`，终点在 `main.js`。添加模块时同步更新清单，单独运行某个 JS 文件无法启动游戏。

| 想了解的功能 | 从这里读起 |
| --- | --- |
| 启动与时间 | [main.js](src/js/main.js) 加载进度或创建初始工厂。每个模拟步为 1/30 秒，渲染跟随浏览器帧率。 |
| 地图、目标与建筑 | [progression.js](src/js/progression.js) 定义阶段、地形生成和放置规则。[entities.js](src/js/entities.js) 创建建筑、计算电网并推进阶段。 |
| 物流与物性 | [world_ops.js](src/js/world_ops.js) 处理建拆、物品输入和交付。[substances.js](src/js/substances.js) 计算物质相态和材料属性。 |
| 每步模拟 | [sim_step.js](src/js/sim_step.js) 处理生产、输送、流体压力、热交换、环境扩散和统计采样。 |
| 界面与交互 | [render.js](src/js/render.js) 绘制地图，[input_guide.js](src/js/input_guide.js) 处理输入和弹窗。设备面板由 `ui_inspector.js`、`ui_ports.js` 和 `ui_observe.js` 负责。 |
| 进度与迁移 | [save.js](src/js/save.js) 实现本地 JSON 存档和以 `PF` 开头的二进制存档码。新增建筑字段时要分别验证两种格式的保存和恢复。 |

## 首版已知限制与维护建议

1. **长中文种子可能无法导入。** 输入框允许 24 个 UTF-16 代码单元，而存档码导入只接受最多 64 个 UTF-8 字节。用 21 个“铁”生成地图，导出后可导入。换成 22 个“铁”会报“种子长度异常”。建议暂用短种子，后续统一输入与解码限制，并为已导出的长种子保留恢复途径。
2. **本地保存失败没有提示。** 进度存放在当前站点的 `localStorage`，键为 `pocket_factory_v1`。更换浏览器或端口前请先导出存档码。`saveGame()` 会忽略写入异常，建议在存储被禁用或空间不足时提示玩家备份。
3. **存档导入存在部分更新风险。** `decodeAndApplySaveString()` 在读取全部交付和阶段数据前已替换地图与建筑。如果后续读取失败，内存中的进度可能已改变。建议先完整解析和校验，再一次性应用，并测试导入失败后原进度保持不变。
4. **模拟性能需要实测。** `stepSimulation()` 在多个阶段遍历全图。优化前先用密集产线和倍速模式分别测量模拟与绘制耗时。拆分物流、流体和传热逻辑时保持更新顺序，以免改变同一模拟步内的物资流向。
