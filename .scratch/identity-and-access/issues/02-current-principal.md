# 02: 默认身份与工作区展示

**What to build:** 从可信入口取当前用户，顶部和设置显示 Admin，身份未知可重试。（S02d 用户故事 1～4、6、134）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**交付范围**　A 身份与权限协议。

**验收边界**　从现有工作区及独立入口用真实浏览器、当前用户公开接口和生成客户端核对。

- [x] 默认实现仅认可默认租户 default 与用户 admin，显示名 Admin。用户标识为 1～64 字符的有效非空白值，身份不可变，管理员标志只属于当前租户成员。无需登录或创建用户、租户和成员表。
- [x] 异步 IdentityProvider 支持从可信入口获取当前主体及按原用户与租户恢复。通过 GET /api/v1/users/me 只返回稳定身份与必要展示信息，前端参数不能改绑。未知、失效和服务异常不得回退管理员。
- [x] 工作区预取与独立入口按需加载共用内存状态，合并并发请求，刷新重新核实。失败可重试，无需定时轮询，保留不依赖身份的功能且不触碰私稿。
- [x] 顶部与设置一致显示 Admin 和本地化管理员身份，去掉无效昵称及角色编辑。重开后语言、外观等设备偏好不变。

## Comments

在基线 `41aedcb49` 完成 `app.core.identity`、`app.api.identity` 及只读当前用户接口。通过 `get_identity_provider` 注入，恢复用 `resolve(tenant_id=..., user_id=...)`。前端 `loadCurrentUser()` 合并请求，显式传 `true` 重核。身份读取本身不访问私稿。业务暂存读写门禁和失权清理仍须按 55 及后续票据逐入口验证。

- `pytest -q tests/test_current_user.py` 12 项通过，含客户端改绑无效、原绑定恢复、无效标识和四种失败。Pylint app 10.00/10，沙箱禁止持久化评分缓存。前端 typecheck 通过。
- 8000 已占用，未访问。使用本树 `python -m init_db` 初始化隔离空 SQLite，用本机 18202 API 获取 OpenAPI 后执行 `pnpm --dir front run openapi:gen`，忽略未改契约的生成文件尾空行。
- Chromium 访问 19202 Vite，直连上述 API。首次打开设置只发一次身份请求，顶部菜单与页面均为 Admin · 系统管理员，无昵称输入框。切换 English 后显示 Admin · Administrator。刷新设置、直接进入独立画布分别阻断一次身份请求，再点 Retry，均真实请求成功，累计五次。此处验证独立路由取身份，未用真实画布私稿。
- `appearancePreferences.browser.mjs` 另用原隔离界面夹具通过设备语言、外观、画布偏好和存储不可用回归。同步更新 shellAcceptance 的旧保存步骤，未运行其整套旅程。真实多账号与业务权限不在本票判定范围。
