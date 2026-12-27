# S02e.3 中期全量失败复核

初始干净基线 `72c555f6a`，回归夹具和断言 `25eb6d52c`。核对 `/private/tmp/jf31suite.log` 的 16 项失败。仅用临时 SQLite、合成数据、独立本地回环提供方和静态测试图片。此次未改生产代码。

- 图片发布 2 项。发布后设置默认视图会读回并验证原件。原夹具只建 FileItem，下载落到未配置的 S3。仅在该夹具替换下载为内存 PNG，保留实际 PNG 解码、槽位 CAS、版本和幂等校验。单文件 4 过。
- 剧本一致性 2 项。旧日志中的 invalid_execution_context 在 [48](48.md) 后未再复现，正常和缺失输入分支均通过。
- 旧队列及旧检查点 2 项。正式迁移后 execution_progress 为空，editor_admission 拒绝按新任务起步。两轮领取实收 0，断言 submission_failed、invalid_execution_context 和进展仍为空。缺归属仍拒绝，原终态未覆盖。没有转换旧检查点或推算额度。
- 剧情事实 10 项。接入共享执行后 none、tool、final 等旧提交失败未复现。clue_changed 在受理时由 verify_reading 拒绝，核对 409 和身份查证依据已变化，实收保持 3，原章不变。clue_before 与 clue_after 继续覆盖领取与答复时撤权，分别实收 3 和 4。
- 原 temporary 在第五次请求后每逢奇数次 execute 都抛 PermissionUnavailable。verify_execution 每轮从头核对任务及章节，首轮任务失败，以后任务通过、章节失败，按一秒间隔重试直到原期限。复现时手动结束该次测试进程。改为任务、章节各一次临时故障并断言实际触发集合，撤权组任务资格恢复时即降为只读。两组均实收 5，分别核对成功写入与拒绝且无写入。测试对每次 drain 设 30 秒超时。没有修改生产重试或期限。

## 复验

在 backend 复用主树虚拟环境执行：

```sh
python -m pytest -vv tests/test_story_fact_access.py tests/services/test_script_execution.py tests/test_legacy_execution.py tests/services/generation/publishers/test_publishers.py -k 'not test_worker_continues_original_video_approval' --tb=short
python -m pytest -q tests/test_story_fact_access.py -k temporary --tb=short
```

首轮 22 过，按资源细化故障后临时故障两项单独复验通过。未运行同文件无关的四项视频审批，全量由集成侧统一复验。

同步集成基线 `9ffa3af3a` 后在 `a7f170c8f` 重跑第一条命令，22 项全部通过，覆盖原 16 项。
