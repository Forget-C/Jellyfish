"""常规 pytest 不启动受控任务。专用入口用 --noconftest 同时绕过共享应用加载。"""

collect_ignore_glob = ["test_*.py"]
