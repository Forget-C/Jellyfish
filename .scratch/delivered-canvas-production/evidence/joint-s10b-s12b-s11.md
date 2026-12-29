# S10b、S12b 文件基础和 S11 助手基础集成复验

审查起点 `7556dcb76`。依次将 S10b `85f6bed30`、S12b `48b933ab9`、S11 `83bbcb7e5` 合入，合并点分别为 `f1e808583`、`cb1ce5047`、`a4ffdc92e`。修复提交为 `bb7703979`。本记录仅增加本轮证据，不改写各票状态和此前验收。

- [S10b 原结论](final.md) 保留 77 票中 24 票实证、53 票部分，231 项中 176 项实证、54 项部分、62.3 未触发。原工作台 100 项中 66 项失败，未重跑整套或完整 40 格。历史混跑停滞原因未定。
- [S12b](../../file-and-history-protection/spec.md) 首批 01～06、08～16 沿用 45/45。本次未验后续批量解除、永久释放或完整跨模块生命周期。
- [S11](../../assistant-workflow-collaboration/spec.md) 首批 01～06、09～11、13～17、21 沿用 44/45。[第 15 票](../../assistant-workflow-collaboration/issues/15-available-actions.md) 缺“已注册未开放”和“已开放但当前无资格”的成对业务入口，未用测试注册替代。未合入 S02g.1。

## 联合审查

| 轴 | 发现与处理 | 复验 |
| --- | --- | --- |
| Standards | 切换摄影场次后借用控件重建，父级仍可能保留上场引用或未选完状态。将父级选择随讨论主题清空。 | sceneCharacter.mysql.mjs --borrow-discussion |
| Spec | 首次重置后不再检查配对讨论和互斥。按会话代次筛选，保留原记录，重置核对在途讨论，拒绝跨代重放及旧问答借用。 | planAssistant.mysql.mjs --partial，含重置前后、旧请求和旧引用 409、受控端零新增及新讨论接续 |
| Spec | 带附件或跨画布引用的后续回复可能转述借用信息。跨入口仅传递首次此类引用之前的安全讨论，同一代后续普通回复也不会自动带入方案。 | test_plan_borrow.py 两类转述反例 |
| Spec | 领取准备时无法查询原件被标为缺项。按权限、不可用和临时错误提示，支持按文件重查，保留已领取记录及备注。 | shotOriginals.browser.mjs 注入 503，deliveryScope.browser.mjs --original-claim 核对领取、中断、过期和失权 |
| Spec | 明确失败且不能重试的局改输入被列为可恢复。先保护未决、保存和归档，再区分历史与普通可重试输入。 | test_appearance_input_state.py 在 SQLite 下核对四种状态，另验文件管理真实 Worker 路径 |

## 契约和回归

- 唯一文本冲突为 front/openapi.json。从合并后 FastAPI 导出并复核 1,217 个客户端文件，忽略末尾空白后一致。迁移头唯一，`c09b62000001` 接 `aa1101000001`。同步人物恢复工具的严格版本检查与前后端验收脚本。未改写既有迁移。
- 在合并点源码归档运行后端全量，3,702 通过、282 跳过、1 失败、5 条 Alembic 弃用警告。唯一失败为 test_dev.py 第 141 行。归档不含 Git 元数据，Worker 身份记录的 revision 为 null。带 Git 元数据的隔离副本在修复提交上运行 test_dev.py，10 项通过。未将两次合计为单次全绿。
- 修复版复跑画布助手、方案借用、候选输入、文件接口、原件导出、提交恢复、选角更新、画布处理、图片来源、验收返工、固定引用和存储配置，561 通过、40 跳过。另在隔离 MySQL 运行媒体恢复、助手恢复、上传和任务并发等 18 项通过。MySQL 与 MinIO 下文件接口、迁移结构比对等一组 29 项通过，其中输入状态反例仍用独立 SQLite。U04、U08、U12、SCOPE33 迁移专项 6 项通过。各组有交集，不加总或冲销跳过。
- Pylint app 10/10，后续收紧跨代引用后单文件复查 10/10。前端类型检查通过，lint 基线 14 项存量、0 新增，单测 157 通过。修复两处未翻译的辅助标签、编辑器定位依赖及独立浏览器脚本登记。generation-canvas-model-card-shell 保留旧键播种，核对旧键移除、用户草稿及原几何断言后通过。
- 在隔离 MySQL 与本地受控提供方下，planCastingDelivery.mysql.mjs --produce 及追加 --library 两路通过，结果集分别为 bf2016c3、0461f12a。planContinuityDelivery.browser.mjs --close-saving 通过，关窗后首次读取 200，历史 500 未复现。standaloneShot.browser.mjs 和 planAssistant.mysql.mjs --eligibility 通过，未补足第 15 票缺少的两个产品入口。
- fileAppearance.mysql.mjs 使用独立 API、实际 Worker、Chromium、MySQL 和 MinIO 通过。合成图片制样 3 次，成功输入 3b83ffa1 为历史，归档失败输入 cb952adc 仍可恢复。文件管理未增加生成请求。

全程使用隔离样本和本地受控提供方，未访问实际业务数据或调用真实模型。真实服务质量、费用、跨账号、历史读取失败原响应及未进入的后续票据不在本次签收范围。
