"""Project ownership evidence for files presented to external canvas clients."""
from collections.abc import Collection

from sqlalchemy import and_, literal, select, union
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.task import OperationSource
from app.models.studio import Actor, ActorImage, FileItem, FileUsage
from app.models.task import Task, TaskOutput
from app.services.studio.entity_specs import entity_spec


FREE_CANVAS_MCP = 'free_canvas_mcp'
CANVAS_MCP_UPLOAD_USAGE = 'canvas_mcp_upload'
CANVAS_MCP_UPLOAD_PREFIX = 'files/mcp-canvas-uploads/'


def requires_private_file_filter(task: Task) -> bool:
    """旧自由画布任务没有区分 MCP 与工作区，按二者共有的文件范围恢复。"""
    return task.operation_source == OperationSource.mcp or (
        task.is_legacy and not task.project_id and task.target_type in {"canvas_node", "canvas_processor"}
    )


def mcp_upload_origin(canvas_id):
    """Require the trusted storage namespace and its matching free canvas usage."""
    storage_prefix = literal(CANVAS_MCP_UPLOAD_PREFIX) + canvas_id + '/' + FileItem.id + '/'
    return and_(FileUsage.project_id.is_(None), FileUsage.usage_kind == CANVAS_MCP_UPLOAD_USAGE,
                FileUsage.source_ref == canvas_id, FileItem.storage_key.startswith(storage_prefix))


def project_private_file_query(file_ids: Collection[str] | None = None):
    """Return project file IDs for use by media queries before counting or paging."""
    queries = [
        select(FileItem.id.label('file_id')).where(FileItem.is_project_cover.is_(True)),
        select(FileUsage.file_id).where(FileUsage.project_id.is_not(None)),
        select(TaskOutput.file_id).join(Task, Task.id == TaskOutput.task_id).where(Task.project_id.is_not(None)),
    ]
    for kind in ('actor', 'character', 'scene', 'prop', 'costume'):
        spec = entity_spec(kind)
        images = spec.image_model
        queries.append(select(images.file_id).join(spec.model, spec.model.id == getattr(images, spec.id_field))
                       .where(spec.model.project_id.is_not(None), images.file_id.is_not(None)))
    if file_ids is not None:
        queries = [query.where(query.selected_columns[0].in_(file_ids)) for query in queries]
    return union(*queries).subquery()


async def project_private_file_ids(db: AsyncSession, file_ids: Collection[str]) -> set[str]:
    """Find files with project ownership among the requested identities."""
    if not file_ids:
        return set()
    private = project_private_file_query(file_ids)
    return set(await db.scalars(select(private.c.file_id)))


async def private_library_candidate(db: AsyncSession, file_id: str) -> bool:
    """库候选成为正式库档案照之前，管理者能读原件也不能把它直接公开到项目。"""
    adopted = select(ActorImage.id).join(Actor, Actor.id == ActorImage.actor_id).where(
        ActorImage.file_id == file_id, Actor.project_id.is_(None),
    ).exists()
    candidate = select(TaskOutput.task_id).join(Task, Task.id == TaskOutput.task_id).where(
        TaskOutput.file_id == file_id, Task.project_id.is_(None),
        Task.target_type.in_(("library_appearance_candidate", "actor_portrait")), ~adopted,
    )
    return await db.scalar(candidate.limit(1)) is not None
