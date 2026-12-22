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
