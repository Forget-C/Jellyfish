# 03: 项目权限与操作边界

**What to build:** 统一判断无权、只读和操作资格，区分暂时不可核实的情况，管理资格不扩大批准范围。（S02d 用户故事 5～10、12～14、76、134、139）

**Blocked by:** 02

**Status:** ready-for-agent

**交付范围**　A 身份与权限协议。

**验收边界**　复用可信主体协议与实际业务授权契约，正式默认绑定和隔离受控主体分别核对。

- [x] IdentityProvider 与 PermissionPolicy 可独立替换。用租户 A 管理员、操作者、读者、无权者、租户 B 管理员及同用户不同成员资格对照，确认最高资格不跨租户。
- [x] 用可信的资源类型、标识、租户和实际项目判断。新对象按父级或租户创建目标。非法动作、错配归属和伪造主体均不放行，明确拒绝与判定异常可区分。
- [x] read 对应读取，create、update、delete、execute、cancel 需操作资格且包含读取。对照纯检查、签发修改凭据的预演及消耗模型的报告，不增加项目内逐项配置。
- [x] 验证管理员通读整章但只允许改选段时仍受限，接管、批准、预算及引用条件独立生效。纯维护限原职责，缺失发起人不得冒用维护身份。

## Comments

在 `90d7c72c7` 基础上按 A 契约核对。请求由 `app.api.permissions.get_permission_policy` 注入，Worker 和服务接收 `app.core.permissions.PermissionPolicy`。只允许可信入口取得主体。业务在受限会话查实父链后构造 `PermissionResource`，已有项目自身的两个标识相同，创建下级传父级，新建项目传 `new_project` 和租户。调用 `await policy.allows(principal, action, resource)`，明确拒绝返回 False，暂不可判抛 PermissionUnavailable。纯检查用 read，签发修改凭据用 update，模型报告用 execute。资源权限不传递审批、编辑权或预算，协议没有系统维护提权动作，缺失主体拒绝。纯维护不进入普通业务授权通道。

- 红绿验证依次覆盖默认绑定、非法目标、新建项目、受控双租户项目权限及判定异常。隔离受控策略复用 ProjectPermissionPolicy，读者仅 read，操作者允许六种动作，同一用户在 A 是管理员而在 B 只读，伪造管理标志不放行。
- 34 项通过，覆盖 test_current_user、test_permissions、test_selection_scope、审批申请人和异资源拒绝、章节引用校验及离线评估预算未知回执和不安全请求阻断。另用临时 SQLite 与完整 ASGI 应用从 users/me 核实管理员，分镜草稿 open → take 后旧窗口 PUT 为 409，新窗口保存成功。Pylint app 10.00/10（uv run --no-sync 复用已有依赖）。
- 此处仅证明授权契约与既有业务约束各自成立。任务来源持久化、受限维护入口及逐业务真实父链、预演、模型外发、运行中撤权等由后续接入票和 V1～V6 补验。未验证真实多账号。
