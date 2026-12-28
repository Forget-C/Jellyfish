"""在删除原目标的同一事务切断历史任务，编号可复用，旧授权不可复用。"""

from sqlalchemy import and_, literal, or_, select

from app.models.task import Task
from app.services.task_service import TaskService
from app.services.studio.asset_task_access import ANALYSIS_TARGETS, SLOT_TARGETS
from app.services.studio.entity_specs import entity_spec


async def retire_project_tasks(db, project_id):
    """旧任务可能只记录了资产，必须在项目级联删除前按实际父链核对。"""
    legacy_targets = []
    for target, kind in SLOT_TARGETS.items():
        model = entity_spec(kind).model
        parents = select(model.id).where(model.project_id == project_id)
        legacy_targets.append(and_(Task.target_type == target,
                                   Task.input_snapshot["target_parent_id"].as_string().in_(parents)))
    for target, kind in ANALYSIS_TARGETS.items():
        model = entity_spec(kind).model
        ids = select(literal(f"{kind}_image:") + model.id).where(model.project_id == project_id)
        legacy_targets.append(and_(Task.target_type == target, Task.target_id.in_(ids)))
    await TaskService(db).retire_targets(or_(Task.project_id == project_id, and_(
        Task.project_id.is_(None), Task.is_legacy.is_(True), or_(*legacy_targets),
    )))


def asset_task_condition(kind, asset_id, slot_id=None):
    """槽位和资产编号都可能复用，不能以秒级创建时间判断先后。"""
    slot = and_(Task.target_type == f"{kind}_image_slot",
                Task.input_snapshot["target_parent_id"].as_string() == asset_id)
    if slot_id is not None:
        return and_(slot, Task.target_id == str(slot_id))
    if kind == "character":
        slot = or_(slot, and_(Task.target_type == "character_look_image_slot",
                              Task.input_snapshot["target_parent_id"].as_string() == asset_id))
    analysis = and_(Task.target_type.in_([key for key, value in ANALYSIS_TARGETS.items() if value == kind]),
                    Task.target_id == f"{kind}_image:{asset_id}")
    return or_(slot, analysis)


async def retire_asset_tasks(db, kind, asset_id, slot_id=None):
    """与删除前影响检查共用任务目标条件。"""
    await TaskService(db).retire_targets(asset_task_condition(kind, asset_id, slot_id))


def chapter_task_condition(chapter):
    """正式章、基于该章的新建稿分析与改稿工具都不能随同号新章恢复。"""
    chapter_types = ("chapter_analysis", "directing_chapter", "script_simplification",
                     "script_optimization", "consistency_check", "script_processing")
    return and_(Task.project_id == chapter.project_id, or_(
        and_(Task.target_type.in_(chapter_types), Task.target_id == chapter.id),
        and_(Task.target_type == "chapter_draft_analysis",
             Task.input_snapshot["task_public_metadata"]["chapter_id"].as_string().is_(None),
             Task.input_snapshot["task_public_metadata"]["draft_id"].as_string() == chapter.id),
        Task.input_snapshot["task_public_metadata"]["chapter_id"].as_string() == chapter.id,
        Task.input_snapshot["chapter_id"].as_string() == chapter.id,
    ))


async def retire_chapter_tasks(db, chapter):
    await TaskService(db).retire_targets(chapter_task_condition(chapter))
