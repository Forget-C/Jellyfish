## Standards

以 f896864c2 的合并基点对照 2170143a9 工作树，159 个文件，无未跟踪文件。已读取提交清单和差异，只读核查代码、用例与既有记录，没有独立执行测试或构建。以下前端组件路径均相对 front/src/pages/aiStudio/chapter/components/。

### 明确违反规范

1. **批量决定缺少逐项确认入口。** ChapterStoryFacts.tsx:247–276 展开「批量核对」后，scope.map 展示全部判断，ListComparison 一次渲染全部已选对照（front/src/components/ListComparison.tsx:22–28），接下来只能直接应用整批。单项填写理由不提供在当前批次中按进度逐条检查、返回总览的操作。docs/development/standards/frontend-interactions.md:9 要求多项确认提供逐项入口，单卡显示对象和进度并能回总览。保留现有勾选表，增设按已选决定浏览的入口，交接两端作为同一项，最后统一应用。
2. **大纲应用后丢失键盘焦点。** OutlineComparison.tsx:20–26、61–75、77–94 将返回目标记为「预览完整大纲」。应用时同时收起外层且调用 onEdit，目标随之隐藏。实际变更还会因 ChapterOutline.tsx:82 的 `key={JSON.stringify(outline)}` 重建组件，旧 ref 随组件销毁。切回编辑稿后键盘用户失去定位。docs/development/standards/frontend-interactions.md:13–14 要求返回或关闭还焦并验收。将应用后的目标设在稳定的父组件，优先聚焦仍可用的核对入口，建议耗尽时回到编辑大纲。front/tests/chapterOutlineLayouts.mjs:65–74 只断言关闭预览，front/tests/chapterOutlineUpdate.browser.mjs:188–192 应用后仅检查文字与正式状态，应补键盘应用后的焦点断言。

### Fowler 判断，非硬违规

- **可能有 Divergent Change。** ReviewNavigation.tsx:35–108、128–143、354–359 的 `reviewIndex(...)` 同时处理 `reviewCause(subject, link, actual, valid)`、按 `[event.action, event.story_time, event.restriction, roles]` 归并、人工指代覆盖等独立判断。不同专项规则变化都要改同一函数。优先把重复事件判定抽成纯函数，让索引负责汇集结果。
- **可能有 Duplicated Code。** backend/app/services/chapters/history.py:715–719、843–844 分别写入 `'' if outline.get('needs_review') else outline['summary']` 和双引号版本。若正式检索的有效性条件变化，两条路径容易分歧。仅共享有大纲时的摘要投影，保留更新路径清除旧大纲的特例。
- **可能有 Middle Man。** backend/app/services/chapters/outline.py:256–257、272–274 的 `def replace(row, proposal): return dict(row, proposal=proposal)` 仅转发构造操作，名称还容易被理解为替换原文。可直接构造带 proposal 的副本。

### 审查依据

按 AGENTS.md、.agents/skills/code-review/SKILL.md 和 docs/development/standards/review-sources.md 导航，核对 GLOSSARY.md、docs/agents/issue-tracker.md、.scratch/chapter-story-review-outline/spec.md 和相关票据。适用的 docs/development/ 来源包括 standards 下的 development、documentation、frontend-interactions、project-internal-ui、workbench-design、commit-convention，guides 下的 backend、frontend、openapi、contributing，architecture 下的 frontend-layout、chapter-division、directing-foundation、task-execution、llm-default-model-resolution、database-migrations 及 reference/six-department-contracts.md。核对 front/tests/README.md、front/package.json、front/tests/browser-suites.json 和 .github/workflows/frontend-checks.yml。忽略大小写排查额外标准，site/content/docs/community/contributing.md 指回贡献指南，未发现额外 CODING_STANDARDS.md。未重复列出工具已强制检查的项目。
