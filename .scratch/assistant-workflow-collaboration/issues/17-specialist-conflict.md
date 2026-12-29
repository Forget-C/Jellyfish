# 17: 专业冲突与有限协调

**What to build:** 遇分歧、缺证或重复协商时保留独立成果，停止相关工作并交人取舍。（S11 用户故事 36、37、38）

**Blocked by:** 16

**Status:** ready-for-agent

**规格对照**　C-06、J-06

**验收边界**　真实浏览器经公开入口、隔离 MySQL、存储、实际 Deep Agents、Skill 和工具核实，后台走实际 Worker。区分能力可见、正式受理与生效，未接入的能力保留缺口。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 专业内先查证，意见冲突再由主助手或导演协调，展示各自依据、已试方案及尚需决定的问题。
- [x] 无新增证据、重复结论、能力不足或需人取舍时停止相关委派，不强行通过，不撤销独立成功部分。
- [x] 补入真实新依据后只续相关工作，核对实收与限制，可靠结论后不追加一次模型表态。

## Comments

在 791eccd3e 复建 C-06、J-06 的专业协调部分。两次公开 API 红测分别观察到换编号多发一次、专业复述前置结论仍调用第三项。现在同轮按专业、任务、卡片、有序附件和前置编号集合识别重复请求，检查点保存摘要。相同专业、卡片和实收证据逐字复述直接前置结论时标记该次失败，阻断依赖并保留原意见。语义改写或跨轮同义重试不作自动判定，仍受原有委派上限及提示约束。未变更审批或执行权限。

复建沿用第 16 票的 specialists 入口。核实回环 33517、18681、17681 空闲，启动专属 Docker mysql:8.0.39 在 33517，创建 jellyfish_check_s11_i17_canvas_ 加唯一编号的空库。设置 CANVAS_ASSISTANT_MYSQL_URL 指向该库、CANVAS_BROWSER_PYTHON 指向项目虚拟环境、PYTHONPATH 指向本工作树 backend、JELLYFISH_BROWSER_OUTPUT 指向新临时目录。使用 tests.generation_canvas_browser_server 的 engine 在空库创建 Base.metadata。脚本启动隔离 API、临时存储、Vite 和本地受控提供方。

```sh
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_ATTACHMENT_ONLY=specialists node front/tests/canvasAssistantMedia.browser.mjs
node --check front/tests/canvasAssistantSpecialists.mjs
pnpm --dir front run typecheck
cd backend
python -m pytest -q tests/test_canvas_assistant_api.py tests/test_canvas_assistant_media_api.py
python -m pylint app/services/generation_canvas/assistant.py app/services/generation_canvas/assistant_delegation.py
```

Chrome 1440×960，画布 c0ae3159，首轮 64d1f62c、回答和补证轮 49689ff8 均返回 202。红蓝无声短片逐份获准，审看试过直切仍跳色，分镜试排远景看不清持伞手势。主助手列出分歧及景别选项，刷新仍待选、预算余 299 秒，用户选远景。另一处缺第三段，核实失败、补拍阻断。再上传绿色短片并授权后只审看第二处，未给专项发送第一处卡片或旧视频。故意换编号重试被阻断，无第二次专项实收。两轮共十次请求，六次主助手、四次专项，包含主助手汇总，无追加专项表态。刷新和公开快照独立重读保留首轮完整结果，画布正文与修订未变，无提案。

S01b 沿用轮次、Skill、delegate_canvas_tasks 和专项调用观测。复核首次失败依赖、补证后唯一实收与改名阻断。Trace 待独立核验。本票仅触发实际 admit_turn 异步路径，无正式后台任务，不涉及独立任务 Worker。未验证真实提供方质量、音轨理解、跨会话接手或后续票的 2.5 秒编辑预演。测试容器和匿名卷、临时浏览器输出已清理，三个端口无监听。

后端两文件 129 项通过，浏览器、Node 语法、前端类型和 git diff --check 通过。Vite 既有 CSS 嵌套、动态导入和 Node 弃用告警保留。Pylint 9.95/10，缓存目录不可写。assistant.py 的六项告警（条件复杂度、返回数、revised.groups 下标及 UTC 导入）在原版文件同样出现，未修改无关代码。合入 bcaaf52a7，核实共享文件仅方案讨论提示变动，复验 specialist_batches 的 renamed 和 stalled 两项通过。
