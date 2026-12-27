# 70: 窗口接管与旧答复

**What to build:** 竞争接管只保留一个编辑处，旧保存和旧答复不能覆盖，原任务可追查。（S09a 用户故事 69、122、123、124）

**Blocked by:** 28, 65

**Status:** ready-for-agent

**验收边界**　经真实业务入口和公开接口配隔离 MySQL 复现交错。任务沿用实际 Worker 与本地受控提供方，核对各方回执、受控端实收及独立重读，不调用真实模型或媒体。

**规格对照**　D-08、I-02

- [ ] 两个窗口同时竞争同一方案编辑权，服务端只接受一个当前编辑处，方案与画布的编辑资格分开核对。
- [ ] 原窗口停止自动保存，迟到的旧写入和旧问题答复均不覆盖当前内容，允许核对的未存文字仍能找回。
- [ ] 在受理后接管并送回原任务结果，仍可查原发起人、依据、进度与消耗，接管不转移他人未用授权或擅自取消任务。
- [ ] 交换接管、答复、保存与返回次序，从独立会话核对正式内容、候选及待办归属，未出现双写或跨方案混用。

## Comments

### S09a 70 竞争接管与回执

以 28 的公开批量答复、65 的编辑权与暂存为前置，沿用故事 69、122～124、D-08、I-02 的浏览器、公开 API、隔离 MySQL 和真实 Worker 受控提供方边界。起点 afddce61e，2cc6a4211 复现，3a9e8e776 修后验证，6170fefb5 仅追加 80 记录。实现 2d12aacf0，沿用 58 的 recording_result，仅对分镜局部修正终结放开方案修订比较，保留发起人、执行资格、工具、追加修正外发和采用前核对。未改公共契约、客户端、迁移或其他执行类型。

- 70.1 部分。两个新浏览器上下文用同一所见版本并发点击接管，回执仅一方 writable，落选方提交 409。独立重读画布列表未变，未创建画布或卡片。未实测已存在画布的编辑资格互斥，不将列表不变当成双向验证。
- 70.2 已验样本。暂停原窗口真实方案名称自动 PUT，确认失权后放行，409。原窗“核对并复制输入”可读“原窗口未存文字”，到全程结束仅见一次自动 PUT。旧凭据提交采用答复 409。首轮新窗未展开设计进度，等采用超时。第二轮准备阶段刷新后采用合格分镜按钮禁用超时，未定位原因，后续刷新前等原窗明确在编辑并在新窗展开进度。关闭重开恢复沿用 65，未复跑全量离开组合。
- 70.3 部分。提供方收到声音修正复查后阻塞，在接管后手改同镜声音再释放，首次任务 8f7ef561 进度 0 而非 100，隔离库诊断 failed、task_access_denied。修后 --takeover-edit 章 b38d3e1a、方案 3902b4d9、任务 9c0baac0，独立会话重读原发起人、方案版本、依据、镜头及汽笛渐弱候选，进度 100，未取消。任务初始 2、复查 1，方案累计 8，与受控方向实收一致。此处三窗为同一受控主体，未跨人验证未用授权移交。真实语义及费用未验，未观测用量未知。
- 70.4 手改先行后，即使获胜方换当前修订采用过期候选仍 409，独立重读保留人工雨声。另一方案用自身有效凭据提交来源方案答复 409，重读无变化。未穷举所有交错及多镜共同待办，组合答复见 28。
- 70.4 反向顺序。修前对照 --takeover 章 39c9937f 通过，修后章 d7613079、方案 2784d0af、任务 82e3dfee 通过。先返回，采用前独立重读方案未变，获胜窗可见采用入口，公开接口采用后只补汽笛渐弱。两末轮媒体和 video_posts 无增量，不替代阶段视频正控。

复建在无项目 .env 的票树执行。Python 3.12.7、Node 25.9.0、pnpm 10.34.10。backend 用 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。确认 37170、38170、39170 空闲，独立 MySQL 8.0.39 临时容器仅绑定 127.0.0.1:39170，每次新建 jellyfish_check_s09a70 加独立后缀空库。根目录设置 CANVAS_BROWSER_DATABASE_URL=mysql+aiomysql://用户:合成口令@127.0.0.1:39170/库名、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000、CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" 后分别运行 node front/tests/planDraft.browser.mjs --takeover-edit 和 node front/tests/planDraft.browser.mjs --takeover。合成清晨章节，生成剧本后保存工厂、车门两场，采用摄影方向和一镜草案，授权声音审查、补声音并复查，按上述两种次序提交。两末轮退出 0。保留既有 Vite 样式、动态导入及 Node 弃用警告。

backend 运行 `uv run --offline --frozen pytest --noconftest -q tests/agent_validation/test_plan_draft.py -k "correction or selected_review"`，3 过 8 未选。根目录 pnpm --dir front run typecheck 通过，pnpm --dir front exec eslint tests/planDraft.browser.mjs 无错误，5 处既有 console 警告。未跑阶段全量测试。已停止自动移除的临时 MySQL，确认三端口释放，清理 7 处浏览器输出。

backend 运行 uv run --offline --frozen pylint app 退出 0，10.00/10。已清本票依赖、缓存及临时日志。
