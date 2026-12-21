# 首版行为回归对照表

## 26 组历史测试

运行 `npm test -- tests/regression/v1`。原始行号均指向 [06db653 的 regression.mjs](https://github.com/kalinote/PoketFactory/blob/06db653e3cf154644f8af14c246054021563f8cf/tests/regression.mjs#L89)，新版可在对应文件搜索相同组号。首版第 2 至 5 组共用场景，第 5 组的二进制断言写在第 203 行。下表按行为归类，避免重复计数。

|  组 | 首版行号            | 原断言数 | 覆盖的行为         | Vitest 文件                                                           |
| --: | ------------------- | -------: | ------------------ | --------------------------------------------------------------------- |
|   1 | 89–92               |        1 | 合金齿轮           | [materials.test.ts](../tests/regression/v1/materials.test.ts)         |
|   2 | 93–108、135–139     |        5 | 单格热腔四向过滤   | [ports.test.ts](../tests/regression/v1/ports.test.ts)                 |
|   3 | 109–117、140–141    |        2 | 仓库两轮过滤       | [ports.test.ts](../tests/regression/v1/ports.test.ts)                 |
|   4 | 118–125、142–143    |        2 | 储罐流体过滤       | [ports.test.ts](../tests/regression/v1/ports.test.ts)                 |
|   5 | 126–133、203        |        1 | 铅酸电池进度       | [ports.test.ts](../tests/regression/v1/ports.test.ts)                 |
|   6 | 145–151             |        2 | 端口面板           | [ports.test.ts](../tests/regression/v1/ports.test.ts)                 |
|   7 | 152–179             |        3 | 直连电池与枢纽     | [ports.test.ts](../tests/regression/v1/ports.test.ts)                 |
|   8 | 180–212（203 除外） |       12 | 反应中存档         | [ports.test.ts](../tests/regression/v1/ports.test.ts)                 |
|   9 | 213–226             |        4 | 旧过滤器迁移       | [filters.test.ts](../tests/regression/v1/filters.test.ts)             |
|  10 | 227–299             |        7 | 五类设备白名单     | [filters.test.ts](../tests/regression/v1/filters.test.ts)             |
|  11 | 300–321             |        4 | 清空过滤器         | [filters.test.ts](../tests/regression/v1/filters.test.ts)             |
|  12 | 322–342             |        8 | 热腔反应缓冲区     | [filters.test.ts](../tests/regression/v1/filters.test.ts)             |
|  13 | 343–446             |       27 | 热管与换热器       | [heat-pipes.test.ts](../tests/regression/v1/heat-pipes.test.ts)       |
|  14 | 447–504             |       12 | 跨桥导热           | [heat-pipes.test.ts](../tests/regression/v1/heat-pipes.test.ts)       |
|  15 | 505–524             |        7 | 放置预览           | [heat-pipes.test.ts](../tests/regression/v1/heat-pipes.test.ts)       |
|  16 | 525–563             |        7 | 覆盖管道排液       | [heat-pipes.test.ts](../tests/regression/v1/heat-pipes.test.ts)       |
|  17 | 564–610             |        7 | 热腔气体堵塞       | [chambers.test.ts](../tests/regression/v1/chambers.test.ts)           |
|  18 | 611–637             |        4 | 液态产物观察       | [chambers.test.ts](../tests/regression/v1/chambers.test.ts)           |
|  19 | 638–701             |       12 | 铸造与传送带相变   | [chambers.test.ts](../tests/regression/v1/chambers.test.ts)           |
|  20 | 702–742             |        7 | 风冷换热           | [heat-exchange.test.ts](../tests/regression/v1/heat-exchange.test.ts) |
|  21 | 743–803             |       12 | 精确控制与统计     | [heat-exchange.test.ts](../tests/regression/v1/heat-exchange.test.ts) |
|  22 | 804–869             |       11 | 换热器流体隔离     | [heat-exchange.test.ts](../tests/regression/v1/heat-exchange.test.ts) |
|  23 | 870–907             |        7 | 低温液体流速       | [heat-exchange.test.ts](../tests/regression/v1/heat-exchange.test.ts) |
|  24 | 908–995             |       30 | 统一物性与合金存档 | [materials.test.ts](../tests/regression/v1/materials.test.ts)         |
|  25 | 996–1126            |       18 | 隧道带与导热步长   | [conveyors.test.ts](../tests/regression/v1/conveyors.test.ts)         |
|  26 | 1127–1262           |       44 | 打包与灌装         | [packaging.test.ts](../tests/regression/v1/packaging.test.ts)         |

### 如何核对迁移

- 从首版第 89 行起统计 `eq`、`assert.ok`、`assert.strictEqual`、`assert.deepStrictEqual` 的调用位置，共 256 处。循环中的调用只计一次，初始化桩和构建版本检查不计入业务断言。
- 对照断言类型及描述文本或模板前缀，255 处可以直接对应。第 21 组原第 752 行为 `assert.ok(true)`，现在还要求装配机检查面板实际显示状态。新版另有读写返回值和场景前置条件等检查。断言对应关系用于检索，行为以实际执行结果为准。
- [场景初始化](../tests/regression/v1/setup.ts) 和 [DOM 测试桩](../tests/regression/dom.ts) 负责隔离每组状态。测试直接导入源码，少数旧测试中的无效字段改用实际参与模拟的字段。原版 VM 仅用于可选的样本重算。

## 六条产线

[场景定义](../tests/regression/production-lines.ts) 在同一张 `F-2026` 地图上保留起始矿线，并布置另外五条产线。随机源固定为 `mulberry32(462)`，每步 1/30 秒。在第 1、18、60、120、240 步分别复制状态，避免后续更新影响历史帧。

| 场景                   | 每帧比对的数据                                       |
| ---------------------- | ---------------------------------------------------- |
| 起始铁矿、传送带与枢纽 | 各格坐标、物品种类及格内进度、交付数、资金、阶段进度 |
| 铜矿、熔炉与仓库       | 腔温、反应进度、氧气、铜锭与炉渣库存顺序             |
| 水泵、管道与储罐       | 管道和储罐体积、压力以及管道流速                     |
| 热腔供汽与汽轮机       | 腔温、剩余水量、蒸汽缓冲、进汽温度、发电量           |
| 电解槽与分离器         | 供水余量、氢气和氧气各自到达的储罐及组分含量         |
| 打包、运输与解包       | 包内顺序、解包物品、温度、合金名称、罐内混合液       |

每帧还比对全局电力供需。[比较器](../tests/regression/production.test.ts) 检查字段集合、数组次序及长度。字符串、布尔值、空值和整数期望值精确匹配。非整数期望值按原单位使用 `toBeCloseTo(expected, 9)`，绝对误差小于 5 × 10⁻¹⁰。若出现差异，从报错的帧及字段路径查起，再定位首次偏离的模拟步。

## 历史数据与存档

[六份样本](../tests/fixtures/v1/README.md) 包括初始工厂的 JSON 和 PF、三份 21 / 22 / 24 个汉字的 PF、五帧产线数据。安装依赖后，在包含首版提交的检出中运行 `npm run verify:v1`。脚本用 Git 读取固定版本，在独立的 Node.js 进程运行旧引擎，逐一比对六份文件，无需 Python，也不会修改样本。

[本地存档测试](../tests/integration/local-save.test.ts) 覆盖旧字段、建筑布局、异常保护和读档后继续交付。[PF 测试](../tests/integration/save-code.test.ts) 覆盖编码表、长种子、截断、尾部校验及失败时保留原状态。[浏览器存档测试](../tests/e2e/saves.spec.ts) 覆盖受限存储和从离线文件到标准网页的迁移。
