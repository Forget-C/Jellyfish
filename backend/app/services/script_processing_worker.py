"""工作台旧执行入口，供仍使用固定分镜快照的 Worker 分派调用。"""

from typing import Any


def generate_script_result(kind: str, llm, run_args: dict[str, Any]) -> Any:
    """在有界线程池中运行工作台生成操作。"""
    from app.services.directing.ai import generate_directing_result

    return generate_directing_result(kind, llm, run_args)
