"""仅在临时库的受理进程选择实验条件。Worker 始终使用普通启动入口。"""
import argparse
import os
from pathlib import Path

import uvicorn

from tests.simplification_baseline import BACKEND, validate_worker_environment


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('requests', type=int, choices=(3, 4, 5, 6, 8, 12))
    parser.add_argument('--variant', choices=('C', 'D', 'E', 'F'), default=None)
    parser.add_argument('--fd', type=int, required=True)
    parser.add_argument('--log-level')
    args = parser.parse_args()
    if args.requests in (4, 5, 6) and args.variant != "C":
        parser.error("临界值仅供 C 组验证")
    validate_worker_environment(dict(os.environ), sqlite_root=Path.home())
    if (BACKEND / '.env').exists():
        parser.error('需要无 .env 的隔离工作树')

    from app.services.directing import task_budget

    task_budget.SOURCE_VARIANT = args.variant or ''
    task_budget.LIMITS['chapter_analysis'] = (args.requests, 180)
    uvicorn.run('app.main:app', fd=args.fd, log_level=args.log_level)
