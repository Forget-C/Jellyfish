# 54a6b65de 最终版复验

冻结提交 `54a6b65deefabcb0a66f6f34ae2b02b874c29439`，在干净的 s12a-t41 执行 `bash /private/tmp/s12a-env/suite.sh batch 54a6b65deefabcb0a66f6f34ae2b02b874c29439 all`。全程同版，沿用[首轮隔离条件和入口](runs.md)，[规格审查](spec-review.md)与[规范审查](standards.md)的限制继续保留。批次 `/private/tmp/s12a-env/batch41.jx91Mv`，表中每轮目录与批次同级。按 suite/manifest、阶段日志、api.log、init.log 及 stop 复核。36 轮、41 个 Node 阶段退出均为 0，72 个容器编号独立。每次先验空库无桶再正式迁移，当前 OpenAPI 字节相同。旧版仅制样与回读。下表 ID 为阶段日志中的样本前缀，可能是原件、画布或任务。未打印 ID 时取本轮 API 中的文件编号示例。

四轮有模型配置读取 500，均为 model_settings.uq_model_settings_tenant 唯一键冲突 1062。文件路径断言完成，配置读取仍失败。本次无生产修改。首轮两处测试中断已复验，项目精确链接、乙空目录、拒收文本及设置预览完成，离线重试后从 48/69 继续至 69/69。新增移除刷新与全局移除断言也完成。

| 入口 | 目录 | 退出为 0 的阶段 | 样本前缀 | API 500 |
|---|---|---|---|---|
| projectFileOwnership | t41.k2QrAE | current | 480c6b41 | — |
| personalFiles | t41.nFCtuB | current | 3f2d3d05 | — |
| fileLayouts | t41.lIaKPH | current | b8ff7015 | GET /api/v1/llm/video-generation-options |
| fileMedia | t41.A1K6wo | current | 5deafff9 | — |
| fileSearch | t41.diBLbT | current | 5e4b8ff3、93ad3507、ccebb225、48f50fe4、3abb259c、1fcb8137 | — |
| fileUsage | t41.RZwRl8 | current | 1877dc79、04ec94cc、24411b64、47f0d88f、14b00b7e、281b693d | — |
| filePosition | t41.9swgug | current | 0784e08d、b353c7d2、2cbecce1、41fe896b、03dfb85c、4fefbb77 | — |
| filePaging | t41.HeKpYg | current | 1ccb2acf | — |
| fileJoin | t41.wmJFXf | current | 70810080 | — |
| filePicker | t41.TVNsyj | current | 522cb5d3、cee02f4f、71b5a11f、d3f870bf、0af323c3 | — |
| fileCopies | t41.6E9mj1 | current | b0289f93、5d1ae4a9、3631bf9d、47eb786b | GET /api/v1/llm/video-generation-options |
| fileReplay | t41.SNNE6z | current | 68dd7594 | — |
| fileRemoval | t41.rT9Xcd | current | 628f89f6、e37b7f34、082dfd6d | — |
| fileGlobalRemoval | t41.xq7ohm | current | ce2fa2ae | — |
| fileProjectDeletion | t41.gltJ3p | current | c58f1411、42614629、9fb70e72、8771347d | — |
| fileDeletion | t41.jMhbO5 | current | ee549304、f794b420 | — |
| fileAssetLocations | t41.Ng4kOF | current | fcd83f44 | GET /api/v1/llm/video-generation-options |
| fileFixedLocations | t41.WtnYp6 | current | fd200926 | — |
| fileSourceIsolation | t41.GgkLZk | current | 2f860f9e、4be0efb7、de9d6d9a、25f91513、6202d967、994c8d7c | — |
| fileHiddenUsage | t41.lyVbAz | current | 0376bdf9、9c8d443e、4efcd5dc、ef1fabd2、ae5a9ffd | — |
| fileOwnershipRace | t41.mYra6D | current | 832ba6db | — |
| fileGeneration | t41.QQExCT | current | 1b9f5833、56ab4e2b | — |
| fileCanvas | t41.iatroA | current | 6404362e、65312431、6a5f7500、ba836ddc、bbc0bbf3、8a8e174c | — |
| fileRanges | t41.DruZAj | current | 18e802bb、763df783、8ad4c287 | — |
| fileCanvasReturn | t41.qnrApR | current | 817daab4、78d7149d | — |
| fileReturn | t41.kkA72k | current | dbf64217、7d728b17、2e8a22d9、2028eade | GET /api/v1/llm/model-settings |
| fileCanvasDeletion | t41.2jY2jD | current | 7128fbd5、affc7693、76e1a3a8、6e15bd8d、7da6bbea | — |
| fileChapterRemoval | t41.lW3MFF | current | 126533e1、3eed8d21、9561636f、29db9ea3、dd62110b、93ff0622 | — |
| fileProcessing | t41.d3snti | current | 154ca68b、14b49ba4、be3a2870、57b7ab43、d4abad01 | — |
| fileFreeCanvas | t41.sQug5M | current | 723cb7cc、a50b9dff、01dcd365、1017bef9、79b41d5a | — |
| fileDeletionState | t41.0BvjGL | current | 0ace797e、01d4c705、c0ddc7f5 | — |
| fileCanvasInterrupt | t41.R78ns0 | current | bbe808d8、3c2409cb、c7cdf885、e77d73a9、6fd626d1、7ff36c0b | — |
| fileDeletionRace | t41.AAv3yc | current | 3b89b64d、5677432a、c9caa45d、ae53e1dd、448084eb、d813fe50 | — |
| fileLegacy | t41.XZZR3Z | seed、legacy、reopen、original | 6efa0e96、201ff828、146d9690、6d94f17d、eb44fbe1、d87c6998 | — |
| fileProcessingLegacy | t41.f8EQVt | seed、verify | 4cff6f4e、3fdcb64d、2926b5de、6ae17f7d、e90d789c | — |
| fileTwoProjects | t41.lm7Dqh | seed、current | 853521ef、709d15dd、9f3a4a24、bef17809、d9c700dc、d9e1a17f | — |

