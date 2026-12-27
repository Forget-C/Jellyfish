"""仅在临时库的受理进程收紧默认策略。Worker 始终使用普通启动入口。"""
import argparse
import json
import os
from pathlib import Path

import uvicorn

from tests.simplification_baseline import BACKEND, validate_worker_environment


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--tighten', default='{}')
    parser.add_argument('--fd', type=int, required=True)
    parser.add_argument('--log-level')
    parser.add_argument('--shared-drafts', action='store_true')
    parser.add_argument('--shared-chapters', action='store_true')
    args = parser.parse_args()
    if os.environ.get("DATABASE_URL", "").startswith("mysql+aiomysql:"):
        from tests.isolated_mysql import isolated_mysql_url

        target = isolated_mysql_url(os.environ["DATABASE_URL"])
        if target.host != "127.0.0.1":
            parser.error("仅支持本地隔离 MySQL 的并发验证")
    else:
        validate_worker_environment(dict(os.environ), sqlite_root=Path.home())
    if (BACKEND / '.env').exists():
        parser.error('需要无 .env 的隔离工作树')

    from app.services.directing import task_budget

    if args.shared_drafts or args.shared_chapters:
        if not os.environ['DATABASE_URL'].startswith('mysql+aiomysql:'):
            parser.error('共享操作只用于隔离 MySQL')
        from sqlalchemy import event
        from app.models.task import Task

        # 两个章节任务在受理事务内冻结同一个操作标识，不改任务计量与执行。
        roots = {}

        @event.listens_for(Task, 'before_insert')
        def group_tasks(_mapper, _connection, task):
            if args.shared_chapters and task.target_type == 'chapter_analysis':
                from app.core.identity import Principal
                from app.services.chapters.source_execution import freeze_source

                task.input_snapshot['operation_root'] = roots.setdefault(task.project_id, task.id)
                freeze_source(task, Principal(user=dict(user_id=task.initiator_user_id, display_name="作者"),
                                               membership=dict(tenant_id=task.tenant_id, is_tenant_admin=False)))
            elif args.shared_drafts and task.target_type == 'chapter_draft_analysis':
                task.input_snapshot['operation_root'] = roots.setdefault(task.project_id, task.id)

    original = task_budget.source_limits

    def tightened(raw=args.tighten, *, facts_only=False):
        return original(raw, facts_only=facts_only)

    tightened()
    if 'requests' in (task := json.loads(args.tighten).get('task', {})):
        for kind in ('directing_divide', 'directing_storyboard', 'directing_shooting_check', 'directing_object_extract', 'shooting_direction'):
            requests, seconds = task_budget.LIMITS[kind]
            task_budget.LIMITS[kind] = min(requests, task['requests']), seconds
    task_budget.source_limits = tightened
    uvicorn.run('app.main:app', fd=args.fd, log_level=args.log_level)
