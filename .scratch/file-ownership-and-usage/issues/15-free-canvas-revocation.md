# 15: 自由画布撤权

**What to build:** 失权后保留位置并允许重选，阻止继续取材和外发。（S12a 用户故事 52、53、54、56）

**Blocked by:** 02, 03

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 I。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。涉及生成时使用实际 Worker 和本地受控提供方。相关授权或交错用同一公开路径配隔离 MySQL 和对象存储补验。

- [x] 从自由画布选择已获准的项目素材并保存，重开能读取，未由这次引用自动取得永久授权。
- [x] 撤销一条依据时按剩余有效依据读回。失去最后依据后保留引用位置和合法结构，标明不可用并允许重选。
- [ ] 旧引用不能继续用于下载、生成取材、新签发或外发。按受控接收方实收确认无未授权传输，先前已签发地址另记。
- [x] 检查现有 MCP 和媒体取用入口，项目私有文件不能因自由画布引用而获得额外访问范围。重选合法素材后其余编辑仍保留。

## Comments

- 基线 `9e5fb83e5`，已核对祖先 `303f00319`。在 `/private/tmp/s12a-env/t15.gKC92t` 核对 MySQL 8.0.39 `f12afbaa3a7f`、MinIO `e5055807c639` 回环 33215、39215、匿名卷、空库和无桶，正式迁移和建桶后启用 51215、41215。按 file_media_access.py 配置，Node 18 无法运行 Playwright，改用 22.21.1。运行 `node front/tests/fileFreeCanvas.mysql.mjs`，在 revoked 提示后于同环境 backend 启动 `python -m tests.support.file_media_worker`，注入与浏览器一致的成员和项目资格。默认单用户 Worker 无法恢复 operator。
- 样本 `71c8d706` 选择、保存、重开和第二依据读回通过。首败 `aa85cdf1` 等待详情“失败”文字超时，公开任务结果已返回 input_file_missing。改由任务结果判断终态，浏览器仍核对文件不可用与重选。样本 `07f44982` 通过。现有行为满足所测路径，无生产修改。
- 最终样本 `055c9cbf`，自由画布 `2283fcb5` 选择甲乙共有蓝图 `73657a12`，撤甲后仅见乙并逐字节读回，采用后提交。撤乙后文档不变，详情、下载和缩略图 404，排队任务 `fab164c6` 取材失败，受控接收方实收 0 次，旧预检重新发起返回 409 PREVIEW_STALE。Chromium 重开显示“文件信息不可用”，原卡改选丙红图 `d7e97a6f` 并重开，连线和模型卡完整保留。任务 `f91f2679` 成功，接收方仅收到一次 /images/edits，唯一输入解码与丙图逐字节一致。
- `pnpm --dir front run typecheck` 通过。backend 运行 `python -m pytest -q tests/test_canvas_mcp_media.py tests/test_canvas_mcp_generation_inputs.py tests/test_canvas_mcp_file_export.py` 7 通过，扩展首个文件后单跑 1 通过。公开 HTTP 保存项目原件后 MCP 读取画布被拒，媒体列表不含该图，直接预览 404。此项沿用独立 MCP 测试装配，浏览器环境关闭 MCP。未覆盖真实账号、所有媒体。图片提供方使用内嵌数据，未产生限时地址，缺新签发及先前已签发地址的实际验证，第三项保留未勾选。
