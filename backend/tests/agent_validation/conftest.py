"""常规 pytest 不启动受控任务。专用入口用 --noconftest 同时绕过共享应用加载。"""

collect_ignore = [
    "test_admission.py",
    'test_controlled.py',
    'test_controlled_location.py',
    'test_draft.py',
    'test_faults.py',
    'test_rejection.py',
]
