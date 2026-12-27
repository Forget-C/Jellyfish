"""H-02 停写演练。仅在专库按确切归属解除已完成划场任务的独立步骤号。"""
import argparse
import asyncio
import json

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm.attributes import flag_modified

from app.models import Task
from app.scripts.execution_inventory import inventory
from app.scripts.storyboard_retirement import copy_url, records


async def detach(db, tenant, project, task):
    """保留整条任务及所有引用。无法证明旧步骤独立时只报告受阻范围。"""
    report = dict(tenant=tenant, project=project, task=task, removed=[], block=[])
    row = await db.scalar(select(Task).where(Task.id == task).with_for_update())
    if not row or (row.tenant_id, row.project_id, row.id) != (tenant, project, task):
        return dict(report, block=['ownership_unknown'])
    entry = (await inventory(db))['tasks'][task]
    state = records(row.storyboard_interaction)
    resume = records(state.get('resume'))
    # 盘点对混合列默认阻断。此处只允许已识别的同级业务字段，绝不拆解嵌套正文。
    blockers = [reason for reason in entry['block'] if reason != 'mixed_checkpoint']
    completed = (row.kind == 'directing_divide' and row.status == 'succeeded' and row.result
                 and row.execution_progress is None)
    linked = entry['batch'] or entry['children'] or row.retry_of_task_id
    step = resume.get('step')
    independent = (resume.keys() == {'step'} and isinstance(step, int) and not isinstance(step, bool)
                   and not state.keys() - {'resume', 'budget_usage', 'choice'})
    if not completed or linked or not independent:
        blockers.append('mixed_checkpoint')
    if blockers:
        return dict(report, block=blockers)
    row.storyboard_interaction = {key: value for key, value in state.items() if key != 'resume'}
    flag_modified(row, 'updated_at')
    return dict(report, removed=['storyboard_interaction.resume.step'])


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ('tenant', 'project', 'task'):
        parser.add_argument(field)
    args = parser.parse_args()
    engine = create_async_engine(copy_url(), isolation_level='SERIALIZABLE')
    try:
        async with async_sessionmaker(engine).begin() as db:
            report = await detach(db, **vars(args))
        print(json.dumps(report, sort_keys=True))
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(main())
