# 33: 部分删除与短暂故障

**What to build:** 分别模拟原件或缩略图单侧失败，只重试未完成部分，整件完成前不报成功。（S12b 用户故事 73、75、77）

**Blocked by:** 32

**Status:** ready-for-agent

**规格对照**　I-03

**验收边界**　通过文件管理和公开 API、隔离 MySQL、一次性私有对象存储及实际 Worker，按原申请、业务重开和存储对象前后差异分别核实。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 先复现短暂存储故障及自动重试，再分别让原件和独立缩略图只有一侧处理成功。
- [x] 部分完成时原申请仍可查，文件保持停止新使用，不报告整件已删，不把暂时不可读视为完成。
- [x] 恢复后只接续未完成对象，核对原件及附属对象各自最终结果，无新增授权或重复释放。

## Comments

### I-03 单侧失败与自动重试

- 已核 32 的 t32.NSdOEv 和同版清理路径，独立预览、同键及共享引用已有对象对照。沿用已确认边界，Chromium 从文件管理受理和重开，公开 API 核实文件状态、读取和新使用，真实 Worker 经本机故障代理，直连私有 MinIO 独立清点。仅在一次性 MySQL 补造上传无法指定的旧缩略图关系。管理和清理不得触发生成。
- 首败 `tests/test_file_deletion_api.py` 三例。原件失败未处理预览，预览失败和结果登记中断均重复删除已完成对象。逐键调用既有存储元数据接口，明确缺失才跳过，单侧访问失败继续核对另一侧，仍有失败不写整件完成。原三例复验通过，登记中断的实际进程复验另见 35 等关联票。
- 联验环境初败 t33.4o68yr 的本票前端副本相对链接失效，修复本票路径。t33.NNz2tc 的同步清点阻塞同进程代理，停止本票进程后改直连隔离桶清点，两次均不计业务通过。
- 复建沿用 [隔离环境](../../../backend/tests/support/file_media_access.py) 取后缀 33，MinIO 映射 38233，仅 init_storage.py 使用该直连端口。API 与 Worker 使用 39233，先不开 Worker。在根目录以 S12A_FRONT、S12A_API、S12A_PYTHON 指向本轮前端、后端及带 boto3 和 pymysql 的解释器，执行 `node front/tests/filePartialDeletion.mysql.mjs`。出现 pending, verify storage 时在 backend 执行 `python -m app.task_worker`，保持运行至脚本结束。脚本控制短时 403，按原件 DELETE、预览 DELETE、原件 HEAD 分别拒绝并恢复。
- 合并 21、22 后 f0faa753a 复验 t33.ZDEuhu。3 份浏览器申请对应 3 原件和 2 独立预览，API 共收到 3 次文件 DELETE。首轮 2009ec53 仅删预览，13dde410 仅删原件，ff1cb9fd 元数据读取失败仍保留原件。桶内剩余 3 键逐一匹配，重开三件均显示正在删除，原申请 pending，下载与预览各 3 次 410，画布采用 3 次 422 INVALID_MEDIA_FILE。解除故障后同一 Worker 下一轮完成，原三件 deleted 且重开显示文件已删除。存储从 5 到 3 到 0，5 个不同键各 1 次成功 DELETE 204，受控提供方实收 0。
- S01b、S02g.2 交接只涉及已受理文件的存储核对，每轮每个候选对象多一次 HEAD，沿用存储契约的 StoredFileMissing。无新增业务引用、SQL、迁移、公共模型、OpenAPI 或任务读写，判定不读取 Trace。任务切换后按上面步骤复验。未验证整个桶不可用却返回对象不存在、持续故障可见原因、多 Worker 竞争及物理空间，分别需另核存储错误语义、34、35、59。
- 后端定向回归 tests/test_file_access_api.py、tests/test_file_deletion_api.py、tests/test_studio_files_service.py 在临时桶 21 通过，另 2 项需要 MySQL 行锁，pytest 未单设行锁库故跳过。上面浏览器和 Worker 使用独立 MySQL。前端 typecheck 通过，定向 ESLint 仅三处测试日志警告。PATH 无 uv，使用同一虚拟环境 python -m pylint app 10.00/10，沙箱拒写 Pylint 缓存。

- 审查复验。f7430fcc7 持锁后按键重查共享持有人并核完同前缀分页。t96.Gtovle 私有桶保留两个邻件和共享对象，故障及迟到共享登记另见清理测试。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。

- 533d55a6b 证据核对。t33.ZDEuhu 三件五键两种部分失败及 HEAD 故障，五次 204。各轮版本与未重验范围见[审查后验收](../evidence/final.md)。

- 533d55a6b 补验。t33.acXluB 三件部分故障，桶键 5→3→0。下载及预览六次 410，绑定三次 422，五键各一次 204。后端 23 通过。 首败与复建见[补验索引](../evidence/final.md)。
