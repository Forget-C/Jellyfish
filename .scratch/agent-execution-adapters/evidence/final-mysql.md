# S02e.2 修复版 46 票 MySQL 联验

- git archive f044f5ddae2c5adbbc43c2fe8b854507a0a4e2c9 backend，应用树 e56b0b812d05dfc356cd8b214668dc2372cbdf51。归档无 .git，运行记录 revision 为 null，唯一应用指纹 3313c1b6eca0b289f1f766700332fa01096feb287b843a86e6e43620c5cfaa0a
- 执行 evidence/46.md 的 33 个节点，MySQL 8.0.39 专属容器 jellyfish-s02e2-final46，127.0.0.1:33746，数据目录 tmpfs，合成空库 jellyfish_check_f46_1 至 33。节点三并行，节点内采用真实事务交错。32 个 pytest 命令共 33 项通过，其中实验室含一个 SQLite 对照，另精简接管脚本三场景退出 0。无真实模型或真实多账号结论。
- M-07 沿用 201bdd393 原证据。对比 f044f5dda，alembic、模型、迁移入口、schema 与回退复升用例、uv.lock 未变。原单头 c02e02000002，父 c05a04070001。原基线与复升后 alembic check 均 255，72 项默认值差异一致，新增 0。未重复升级回退矩阵。实验室节点另用正式升级完成初始化。

## M-05 与 44 票 B-04

各项按同一任务号重送、核对整章和结果，删除后以 404 和退役记录核对。列末为实收次数，删除行倒数第二列为工具数。每类按工具前、工具后、核验后、采用后排序，工具分别记 0、1、1、1。

```text
before-tool manual fe7fa853840541f2acb7100975ec1360 failed directing_output_invalid 1
followup manual f05dbf51698c4a17ac97085f315d960c failed directing_output_invalid 1
verified-2 manual 6b42e99d45c84abbb6da7f1123b02b6e failed directing_output_invalid 2
chapter-committed manual 3ab6f860d91844c1b67cbc9bcae02e81 succeeded None 2
before-tool edit 26860edb783b49249424a6bd8b233943 failed directing_output_invalid 1
followup edit 42e1d14b92c548939c8faf70b240c5e5 failed directing_output_invalid 1
verified-2 edit a84557a2abcc4a529e5fe3d0231393c8 failed directing_output_invalid 2
chapter-committed edit 24e541354a58488aa79ff39d4af368ac succeeded None 2
before-tool cancel 2d1c612250f04d6d993df9462194c0ff cancelled task_cancelled 1
followup cancel 56d74ba348d94547b05ff25f13bb1aa8 cancelled task_cancelled 1
verified-2 cancel 3e40abdd220141bab197ffe9502aa33a cancelled task_cancelled 2
chapter-committed cancel 6c007a2093844d6b9da053dc8f7a1372 succeeded None 2
before-tool delete 9815879320334233b32dc6f503813b90 failed 0 1
followup delete 542940812ace4630949de9181acc26db failed 1 1
verified-2 delete 48d75b3e7d094857ba2c6850c592120d failed 1 2
chapter-committed delete e2856921dfa74c3a8dd57853aad2a7bd succeeded 1 2
before-tool withdrawn 386610750ca64909a33dabc9001a11f6 failed task_access_denied 1
followup withdrawn cc32e49d69ca461dbcf543d1632333da failed task_access_denied 1
verified-2 withdrawn b546db877d444d849e6d2880b66e48a5 failed task_access_denied 2
chapter-committed withdrawn 434fab53e3384796893c428e03542efd succeeded None 2
```

## M-01、M-02 反序竞争和预留转占

前七组 root、peer 之后各列出自身用量和停止原因。两章经隔离受理分组，实际 Worker 同见最后一次机会。第八组首行为实收，后续四载体仅作事务补证，依次列总占用、在途、计划和可探索数。

