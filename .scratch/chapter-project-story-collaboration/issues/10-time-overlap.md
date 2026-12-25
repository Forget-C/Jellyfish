# 10: 跨期路径核对

**What to build:** 分别查曾经关联和同时成立，核对整条路径的共同有效时段。（S04b 用户故事 31、32、70）

**Blocked by:** 09

**Status:** ready-for-agent

**验收边界**　从章节公开入口经隔离库、实际 Worker、Agent、Skill、只读工具和本地受控提供方，核对实收、反馈与重读。按需沿 S02a 受控 V2 复核。对照规格路径 C、G。

- [x] 让两人分期在同一队伍任职，查「都曾在队」可命中，查「同时在队」仅命中共同有效时段。
- [x] 设置相邻边分别重叠但整条路径没有共同交集的反例，不得判为同时成立。
- [x] 有更短但已失效的路径和较长有效路径时，只在满足查询条件的路径中比较，允许查到替代路径。
- [x] 时间缺证须标明不确定，关系结束后再次建立时保留间隔，不以最新章号决定有效期。

## Comments

- [受控查证回归](../../../backend/tests/agent_validation/test_period_clues.py)从公开草稿分析任务进入实际 Worker 和身份初判 Skill，收到两端候选后才按编号查询。红灯先复现工具拒收同期参数，再复现路径丢失同期限制、共同年份为空。修后在 backend 分别为每个用例设置 JELLYFISH_TEST_MYSQL_URL 指向独占空库，运行 `python -m pytest -q tests/agent_validation/test_period_clues.py -k common` 和另一轮 `-k paths`，两项通过。
- 同队轮 jellyfish_check_s04b10_e806a5c36c，江涛 1～3 和 6～9 两次任职，林渡 4～8 任职。历史两组，同期只有 6～8，4～5 查询无匹配。路径轮 jellyfish_check_s04b10_68f7767616，历史一步，限定 4～9 后排除 1～3 捷径。3～5、5～7、6～9 三段无共同年份，替代路径 3～8、5～7、6～9 共同为 6～7，另有两步缺证路径单列。倒序年份查询失败，两轮查证前后正式关系重读一致。
- 第 09 票原用例 test_relation_clues.py 在 jellyfish_check_s04b10_4c9abe945b 通过，三库已回收。修改的两个生产模块 Pylint 10/10。受控调用只验证工具和实收，不证明真实模型自主选择或语义质量。
