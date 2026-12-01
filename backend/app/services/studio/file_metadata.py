"""在业务数据库会话内实现文件元数据仓储。"""

from dataclasses import asdict

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.file_service import FileRecord
from app.models.studio import FileItem, Project
from app.models.task import Task, TaskOutput
from app.services.studio.file_usages import upsert_file_usage
from app.services.task_service import TaskService, utcnow


class SqlAlchemyFileMetadataRepository:
    """投影文件记录，保留现有业务事务及文件行锁。"""

    def __init__(self, db: AsyncSession):
        self._db = db

    async def generated_output_state(self, task_id: str, ordinal: int) -> tuple[bool, bool]:
        """查询已登记的输出以及场次交付所需的媒体属性。"""
        if await self._db.get(TaskOutput, (task_id, ordinal)) is not None:
            return True, False
        task = await self._db.get(Task, task_id)
        return False, task is not None and task.target_type == "directing_unit"

    async def register_generated_output(self, task_id: str, ordinal: int, file_id: str) -> None:
        """在调用方事务内维护任务输出或登记待回收文件。"""
        if await TaskService(self._db).add_output(task_id, ordinal=ordinal, file_id=file_id) is None:
            await self._db.execute(update(FileItem).where(FileItem.id == file_id).values(delete_requested_at=utcnow()))

    async def get(self, file_id: str, *, for_update: bool = False) -> FileRecord | None:
        """读取文件身份和状态，可与引用检查、删除操作共享同一行锁。"""
        item = await self._db.get(FileItem, file_id, with_for_update=for_update, populate_existing=True)
        if item is None:
            return None
        return FileRecord(
            id=item.id, type=item.type, name=item.name, storage_key=item.storage_key,
            content_type=item.content_type, size_bytes=item.size_bytes, tags=item.tags,
            thumbnail_key=item.thumbnail_key, is_project_cover=item.is_project_cover,
            content_hash=item.content_hash, duration_ms=item.duration_ms,
            delete_requested_at=item.delete_requested_at, deleted_at=item.deleted_at,
        )

    async def add(self, record: FileRecord) -> None:
        """在现有事务中登记记录，使随后写入的文件用途能取得该记录。"""
        self._db.add(FileItem(**asdict(record)))
        await self._db.flush()

    async def project_exists(self, project_id: str) -> bool:
        """检查上传关联的项目是否存在。"""
        return await self._db.get(Project, project_id) is not None

    async def record_usage(
        self, file_id: str, *, project_id: str, chapter_id: str | None, usage_kind: str,
        source_ref: str | None,
    ) -> None:
        """由现有用途服务在同一会话中维护文件引用。"""
        await upsert_file_usage(
            self._db, file_id=file_id, project_id=project_id, chapter_id=chapter_id,
            usage_kind=usage_kind, source_ref=source_ref,
        )
