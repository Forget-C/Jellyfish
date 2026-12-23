# 39: 本章确认与项目边界

**What to build:** 分开本章认可、项目对应与更新意愿，同名匹配及本章确认均不自动写项目。（S06c 用户故事 24、37、38、86、88、98、101）

**Blocked by:** 13, 38

**Status:** ready-for-agent

**验收边界**　从 S06b 的项目章节入口走真实浏览器、公开接口和隔离后端与数据库。复用 S02a 开发验证入口，用合成材料按实际业务契约做无模型 V1 补验。沿用 S04a 共用定义，核对已有对应和章内交接含义，真实项目写入留给 S04b。

- [x] 对同名、唯一候选、无图谱和已有项目对应分别确认本章，重读本章身份及原有对应。确认本身不新建、改写或关联项目身份。
- [x] 「仅确认本章」只限制本次提交。「仅保留本章」还要阻止同一依据入图或追加出处，后者仍允许按授权查阅已正式保存且有效的章内事实。
- [x] 将本次确认、与项目身份的对应及项目更新意愿分别回读。保留已有选择，草稿或未正式保存的判断不能成为跨章资料。
- [x] 对照工程师的眼镜与受托保管眼镜两稿。确认工程师和林渡的身份不能证明谁拥有眼镜，也不要求工程师在场。

## Comments

- 基线 14e1a7b47，13、38 已验收。7d7e0854b 实施后同步到 ae792891c（6e01a954c）。首次用例所用局部测试路由不含项目档案，换用 S02a 完整入口。复现项目对应预览 422、浏览器确认窗找不到已绑定编号。修复后 role_changes.project_matches 以选择键和指定项目身份编号单独预览、保存，核对所属项目和读取授权，只新增章内对应。与确认混发、覆盖原绑定或无效引用拒绝。章节 understanding 分开回读 confirmations、project_matches、retained，默认仅确认本章不追加限制。对应仅限已保存章的身份，不写项目，不推导项目角色。
- 清空环境，无 .env，合成材料，独立 SQLite。backend 运行 `.venv/bin/python -m pytest --noconftest --asyncio-mode=auto -q tests/agent_validation/test_chapter_project_boundary.py tests/agent_validation/test_story_publication.py tests/test_chapter_identity_changes.py tests/test_chapter_one_shot_tasks.py -k "chapter_project_boundary or story_publication or chapter_identity_changes or confirm_only_selected or retain_unknown"`，17 通过、91 未选中。补入保留依据交接后在同步版复验第一文件，3 通过。无图谱、唯一同名、两位同名逐次确认无自动绑定，档案清单不变。变更保留意愿后旧确认值拒绝。两稿均只确认林渡与仅被提及的工程师，保留原有对应，未产生事件或关系。未改变 S06a 所有权语义失败。
- 复用 S06a review_access，按正式记录的决定键交接同依据限制。无模型 V1 验证正式有效且获准可读，同依据入图与追加出处不可用，未保存、无授权、仅限本次提交和实质新依据按原契约验证。未执行真实跨章发布、项目写回或账号撤权，留待 S04b。35、36 可查上述用例和 `front/tests/chapterMerge.browser.mjs`，对应项含 owner、project_identity_id、project_revision 与原文位置。
- Node 24 与 Chrome，根目录 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/chapterMerge.browser.mjs`，初次复现沿用原脚本端口，修复后 15139 / 18139 两次通过（含同步后）。已有内容建章、实际 Worker 和本地受控提供方实收两次。公开接口预置章内对应后再编辑，确认窗显示项目编号，选择仅保留本章，合并预览显示真实编号，可取消、回原文。保存后原出处与对应迁到保留身份，两个项目档案和制作角色重读未变。补足 34 项目对应展示证据，未修改 34 历史状态。
- 隔离 app.openapi() 导出并核对仅 RoleChanges 变化，pnpm --dir front run openapi:gen，去掉无关生成尾空行。pnpm --dir front run typecheck、git diff --check 通过。uv run --no-sync pylint app 10.00/10（沙箱未写入用户缓存）。未跑 MySQL 并发、40 布局、真实模型。
