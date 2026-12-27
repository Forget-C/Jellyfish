"""仅供独占开发副本。停服务并核准旧任务编号后，整批结束独立章节队列。"""
import argparse
import asyncio

from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Task
from app.scripts.execution_inventory import inventory
from app.scripts.storyboard_retirement import copy_url, records
from app.services.task_service import utcnow


async def require_exclusive(db):
    """维护连接保有写权，普通账号保持只读。存在其他触发或未核实的范围即回滚。"""
    exclusive = await db.scalar(text("""
        SELECT @@global.read_only AND NOT EXISTS (
            SELECT 1 FROM information_schema.processlist
            WHERE USER<>'event_scheduler' AND ID <> CONNECTION_ID()
        ) AND NOT EXISTS (
            SELECT 1 FROM information_schema.events WHERE event_schema=DATABASE() AND status='ENABLED'
        ) AND NOT EXISTS (
            SELECT 1 FROM information_schema.triggers WHERE trigger_schema=DATABASE()
        )
    """))
    if not exclusive:
        raise ValueError('请保持停写并核实其他连接和触发')


async def interrupt(db, approved):
    """只在独占旧副本中断已核实范围。"""
    await require_exclusive(db)
    rows = list(await db.scalars(select(Task).with_for_update()))
    report = await inventory(db)
    if report['blocked'] or report['approvals'] or report['canvases'] or report['labs']:
        raise ValueError('保持停写，存在未核实的依赖')
    pending = set()
    for row in rows:
        if row.status in ('queued', 'running'):
            item = report['tasks'][row.id]
            linked = item['batch'] or item['root'] or item['children'] or row.retry_of_task_id
            resume = records(row.storyboard_interaction.get('resume'))
            step = resume.get('step')
            legacy = (set(row.storyboard_interaction) == {'resume'} and resume.keys() == {'step'}
                      and isinstance(step, int) and not isinstance(step, bool))
            if ((row.kind, row.target_type) != ('chapter_analysis', 'chapter_analysis')
                    or row.status not in item['release'] or linked or not legacy):
                raise ValueError('保持停写，存在非独立旧队列')
            pending.add(row.id)
    if not pending and approved == {row.id for row in rows if row.error_code == 'upgrade_interrupted'}:
        return
    if pending != approved:
        raise ValueError('保持停写，旧队列范围变化')
    # 不走逐项终态通知，避免完成事件释放其他工作。
    result = await db.execute(update(Task).where(Task.id.in_(pending), Task.status.in_(('queued', 'running')))
                              .values(status='failed', stage='failed', error_code='upgrade_interrupted',
                                      error_message='升级中断', finished_at=utcnow(), worker_instance_id=None,
                                      deadline_at=None, next_poll_at=None))
    if result.rowcount != len(pending):
        raise ValueError('保持停写，旧队列已变化')


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('task_ids', nargs='+', help='已核实的全部未完旧章节任务编号')
    approved = set(parser.parse_args().task_ids)
    engine = create_async_engine(copy_url(), isolation_level='SERIALIZABLE')
    try:
        async with async_sessionmaker(engine).begin() as db:
            await interrupt(db, approved)
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(main())
