# 07: 提取与处理成果

**What to build:** 独立帧、音轨和处理版本可重用，动态取帧仍保护源视频。（S12a 用户故事 4、5、6、37）

**Blocked by:** 01

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 A、H。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。涉及生成时使用实际 Worker 和本地受控提供方。

- [x] 从同一视频主动提取并保存帧和音轨，分别从项目文件打开，核对可单独选用的内容、文件身份及必要来源。
- [x] 保存一份处理后的媒体，原件和处理版分别可读。对照未保存的处理预览，目录不增加正式文件。
- [x] 区分独立派生成果与仍须读取源视频的动态末帧、未完成处理。仅有来源记录不形成实时占用，实际依赖仍受保护。
- [x] 重开后核对独立成果不会随当前预览或来源选择变化。原视频另有真实用途时不因派生成功解除该用途。

## Comments

- 独立基线 `e6f42c0bf`，已核对 `303f00319` 祖先。目录 `/private/tmp/s12a-env/t07.hutOnF`，仅回环 MySQL 8.0.39 `e8a469229ecf` 和 MinIO `7098a632ab44`。初次检查 MySQL 尚未就绪，重试核对空库、无桶、映射及挂载后正式迁移和建桶。按 `backend/tests/support/file_media_access.py` 在 51207、41207 启动受控身份服务与 Vite，配置 S12A_API、S12A_FRONT、SYNTH_GRANTS，执行 `S12A_PENDING=1 node front/tests/fileProcessing.mysql.mjs`，提示 pending verified 后启动同环境的 `python -m app.task_worker`。普通复跑可先启 Worker 再省略 S12A_PENDING。仅本地 FFmpeg，不调用模型。
- 首败项目 `7a6b9ea2` 确认选帧后，手动卡额外占用源视频。修正后 `359f79c0` 保留视频卡、待处理音轨及尾帧。实跑 Worker 后 `c6c16d71` 的已完成音轨仍占用视频，改为只在音轨不可用时计入来源。项目 `0a3c047c` 删除画布后清单由四项降为一项，三个发布入口改为同事务登记独立 generated 和画布来源，`defce5e6` 复验保留四项。原删除测试期待清空全部关系，更新为仅剩本项目 generated，保留处理期间删除冲突和撤权测试。
- Chromium 样本 `b823fe22`，启动 Worker 前预览只有视频，确认后源视频有三个使用位置，删除返回 409。完成后仅视频内容和动态尾帧两处，删除仍为 409。音频核验先因编码首尾填充多计过零，改取中间一秒。音频选用走「添加媒体」菜单。样本 `f29c2f30` 的视频 `a15a4f47` 逐字节一致，项目文件分别打开红色 200 ms 选帧 `3af9626e`、蓝色尾帧 `1447c81d` 与 440 Hz 音轨 `551b9d0b`，检查各自来源卡与下载解码。取消 1500 ms 预览并重开仍选 200 ms，目录仍为四项。移除视频卡及连线，源视频画布使用清空，手动图片仍是当前输出，音轨和尾帧仅有来源，三份内容不变。删除画布后四项保留，第二客户端只读下载一致，撤权及异租户返回 404。新画布分别从项目文件重选图片和音轨并保存，重读编号一致。
- 检查 `uv run --no-sync pytest -q tests/test_generation_canvas_{processing,picked_frames,audio_processing,video_frames}.py tests/test_canvas_file_export.py` 25 通过。初次误列不存在的测试文件未收集，修正后旧删除断言 1 失败，更新后通过。前端隔离快照 `pnpm --dir front run typecheck` 通过。仅追加浏览器脚本，无 UI 或契约结构改动。`uv run --no-sync pylint app` 仍报既有 projects.py:244 E1101 和 chapters/tasks.py:431 R0916。未重复并发跑后端全量，未验证真实多账号、所有并发时序或 S12b 完整删除。未迁移旧处理成果，缺独立归属的历史记录交 34 核对。
