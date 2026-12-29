# 49: 独立选帧和音轨保留

**What to build:** 在八秒视频第七秒取帧并另存音轨，解除真实依赖后释放源视频，衍生物仍可读。（S12b 用户故事 41、42、43、44）

**Blocked by:** 44

**Status:** ready-for-agent

**规格对照**　D-04、D-05

**验收边界**　从真实浏览器中的业务位置与文件入口双向核对，经公开 API、隔离 MySQL、私有对象存储和实际 Worker 重读。交付与制作分别用 S09b、S10b 实际成果，独立试拍只作对照。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 从八秒视频第七秒固定取帧并独立保存音轨，记录来源、时间点、归属及各自独立文件身份，验证可分别读取。
- [ ] 对照只存时点、动态末帧和未完成提取仍需保护。解除全部真实用途后，用户可明确释放符合资格的源视频。
- [x] 源视频完成删除后，独立帧和音轨仍可打开、下载并按各自实际使用继续受保护，后段固定首帧未被重选。

## Comments

- 基线 6dc1c95e2，起点 d99492761。前置 44 的 yJoIvcek 已实证历史输出浏览器本人确认、选片竞争和 Worker 单件清理。写测试前核对 D-04、D-05，沿用 S09b 配对交付、S10b 两段制作和独立试拍对照，Chrome、公开 API、独占 MySQL、私有 MinIO、实际 Worker，只用本地合成视频与受控提供方。
- uxSR8rpE 独立依赖副本的相对链接失效，改为本机只读包链接。mJz97PP3 带音轨 MP4 经管道解码报 partial file，制样指定 faststart，时长取视频流。vaVl4tS9 首个业务失败，第三版 f21c4e3d 已无画布用途，历史生成输出与两条历史处理输入共存，eligible 但 can_request_deletion=false。沿用任务状态、项目权限、备注与报告、锁内重读和删除回执，仅核清全部输入为画布处理 source_video 第 0 项的历史输出才放行此组合。
- D6RbkCrb 退出 0。八秒第三版 26bc5356 在 7000ms 固定 a595ca69，提取音轨 ac845a10 并独立保存内容卡。待提取与动态末帧均有使用位置，删除 409。完成后动态末帧仍占用，音轨可独立读。移除处理卡并发布第四版，文件入口确认后仅减少 generated/d982587dc8b9480abd1bf7bd461ffc37/0，重放成功，源下载 410。衍生物归属 canvas-project，各自删除 409，重开下载逐字节相同、FFmpeg 可解码，预检后段首帧及来源不变，管理新增生成调用 0。
- 缺证沿 23 的 uF7SOEQC。公开入口未确认时没有已存时点，确认时图片和时点一起写入，无只存时点的合法样本。动态末帧也有当前输出保护。待兼容样本或相应入口可用，沿 --pending-frame 排除其他保护重核，未改库伪造。
- 重建沿 44 的 Node 24、Chrome、FFmpeg、独立 TMPDIR 和无业务 .env 环境，独占 33249 的 MySQL 8.0.39 空库 jellyfish_check_s12b49_秒时间戳，39349 私有 MinIO 空桶 jf49-同时间戳，Vite/API 41249/51249。根目录执行 node front/tests/planShot.browser.mjs --five-versions --derived-media，临时入口 bash /private/tmp/jf12-49-run。
- S01b 18 无智能采用、拦截或恢复变化，不读 Trace。S02g.2 20 新增文件详情中仅针对历史输出混合输入的 TaskInput 与 Task.kind 核对，状态仍走 TaskQueries，未改通用任务、引用、迁移、公共模型或 OpenAPI。切表后同版复跑 23、44、49，核对来源任务、输入角色及序号、在途和历史状态、删除与重开。
- 合入 5602af998 至 2486f42eb，保留 46 的备注判定。WXwzP6wj 浏览器可播放，播放初始 duration > 7.9 断言失败。对管道生成的 VBR MP3 改用实际播放进度及独立 PCM 样本计数。gY7Fs48G 退出 0。44ee77e8 只减少 generated/085d167772c3407bb664c3ef0f2f26f5/0，清理后来源任务清单不变。c27e4a05 浏览器原图解码成功，d6174718 播放进度超过 0.1 秒，8 kHz 单声道解码时长距八秒小于 0.1 秒。初始时长显示精度未修订。两件均保留，管理与清理生成零新增。
- 合并前后各 84 passed、2 项弃用提示。沿 44 的隔离 Python 入口，独占 33299/39399、jellyfish_check_s12b49py_时间戳、jf49py-同时间戳，执行 python -m tests.isolated_mysql migrate 后以同入口 pytest -q tests/test_file_access_api.py tests/test_file_deletion_api.py tests/test_files_catalog_api.py tests/test_studio_files_service.py tests/test_generation_canvas_{audio_processing,picked_frames,video_frames,processing,saved_media,lifecycle}.py tests/services/test_task_files.py tests/services/test_file_cleanup.py。临时入口 bash /private/tmp/jf12-49-py。uv run --frozen --no-sync pylint app 10/10，合并后 file_locations.py 10/10。typecheck、productionJourneys.test.mjs 3/3、git diff --check 通过，定向 ESLint 0 错误 15 日志警告。保留 Vite CSS、动态导入与 Node 弃用提示。

- 533d55a6b 补验。egd5cm51 只清第三版 e2cd83d7，下载 410。7000ms 帧 ced74cc0 和音轨 826d44e6 的保护、下载、预检、播放与解码通过。仅动态、仅时点仍缺证。 首败与复建见[补验索引](../evidence/final.md)。
