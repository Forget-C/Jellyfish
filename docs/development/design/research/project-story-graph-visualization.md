# 项目故事关系图可视化调研

2026-12-18 查阅。**首期已确认采用 AntV G6 5.1.1，Cytoscape.js 为备选。** 两者均能自动分开平行边并提供网络布局。G6 还可按优先级隐藏冲突标签，适合验证中文关系密集时能否逐条查证。React Flow 的组件接入直接，但首期用表单维护关系，拖线编辑的优势有限，还要额外处理布线和布局。

实测结果见[隔离验证和复验](../../../../.scratch/project-story-graph/g6-probe/report.md)。以下保留选型前的资料对照。

## 比较范围

按 [G95～G102](../chapter-agent-workflow.md#故事资料入口与视图) 已确认的首期范围，项目「创作 → 故事资料」默认进入故事身份，另有关系图谱、项目大纲。这里只评估从一个身份查看一跳关系、按需展开和比较两个身份的图视图。[前端依赖](../../../../front/package.json)为 React 18、TypeScript 和 Ant Design。沿用[项目导航](../../../../front/src/pages/aiStudio/project/ProjectWorkbench/constants.tsx)，建议首次打开关系图谱时再加载图库。已有[画布组件](../../../../front/src/components/canvas/Canvas.tsx)能处理视口和拖动，若在此基础上自研仍要维护关系布局、平行边和标签避让。

三个核心包均声明 MIT 许可。查阅时的仓库版本为 [G6 5.1.1](https://github.com/antvis/G6/blob/v5/packages/g6/package.json)、[Cytoscape.js 3.35.1](https://github.com/cytoscape/cytoscape.js/blob/master/package.json) 和 [@xyflow/react 13.1.0](https://github.com/xyflow/xyflow/blob/main/packages/react/package.json)。分支与在线文档会更新，版本号仅标识查阅范围。未安装依赖、运行样例或比较速度。

## 三款库各需补什么

### AntV G6

[平行边处理源码](https://github.com/antvis/G6/blob/v5/packages/g6/src/transforms/process-parallel-edges.ts)会识别交换端点的边并调整曲率方向。建议用 `process-parallel-edges` 的 `bundle` 模式逐条保留关系，避免用 `merge` 合并。[边样式](https://github.com/antvis/G6/blob/v5/packages/g6/src/elements/edges/base-edge.ts)支持箭头和标签。[自动调整标签](https://github.com/antvis/G6/blob/v5/packages/g6/src/behaviors/auto-adapt-label.ts)可按优先级检测重叠并隐藏部分文字，需为被隐藏的关系保留查看入口。

一跳视图优先验证[径向布局](https://g6.antv.antgroup.com/en/manual/layout/radial-layout)，以用户选定的身份为中心。全图可验证[力导向布局](https://g6.antv.antgroup.com/en/api/layout)。展开后用 `addData` 增补，[`draw()` 不执行布局](https://g6.antv.antgroup.com/en/api/render)，需给新节点初始位置或显式请求布局。建议保留原有坐标与[视口](https://g6.antv.antgroup.com/en/api/viewport)，仅首次或用户主动要求时适应全图。按 [React 严格模式示例](https://g6.antv.antgroup.com/en/manual/getting-started/integration/react)在 Effect 中创建实例、用 ref 持有并在清理时销毁，分别监听[节点与边点击](https://g6.antv.antgroup.com/en/api/event)。

也评估了 Ant Design Charts 的 [NetworkGraph](https://ant-design-charts.antgroup.com/components/graphs/network-graph/)。[组件](https://github.com/ant-design/ant-design-charts/blob/master/packages/graphs/src/components/network-graph/index.tsx)通过[基础图组件](https://github.com/ant-design/ant-design-charts/blob/master/packages/graphs/src/core/base-graph.tsx)调用 Graphin，能够访问 G6 实例。标准力导向图可直接采用其预设。Jellyfish 需控制一跳中心、多条边、局部更新和返回视口，建议先直接接入 G6，仅用一个 React 组件管理实例，避免同时维护预设和实例状态。

### Cytoscape.js

官方将[正反两向纳入平行边](https://js.cytoscape.org/#edges.parallelEdges)。设置 [`curve-style: bezier`](https://js.cytoscape.org/#style/bezier-edges) 可自动分弧，配合[端点箭头](https://js.cytoscape.org/#style/edge-arrow)和[标签最小可见字号](https://js.cytoscape.org/#style/labels)。字号阈值仅处理缩小时的可见性，同级长标签重叠仍需验证。

可先用内置 [CoSE](https://js.cytoscape.org/#layouts/cose) 排布，在[批量更新](https://js.cytoscape.org/#cy.batch)结束后对[指定元素集合布局](https://js.cytoscape.org/#eles.layout)。若局部重排是首要难点，值得优先对照。建议在 React 中封装实例，代理[点边事件](https://js.cytoscape.org/#cy.on)，管理[视口适配](https://js.cytoscape.org/#cy.fit)与[卸载清理](https://js.cytoscape.org/#cy.destroy)。

### React Flow

[组件](https://reactflow.dev/api-reference/react-flow)可用受控数组增补点边，支持两类点击、缩放、平移和适应视图。[边](https://reactflow.dev/api-reference/types/edge)支持 React 标签、方向标记及加宽点击区。但 [`addEdge()`](https://reactflow.dev/api-reference/utils/add-edge) 会拒绝起终点及对应连接口均相同的另一条边，即使编号不同。建议按关系编号直接生成边数组，参照[双向边示例](https://reactflow.dev/examples/edges/custom-edges)自行错开多条曲线及标签。网络布局可接 [D3 Force](https://reactflow.dev/learn/layouting/layouting)，需管理跨渲染的模拟与停止时机。

## 建议的职责与验收

- 按[图操作约束](../chapter-agent-workflow.md#图操作与资源约束)，应用服务从 MySQL 查证，按需计算两身份路径与共同邻居，应用方向、类型等过滤条件。前端高亮返回结果，区分完整、可续页和截断。不能凭屏幕上的局部图断言没有路径。
- 按[图谱样例与类型](../../../../.scratch/project-story-graph/graph-schema.md)，用身份编号区分同名者，六类节点配文字标识，类型待定另示。按关系编号逐边查看资料与依据，用 Ant Design 表单新增、编辑。反查沿用同一事实，对称关系免画单向箭头。
- 用江涛与林渡的「哥哥」「创业时期合伙人」验证不同方向语义和独立出处，再加一条反向关系与长标签。缩放、平移、展开、过滤后应仍能逐条选中，必要时由关系列表定位。切换视图再返回，检查重复监听、旧请求覆盖与焦点跳动。
- 后续获准验证时，从合成小图开始，逐步加入 100 个节点与 300 条边、300 个节点与 1,000 条边的样本，核对双主题、中英文、窄屏点击和键盘操作。记录首次打开时的资源增量、可交互时间、展开前后焦点的位移、反复切换后的实例和监听器。后端图计算的内存实验不能证明浏览器性能。若需要手写平行边算法、重写布局或长期维护图库分支，再用相同样本验证备选库。
