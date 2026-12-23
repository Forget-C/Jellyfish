"""在删除原目标的同一事务切断历史任务，编号可复用，旧授权不可复用。"""

from sqlalchemy import and_, or_, update

from app.models.task import Task
from app.services.studio.asset_task_access import ANALYSIS_TARGETS


async def retire_tasks(db, condition):
    """调用方已锁定目标。保留任务原始归属、状态、实收和最后业务更新时间。"""
    await db.execute(update(Task).where(condition, Task.target_removed.is_(False))
                     .values(target_removed=True, updated_at=Task.updated_at)
                     .execution_options(synchronize_session=False))


async def retire_asset_tasks(db, kind, asset_id, slot_id=None):
    """槽位和资产编号都可能复用，不能以秒级创建时间判断先后。"""
    slot = and_(Task.target_type == f"{kind}_image_slot",
                Task.input_snapshot["target_parent_id"].as_string() == asset_id)
    if slot_id is not None:
        await retire_tasks(db, and_(slot, Task.target_id == str(slot_id)))
        return
    analysis = and_(Task.target_type.in_([key for key, value in ANALYSIS_TARGETS.items() if value == kind]),
                    Task.target_id == f"{kind}_image:{asset_id}")
    await retire_tasks(db, or_(slot, analysis))


async def retire_chapter_tasks(db, chapter):
    """正式章、基于该章的新建稿分析与改稿工具都不能随同号新章恢复。"""
    chapter_types = ("chapter_analysis", "directing_chapter", "script_simplification",
                     "script_optimization", "consistency_check", "script_processing")
    await retire_tasks(db, and_(Task.project_id == chapter.project_id, or_(
        and_(Task.target_type.in_(chapter_types), Task.target_id == chapter.id),
        Task.input_snapshot["task_public_metadata"]["chapter_id"].as_string() == chapter.id,
        Task.input_snapshot["chapter_id"].as_string() == chapter.id,
    )))