## 逐项判断

[故事](stories.md) 68 条限定通过，10 条缺证、2 条受阻。[验收](acceptance.md) 141 项限定通过，20 项缺证、3 项受阻、1 项待联验。虽与首轮之前的历史勾选总数相同，具体项目不同。未改写其他票勾选。两目录[布局](layouts.md)各 40 次，操作为模拟触控、鼠标或聚焦后键盘激活，未验真机。

- A 仍缺独立派生缩略图。B 新旧街景各核两端归属、卡片和字节。C 再生成、另存和仅历史分开。D 资产、卡片和任务后页返回、同名失效以及失权通过。E 翻页复验通过，未知大小缺证。F 共享与独立副本已区分，缺全部业务资产不复制组合。G 乙备选和在用均保留。H 卡、画布、章及项目删除后合法权益与重开通过。I 受控撤权已验，独立缩略图及签名地址缺证。J 普通删除已验，真实固定记录受阻。未进入真实账号、MCP 浏览器、真机与未交付模块，不抵算全域结论。
- 交错 1、2 按 33、34 复验，正式迁移后同桶隔离，隐藏 0→1→3 未改变受限观察，未知登记恢复。3 的授权时间按 UTC，媒体 07:42:39.534 仅乙、40.261 无，加入 07:46:04.735 降来源、05.646 降目标，副本 07:47:18.423 撤来源。自由画布 08:01:26.525 仅乙、28.253 无。任务 1017bef9 缺输入，提供方实收 0，重选 79b41d5a 实收 1 且请求图片字节对应。未签发的地址无法核实存续。
- 交错 4 的原件 832ba6db 同加乙、分加丙丁、丁重放、乙先移除、丙先保存分别重叠 46.585、27.238、2.408、13.874、22.053 ms。前三组双 200，乙 200/403，丙 201/409。最终甲丙丁，位置甲丙，一份原件。5 的加入先、删除先、场所先、删除先、运行先分别重叠 38.060、30.212、14.064、25.037、33.097 ms，依次 200/409、200/410、201/409、200/410、200/409。任务实收从 0 到 1。八件中仅 5677432a、ae53e1dd 消失。独立删除状态轮的前后摘要只少 0ace797e 的 229 B 原件，未推断释放空间。
- 交错 6 的运行输入 7ff36c0b、待交接 11bcdefa 和排队 306d08f6 受到保护，中断继续保留。删画布和章节后旧请求不能恢复内容。远端回调未进入。视频 14b49ba4 的手选帧 be3a2870、动态尾帧 57b7ab43、音轨 d4abad01 分开核实。历史及真实固定记录的释放限制不变。
- 生成轮第一次实收一请求两图，预览及重放未增加，含后续独立生成和失败共三次。返回与删章轮各保持一次。未设提供方或无明确计数的管理路径均未知。沿用[接入与复建条件](coverage.md)，两份下游交接另行安排。
- 双项目新原件 46406f0c 从 50c9e07c 加到 65566459，解除甲后乙仍有卡片。旧原件 853521ef 从 1de6ee90 加到 fbda7f48，解除两处后按 f17f2e25 查证回执，乙只留归属。旧版制样实收两次，当前两段管理全过程实收零次。