```text
21	test_mysql_last_share.py::test_last_share[requests-root]
root /api/v1/film/tasks/a9bb8c1f6b3840f887121495b3d7d4db 候选结构或原文定位未通过 1
{'input': 240, 'tools': 0, 'output': 75, 'seconds': 0.901, 'requests': 1, 'corrections': 0} 候选结构或原文定位未通过
peer /api/v1/film/tasks/828899550f7542e09237c911cbb02b52 操作总预算：模型请求次数已达上限 1
{'input': 0, 'tools': 0, 'output': 0, 'seconds': 0.931, 'requests': 0, 'corrections': 0} 操作总预算：模型请求次数已达上限
22	test_mysql_last_share.py::test_last_share[requests-peer]
root /api/v1/film/tasks/340bdaafacc044afb7c8e40df255f57b 操作总预算：模型请求次数已达上限 1
{'input': 0, 'tools': 0, 'output': 0, 'seconds': 1.087, 'requests': 0, 'corrections': 0} 操作总预算：模型请求次数已达上限
peer /api/v1/film/tasks/4c023c1664db4409b559372c10cf6bd2 候选结构或原文定位未通过 1
{'input': 240, 'tools': 0, 'output': 75, 'seconds': 1.045, 'requests': 1, 'corrections': 0} 候选结构或原文定位未通过
23	test_mysql_last_share.py::test_last_share[tools-root]
root /api/v1/film/tasks/89038dccbe5a47d2b0e361ab2366e661 候选结构或原文定位未通过 3
{'input': 480, 'tools': 1, 'output': 150, 'seconds': 1.075, 'requests': 2, 'corrections': 0} 候选结构或原文定位未通过
peer /api/v1/film/tasks/94958280571541169f6d6ab90cc1506b 操作总预算：工具次数已达上限 3
{'input': 240, 'tools': 0, 'output': 75, 'seconds': 1.02, 'requests': 1, 'corrections': 0} 操作总预算：工具次数已达上限
24	test_mysql_last_share.py::test_last_share[tools-peer]
root /api/v1/film/tasks/ed8b997e820148debdd7f527332b7d1d 操作总预算：工具次数已达上限 3
{'input': 240, 'tools': 0, 'output': 75, 'seconds': 1.016, 'requests': 1, 'corrections': 0} 操作总预算：工具次数已达上限
peer /api/v1/film/tasks/7c3e2b89f472466f9fbf51e8697b5ba7 候选结构或原文定位未通过 3
{'input': 480, 'tools': 1, 'output': 150, 'seconds': 1.078, 'requests': 2, 'corrections': 0} 候选结构或原文定位未通过
25	test_mysql_last_share.py::test_last_share[corrections-root]
root /api/v1/film/tasks/c8665afcbfdf47e49cc0caa2a5c6cddc  3
{'input': 480, 'tools': 1, 'output': 150, 'seconds': 1.162, 'requests': 2, 'corrections': 1} None
peer /api/v1/film/tasks/8b645e609cea4eb2bb08b20ff9924281 操作总预算：自主修正轮次已达上限 3
{'input': 240, 'tools': 1, 'output': 75, 'seconds': 1.216, 'requests': 1, 'corrections': 0} 操作总预算：自主修正轮次已达上限
26	test_mysql_last_share.py::test_last_share[corrections-peer]
root /api/v1/film/tasks/799a302dfb6045ffa5f844b1b84977a8 操作总预算：自主修正轮次已达上限 3
{'input': 240, 'tools': 1, 'output': 75, 'seconds': 1.286, 'requests': 1, 'corrections': 0} 操作总预算：自主修正轮次已达上限
peer /api/v1/film/tasks/04b59420269842c4aeac68abc7def295  3
{'input': 480, 'tools': 1, 'output': 150, 'seconds': 1.266, 'requests': 2, 'corrections': 1} None
27	test_mysql_last_share.py::test_last_share[review-peer]
root /api/v1/film/tasks/70704739673c4ece8558f652ca8b3046  2
{'input': 480, 'tools': 1, 'output': 150, 'seconds': 1.562, 'requests': 2, 'corrections': 1} None
peer /api/v1/film/tasks/03ec1044b1ac4d8c8448b1c0a6a6ef39 操作总预算：已预留必要复核请求 2
{'input': 0, 'tools': 0, 'output': 0, 'seconds': 1.333, 'requests': 0, 'corrections': 0} 操作总预算：已预留必要复核请求
28	test_mysql_review_plan.py
a940a81b52784490a134e9bc7bb9852e 2
5 1 ['468fff87defd436a85de5b8e727555ec'] 2
6 2 [] 2
6 1 [] 2
6 0 ['468fff87defd436a85de5b8e727555ec'] 1
6 0 ['468fff87defd436a85de5b8e727555ec', '5e286097f20f4f0e806f273d986f2e27'] 0
6 0 ['468fff87defd436a85de5b8e727555ec'] 1
6 0 ['468fff87defd436a85de5b8e727555ec'] 1
7 1 ['468fff87defd436a85de5b8e727555ec'] 0
8 2 [] 0
8 2 [] 0
winner C

```

## M-03、M-04 首任务终结后补报，关联重试和中断重领

