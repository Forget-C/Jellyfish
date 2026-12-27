# 58: 过期候选与独立采用

**What to build:** 核对发起依据、当前内容和候选，拒绝过期覆盖，其他有效候选继续处理。（S09a 用户故事 109、116、118、119）

**Blocked by:** 54, 57

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　G-05、G-08

- [ ] 编写过程中分别修改现有正文、实际采用设计、素材或模型输入，返回时可对照发起依据、当前内容和候选。
- [ ] 旧确认不能覆盖当前值，需要重新决定的位置明确标出。无关章节时间变化不作废独立候选。
- [ ] 同批含过期、失败及仍有效三类候选，保留有效结果，可单独采用或拒绝，各位置回执与重读一致。
- [ ] 重开后人工例外、有效文字和真实引用仍在，拒绝或重复旧答复不复活已撤下内容。

## Comments

起点 df85b85cf 已含 54、57。按故事 109、116、118、119 和 G-05、G-08 复用已确认边界。浏览器观察对照和按钮，不能证明外发。受控 V2 经真实 Worker、Deep Agents、Skill 和工具核对提供方实收。公开 PUT、另一浏览器独立 GET 与重开核对误写和引用，未评估真实语义、费用，未观测用量未知。

1. 受控样本通过。最初未等外发就改稿，等候第二份候选超时，轮询初版也未处理空请求列表。改为提供方收到查阅和正文请求后阻塞返回，再改稿。首个业务偏差是 2 次实发后成功候选变为“任务执行资格已失效”。1a276c388 只给编写终结核对透传已有 recording_result，保留任务归属、成员权限、取消、模型与 Worker 资格，领取和外发前仍查修订。外发后依次独立修改图片正文、撤掉翻窗背影引用、采用侧面跟拍、后段生成 5 秒改 8 秒，均可比较发起依据、当前值与候选。撤空引用第一次误断言必须有空数组，改按契约允许省略。
2. 原页面只有全方案提示，等待图片“依据已变，请重新决定”超时。9d2cda02a 改按镜头、拍法、用途和位置核对当前输入。图片过期禁用，前段可保存。批次不依赖章节时间，未单独模拟仅更改章节时间。此处仅覆盖当前打开的批次，重开后独立任务进度仍按方案修订保守处理。
3. 方案 fd3a5a34。第一批两份智能各外发 2 次，零请求的前段按设计编写，后段错误素材代号失败。图片改为人工逆光后拒绝旧候选，独立采用前段，方案由修订 10 到 12，其他两份正文及引用与修改后重读一致。后三批各 2 次，合计 10 次实发。旧批次脚本第一次复验因 panel 作用域错误中断，已修正。
4. 另一会话重开并重读确认人工稿、前段文字和已存素材。随后逐次拒绝候选并刷新设计进度，修订 15 仍保留人工稿且撤下引用未恢复，画布与媒体计数无增量。未注入重复投递或重启接管，未以单票替代阶段视频正向对照和 MySQL 联验。

复建用无项目 .env 的独立票树，Python 3.12.7，Node 24.22.1，pnpm 10.34.10。backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。核对 37158、38158 和 37154、38154 空闲，使用合成章节、独立 SQLite、回环服务及合成图片。两次同步 e5bb54620、23c29fea7 解决共用浏览器入口冲突，保留迁移预览、修正及原模式。58 无迁移或公共契约变更，涉及 Worker 内部回调，阶段全量回归由集成统一安排。

```sh
CANVAS_TEST_PYTHON=$PWD/backend/.venv/bin/python node front/tests/planShot.browser.mjs --stale-writing
CANVAS_TEST_PYTHON=$PWD/backend/.venv/bin/python node front/tests/planShot.browser.mjs --batch-writing
pnpm --dir front run typecheck
pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/BatchWriting.tsx
cd backend
unset JELLYFISH_TEST_MYSQL_URL
.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_staging.py tests/agent_validation/test_dispatch.py::test_revoked tests/agent_validation/test_plan_wait.py
env -i PATH="$PATH" HOME="$HOME" DATABASE_URL=sqlite+aiosqlite:///:memory: S3_BUCKET_NAME=s09a-t58 S3_ENDPOINT_URL=http://127.0.0.1:1 .venv/bin/python -m pytest -q tests/test_task_worker_access.py::test_changed_access_after_last_request_discards_candidate
PYLINTHOME=$PWD/.venv/58pylint .venv/bin/python -m pylint app/services/chapters/storyboard_draft.py app/task_worker.py
```

01267b93f 上 --stale-writing 通过，移出共用 panel 声明后 --batch-writing 通过（方案 11bd553e，修订 13），类型和 ESLint 通过，目标 Pylint 10 分。保留既有 Vite 与 Node 警告。原定向后端 3 项通过，共享 Worker 最终交付前失去读、写、成员资格 3 项通过，取消和撤权非编写专项。同步 60 后扩展版 staging 第 54 请求后 409，单跑完成 62 请求后编辑权过期 409。沿用相同公开 API，在第 23 请求后续本窗口编辑权再跑通过（40.46 秒），未修改租约规则。十个本票合成浏览器目录、临时日志及独立 Pylint 缓存已清理，回环服务已退出。
