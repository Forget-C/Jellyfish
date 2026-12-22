# 原文分析开发验证

在 backend 目录使用已安装项目开发依赖的 Python 环境。下列命令依次预览选择、运行单例、交接组和全部已有样本。保留 --noconftest 跳过共享应用加载。

```sh
python -m pytest --noconftest --collect-only -q tests/agent_validation
python -m pytest --noconftest -vs 'tests/agent_validation/test_handover.py::test_handover[first]'
python -m pytest --noconftest -vs tests/agent_validation/test_handover.py
python -m pytest --noconftest -vs tests/agent_validation
```

交接组直接调用现行整段解析与定位契约。每次从无成果、无人工决定的合成原文开始，first 无身份，preset 仅预置工程师、林渡、眼镜和阿旧的首次出处。wrong_owner 从 first 只改所属目标。均无需 API、Worker、数据库、模型或观测服务。候选来自 handover.py，人工核对值在 test_handover.py。

输出坐标从零开始，右端不含。先看实际事件及关系，再看断言。工程师在车间外，所有者角色不意味着在场。错误对照通过表示复现了结构允许但与原文不符的所属关系。没有验证模型发现身份、语义判断、任务执行或写回。

按 pytest 退出码和逐项结果判断。选择为空、节点无效、依赖缺失、中断或断言失败均非零退出，检查对应诊断。跳过或未选的样本没有通过证据。

## 正式章节受控任务

运行全部样本也会启动回环服务。仅选无模型样本时请指定对应测试文件。在无 backend/.env 的干净工作树中，使用可启动子进程和绑定本机回环端口的开发环境执行以下命令。

```sh
python -m pytest --noconftest -vs tests/agent_validation/test_controlled.py
```

节点 test_formal[first] 无身份，test_formal[preset] 经公开操作合并两处工程师并预置四个身份。两者各自创建临时 SQLite、API、实际 Worker 与本地提供方。每个任务用独立编号标记人工说明并核对实际请求。按初态、任务回执、实收资料、实发候选与重读事件核对。两例都应一次请求正常结束，四项事件生效，原文、人工说明、身份决定及历史不变。提供方未报告用量，无真实费用或语义评估，未测试长章、重试或恢复。