实收四次。末两行分别为换资格与终态精确预占事务补证，未计额外实收。两组均输入释放 3000，输出释放 2500，重放与冲突无额外释放。

```text
29	test_mysql_late_usage.py
48e6b205ff034969ba5b60e300b12dab {'input': 14000, 'tools': 1, 'output': 3000, 'requests': 2, 'corrections': 0, 'pending_input': 0, 'pending_output': 0, 'released_input': 30850, 'released_output': 126572, 'pending_requests': 0}
2ca61c942f404f14b3bab46109aa67d1 {'input': 21000, 'tools': 1, 'output': 4500, 'seconds': 1.156, 'requests': 3, 'corrections': 0} 候选结构或原文定位未通过 候选结构或原文定位未通过
1b1957eb256c47e695541a9e9fccdd94 0.07936687488108873 0.0 0.07936687488108873
999cec321fef493cbb943f67f8161ef3 {'999cec321fef493cbb943f67f8161ef3': 24.0}
7c58724f53104b4888b21b3397a3f732 {'input': 7000, 'tools': 0, 'output': 1500, 'requests': 1, 'corrections': 0, 'pending_input': 0, 'pending_output': 0, 'released_input': 3000, 'released_output': 2500, 'pending_requests': 0}
03ffe93b03284cb295e26a5822fad2fa {'input': 7000, 'tools': 0, 'output': 1500, 'requests': 1, 'corrections': 0, 'pending_input': 0, 'pending_output': 0, 'released_input': 3000, 'released_output': 2500, 'pending_requests': 0}

```

## M-06 同章多载体仍需核实，实收两次，关联载体为事务补证

```text
30	test_chapter_completion.py
6c60a836e2864dcabb87ed66773afb87 2 {'faee5bd985324cd78cd2dc4c9d3be050': {'call_id': 'ae5ea8b1c1b0420097424bda7c288850', 'scope': ['chapter:0:46'], 'status': 'reserved'}, 'c4068409554c4f88ba9eb88a596a2bef': {'call_id': '7b58a4b11936422abcaf6ca8b14bd380', 'scope': ['chapter:0:46'], 'status': 'received'}, '687c6a574ec047729596d489ba50f3f5': {'call_id': 'f73610d7a0ff4f48be453e419307e043', 'scope': ['chapter:0:46'], 'status': 'unknown'}}

```

## M-06 双章真实在途乱序，实收三次，未知一项，独立采用后整体仍待核实

```text
31	test_mysql_out_of_order.py
78f8a3a9b53341318618ed1d9bbb16fa failed chapter_request_unknown 模型请求结果未核实，重试可能重复计费，请确认后再重试 2
cf027f510578489e9a09ec897ac189e1 succeeded {'reason': 'verification_pending', 'target': [[0, 46]], 'verify': {'78f8a3a9b53341318618ed1d9bbb16fa': {'scope': ['other:0:46'], 'status': 'unknown', 'call_id': 'a46b236938f04ed5922b4876f77acff0'}}, 'complete': False, 'remaining': [], 'adopted_events': [[0, 8], [8, 22], [22, 34], [34, 46]]} 3
{'input': 22420, 'tools': 1, 'output': 65686, 'requests': 3, 'corrections': 0, 'pending_input': 21940, 'pending_output': 65536, 'released_input': 49912, 'released_output': 130847, 'pending_requests': 1}

```

## M-05 实验室停止、撤权与取消，先 SQLite 后 MySQL，每行会话、两任务、实收

```text
32	lab
1636828a-0ba6-4655-bba2-4d7c723b90ae a6e3abec9e67479e909fc03985a633a4 b68fbcfad8934cc5a8bb14a01d88292b 5
03d04085-01c2-4bb8-92d0-af53cca90261 596f13eb807041a9a20ff6b109606802 f14c6061248a45488e181988e230709e 5

```

## M-04 精简同进程重领、进展冲突、跨进程接管，各实收一次，列出原资格及新资格

```text
33	takeover
016c6cb10aaa4a1cb9c9477dda4403d4 59dad3bd459a42ff9637e0ae29875cb6 43a18c0505394de1a6f365bb2f84570d
711c8883261a4890b7c076d9e071e035 6a22f3cdaf8e4717ae84348f76204c38 e3f7113690cc4b87b071197466cb16c1 execution_progress_invalid
1a1621712c82487ea41b9f4f03ef7f81 bdb1274aa186463bb91cf0fa0aaccf17 d8ea202a81cd4c8f9d0184579d234307 dispatch_unknown
```
