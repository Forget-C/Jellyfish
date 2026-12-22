# 19: 保护人工变更与取消决定

**What to build:** 创作者在任务执行期间修改内容、变更授权或取消任务时，能够保留较新决定和已经生效的独立成果。（S02b 用户故事 2、43、44、45、46、47、63、65）

**Blocked by:** 10

**Status:** ready-for-agent

- [x] 通过获准业务操作改变原文、相关身份依据或人工决定，等待旧任务返回。核对原执行依据仍可解释，写入前重验实际影响，不自动把旧稿判断拼入新稿或覆盖新决定。
- [x] 区分停止后续工作、取消指定任务和仅离开或恢复查看。停止后续工作使相应未用授权失效，已受理的其他任务不因此自动取消，已拒绝或撤回的工作不自行重启。
- [x] 分别在未发出、执行中和已有部分有效成果的条件下核对取消。停止对应新增执行，阻止未交付结果生效，不撤回此前已生效内容。不能把已外发请求描述为从未发生。
- [x] 覆盖草稿放弃、归属已变及迟到回执。核对不重建已放弃草稿、不误写正式章节或其他草稿、不增加无关保存记录。
- [x] 通过公开回执、实际交付及提供方实收核对受影响的范围和最终状态。依据冲突或明确取消按保护结果验收，不强求与原任务正常完成时结果相同。

## 受控证据

在独立无 .env 的 backend 工作树，使用临时 SQLite、回环提供方、真实 API 和 Worker 执行，8 项通过。

```sh
python -m pytest --noconftest -q tests/agent_validation/test_protection.py tests/agent_validation/test_dispatch.py::{test_revoked,test_changed_source} 'tests/agent_validation/test_decision.py::test_answer[cancel]' tests/agent_validation/test_faults.py::test_cancel_before_worker
```

- test_changed_source 在发送前与保存响应后替换正文，原任务停止，实收分别为 0 和 1。test_manual_merge 在提供方收到原文后，通过身份预览和确认合并工程师。人工决定已变，原结果未采用，回执重放仍指原任务，章节和历史保持人工操作后的状态。
- 本专项的停止后续工作是拒绝待批准的追加。test_decline_extension_preserves_accepted_draft 在等待时退出 Worker、重读待决事项并另行受理草稿。拒绝追加后，迟到批准返回 409，原受理重放仍指原任务，独立草稿继续交付，合计实收两次。另测单独取消等待任务，迟到答复无效。
- 启动前取消无实收。在途取消更新分析时实收一次，原已生效事件、人工决定和历史保留。test_revoked 在响应已落盘时取消，修复前终态没有计量回执，修复后可见一次请求，未交付新事件。计量以已记录信息为准，未核实真实费用。
- 原文编辑草稿仅存在于客户端。test_abandoned_local_draft 模拟放弃本地草稿后切换编号，原任务回执仍归原草稿，未创建同名正式章节，使用其他草稿编号采用返回 409，章节与历史未变。未执行浏览器或真实语义质量验证。
