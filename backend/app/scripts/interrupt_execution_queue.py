"""仅供独占开发副本。停服务并核准旧任务编号后，整批结束章节队列和对象批次。"""
import argparse
import asyncio

from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Task
from app.scripts.execution_inventory import OBJECT_BATCH, inventory
from app.scripts.storyboard_retirement import copy_url, records, standalone_step
from app.services.task_service import WAITING_CLUES, WAITING_EXTRACTIONS, utcnow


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


def verify_batches(rows, drafts):
    """逐场核对冻结的线索、统一整理和场次清单，拒绝缺项或混批。"""
    tasks = {row.id: row for row in rows if row.target_type in OBJECT_BATCH}
    members = {}
    linked = set()
    for row in tasks.values():
        if row.target_type != 'storyboard_objects':
            continue
        snapshot = records(row.input_snapshot)
        clue = tasks.get(snapshot.get('clue_task'))
        parent = tasks.get(snapshot.get('organization_task'))
        scene = records(snapshot.get('agent_input')).get('sequence_id')
        if not clue or clue.target_type != 'storyboard_clues' or not parent or parent.target_type != 'storyboard_organization':
            raise ValueError('保持停写，对象批次不完整')
        draft = drafts.get(parent.target_id)
        if (not draft or draft['project'] != row.project_id or clue.target_id != parent.target_id
                or records(parent.input_snapshot).get('clue_task') != clue.id):
            raise ValueError('保持停写，对象批次来源不一致')
        scenes = members.setdefault(parent.id, set())
        if not isinstance(scene, str) or not scene or scene in scenes:
            raise ValueError('保持停写，场次范围不明')
        scenes.add(scene)
        linked.update((row.id, parent.id, clue.id))
    for key, scenes in members.items():
        expected = records(tasks[key].input_snapshot.get('agent_input')).get('scenes')
        if (not isinstance(expected, list) or len(expected) != len(scenes)
                or not all(isinstance(scene, str) for scene in expected) or set(expected) != scenes):
            raise ValueError('保持停写，场次清单不完整')
    if linked != tasks.keys():
        raise ValueError('保持停写，对象批次未核实')


def pending_queue(rows, report):
    """普通中断和同库解除等待共用同一资格与完整批次检查。"""
    verify_batches(rows, report['drafts'])
    pending = set()
    for row in rows:
        if row.status in ('queued', 'running'):
            item = report['tasks'][row.id]
            linked = item['batch'] or item['root'] or item['children'] or row.retry_of_task_id
            # 有原受理的独立媒体继续按原编号跟踪，不随旧章节中断，也不能夹带待接续状态。
            tracked_media = row.status == 'running' and 'remote_receipt' in item['keep'] and row.provider_id
            if tracked_media and not linked and row.execution_progress is None and not row.storyboard_interaction:
                continue
            state = records(row.storyboard_interaction)
            legacy = state.keys() == {'resume'} and standalone_step(state['resume'])
            chapter = (row.kind, row.target_type) == ('chapter_analysis', 'chapter_analysis')
            if (not (chapter or row.target_type in OBJECT_BATCH)
                    or row.status not in item['release'] or linked or not legacy):
                raise ValueError('保持停写，存在未核实旧队列')
            pending.add(row.id)
    return pending


async def interrupt(db, approved):
    """只在独占旧副本中断已核实范围。"""
    await require_exclusive(db)
    rows = list(await db.scalars(select(Task).with_for_update()))
    report = await inventory(db)
    if report['blocked'] or report['approvals'] or report['canvases'] or report['labs']:
        raise ValueError('保持停写，存在未核实的依赖')
    pending = pending_queue(rows, report)
    if not pending and approved == {row.id for row in rows if row.error_code == 'upgrade_interrupted'}:
        return
    if pending != approved:
        raise ValueError('保持停写，旧队列范围变化')
    # 完成通知只按等待阶段寻找后继。先撤销全部等待，保留冻结来源和已有结果。
    await db.execute(update(Task).where(Task.id.in_(pending), Task.stage.in_((WAITING_CLUES, WAITING_EXTRACTIONS)))
                     .values(stage='failed'))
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