## 同生产版补验

沿用 54a6b65de 的生产代码。仅追加测试及证据，未重算两轮历史。每次在干净专树以对应完整 SHA 运行 `bash /private/tmp/s12a-env/suite.sh batch "$sha" 用例名`，下列目录均位于 /private/tmp/s12a-env。各自复核新空库、无桶、正式迁移、契约和容器停止回显。用例不代表真实账号或下游联合验收。

- `8e75a6121` 的 [fileDeletionState](../../../front/tests/fileDeletionState.mysql.mjs)，batch41.6SUbbf，t41.Pjov0g。画布 32518da0 的封面选图尚未保存，另一标签页提示保存或放弃，原件仍可读。取消后读回未写入。项目封面独立重复提示，另一浏览器上下文删除受理后，旧选图保存失败并提示重选，简介保留，重选后重开成功。同一 q=f6e654bb、usage_status=unused 先命中 c5bc8ae1，受理后为空，Worker 完成后只命中同名新件 e17b6a3f。前后对象摘要仅少原件 229 B，邻租户 24320732 保留。Node 退出 0，延迟启动已进入。
- [fileGeneration](../../../front/tests/fileGeneration.mysql.mjs) 首次补验 `bd7dc9047`，batch41.p8l6g9，t41.JkyujO。来源项目 c9c85867，原件 4be0e063，重复加入后位置和实收对照通过。追加目标选用后，`1fa512652` 的 batch41.5AUCMt、t41.sl3MxD 退出 1，演员列表返回空图片位置及 24341fcb。原断言把空位置也当成文件。改为核实选用前后实际文件集合和创建回执。
- `fe1f11566` 的 batch41.8szBhl、t41.CNsEKn，Node 退出 0。甲 0fc41b27 含演员、角色、双参考、服装、道具、章节、分镜配置草稿 2543ef35 和已执行画布。两次制样生成后对原件 2cbe1440 加入乙 0fc41b27-reader 并重试，返回 true、false。两端各一份同号件，全局仍四件，甲的非空任务和画布位置不变，乙无上述实体和章节，未取得甲任务。乙读者下载字节一致。加入期间提供方实收仍两次。另行触发一次失败生成后，乙手动建演员并选用该原件，实际图片文件从空变为该件，实收仍三次。分镜覆盖配置草稿，不含下游正式拍法或选片。
- 追加后[故事](stories.md) 71/80 项限定通过、7 项缺证、2 项受阻。[验收](acceptance.md) 146/165 项限定通过、16 项缺证、3 项受阻。[交接说明](handoff.md)已提供，S05a 和 S12b 联验待各自交付。前两轮结论、配置 500 及外发计量限制仍保留。
