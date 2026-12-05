"""Project ownership evidence for files presented to external canvas clients."""
from collections.abc import Collection

from sqlalchemy import select, union
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.studio import FileItem, FileUsage
from app.models.task import Task, TaskOutput
from app.services.studio.entity_specs import entity_spec


FREE_CANVAS_MCP = 'free_canvas_mcp'


async def project_private_file_ids(db: AsyncSession, file_ids: Collection[str]) -> set[str]:
    """Find files with project ownership, including historical output and asset images."""
    if not file_ids:
        return set()
    queries = [
        select(FileItem.id).where(FileItem.id.in_(file_ids), FileItem.is_project_cover.is_(True)),
        select(FileUsage.file_id).where(FileUsage.file_id.in_(file_ids), FileUsage.project_id.is_not(None)),
        select(TaskOutput.file_id).join(Task, Task.id == TaskOutput.task_id)
        .where(TaskOutput.file_id.in_(file_ids), Task.project_id.is_not(None)),
    ]
    for kind in ('actor', 'character', 'scene', 'prop', 'costume'):
        spec = entity_spec(kind)
        images = spec.image_model
        queries.append(select(images.file_id).join(spec.model, spec.model.id == getattr(images, spec.id_field))
                       .where(images.file_id.in_(file_ids), spec.model.project_id.is_not(None)))
    return set(await db.scalars(union(*queries)))
