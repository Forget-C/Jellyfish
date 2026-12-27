# S02e.4 集成前端复验

用 git archive 分别导出 b75150e39568b067e6a95d7534d9d7822ec25933 和 3d074dc0d8c5ee0ae4bee955a2e799f1a486ed2a 的 front、backend。独立 HOME、TMPDIR、UV_CACHE_DIR，无 .env，使用现有依赖和 Chromium 缓存，测试使用回环、合成项目、隔离 SQLite 和存储。Python 3.12.7、Node 22.21.1。uv pip check 检查 130 包通过，uv sync --frozen --dry-run --group dev 在沙箱内因 macOS 系统配置空对象崩溃，沙箱外离线核对仅本地包路径变化。preflight 通过 Python、媒体、监听、前端依赖和 Chromium。

首次复制 node_modules 时 pnpm 相对链接失效导致缺 tsc，修复临时依赖链接后 typecheck 退出 0。浏览器首次沙箱监听 EPERM，允许回环后系统 Python 缺 uvicorn，显式指定项目虚拟环境后通过预检。

- 集成 test:workbench-ui 首次有效启动在 chapterSemantic.browser.mjs:29 首次 goto 等待 load 超过 15 秒。重跑在 :31:36 等待「理解尚未保存」15 秒超时。固定基线独立运行 chapter-semantic 同样在 :31:36 超时。两份隔离库执行 `select kind,status,stage,error_code,error_message from tasks;` 均见 chapter_analysis / failed / finished / submission_failed / 任务处理失败：AttributeError。套件首例失败后其余 99 例未在该命令执行。
- 单独在基线临时副本 app/task_worker.py 的「任务处理失败」格式化前加 traceback.print_exception(error) 诊断重放。tests/generation_canvas_runtime_browser_server.py 的 ControlledModel 经 source_agent.py:476、chat/harness.py:38、deepagents.resolve_model 进入 provider_profiles.py:319 的 spec.partition，报 AttributeError: 'ControlledModel' object has no attribute 'partition'。诊断未纳入通过计数。
- 76 在 backend 运行 python -m tests.agent_validation.scene_delivery_browser 退出 0。待答与交付两组分别断言业务文字 4、13 笔；控制通道另计。两组 Worker 和 API 正常停止，未见 ASGI 取消、no active connection、Traceback。此前异常未复现，原因未确认。仍有 Vite CSS 嵌套、动态导入及 Node util._extend 弃用警告。

重放前准备无 .env 的独立导出、可解析的前端依赖、项目 Python 虚拟环境及浏览器缓存。在根目录用清空继承环境的 shell 运行，PATH 放虚拟环境 bin、Node 22、pnpm、uv 和媒体工具，设置 UV_PROJECT_ENVIRONMENT、CANVAS_TEST_PYTHON 为虚拟环境目录和其中的 python，UV_OFFLINE=1、PYTHONDONTWRITEBYTECODE=1、PLAYWRIGHT_BROWSERS_PATH 为缓存路径、PLAYWRIGHT_CHANNEL=chromium，HOME、TMPDIR、UV_CACHE_DIR 分别指向会话临时目录或子目录。检查 18276 空闲，其他用例由 runner 预检端口。

```sh
pnpm --dir front run typecheck
pnpm --dir front run test:workbench-ui
node front/tests/run-browser.mjs chapter-semantic
(cd backend && python -m tests.agent_validation.scene_delivery_browser)
```

## 逐项复验

用 `node front/tests/run-browser.mjs <用例名>` 分别运行以下 7 项。shooting-editing、task-center-locale、storyboard-appearance-description、storyboard-partial、workbench-ui 单例通过。后者仅为同名单例，完整套件仍失败。

- shooting-preparation 在集成与固定基线均第二轮初始化时报 providers.tenant_id, providers.provider_key, providers.name 唯一键冲突。runner 设置固定 JELLYFISH_BROWSER_OUTPUT，双轮共用 browser.sqlite；runner 清单所列 16801/17801 与脚本默认 16807/17807 不同。检查实际端口空闲，在集成副本不设置 JELLYFISH_BROWSER_OUTPUT，执行 `(cd front && node tests/shootingPreparation.browser.mjs)`，由 browserOutput 每轮创建新目录，完整两轮退出 0，依次 missing 1、confirmed 1。
- storyboard-draft 集成两次、固定基线一次均在 storyboardDraft.browser.mjs:238:10 失败。触屏选段编辑中按 Shift+ArrowRight 选取「🌧雨。」首字符，预期 selectionStart/End 为 [0,2]，实得 [0,0]。未改既有断言。上述同现仅证明基线有相同失败，未覆盖失败点之后的断言。
本轮临时导出、合成库、浏览器目录和缓存已清理。
