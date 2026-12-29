"""在业务数据库会话内实现文件元数据仓储。"""

from dataclasses import asdict
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.utils import apply_keyword_filter, apply_order, paginate
from app.core.contracts.generation import APPEARANCE_IMAGE_TARGETS
from app.core.contracts.file_service import (
    FileConflict, FileListQuery, FileNotFound, FilePatch, FileRecord, FileUpload, FileUsageRecord, InvalidGeneratedOutput, PendingFileDeletion,
)
from app.core.tenant_access import TenantAsyncSession, TenantSession
from app.models.character_looks import BorrowedLookImage, CharacterLook, CharacterLookImage
from app.models.directing import CutFrame, Sequence, Take
from app.models.studio import Chapter, Character, FileItem, FileUsage, Project
from app.services.studio.entity_specs import ASSET_IMAGE_KINDS, entity_spec
from app.models.task import Task, TaskInput, TaskOutput
from app.services.common import entity_not_found, flush_and_refresh, patch_model
from app.services.studio.file_history_impacts import has_history_impact
from app.services.studio.file_access import file_condition, visible_file
from app.services.studio.project_access import readable_projects
from app.services.studio.file_scope import CANVAS_MCP_UPLOAD_PREFIX, mcp_upload_origin
from app.services.studio.file_usages import list_files_by_scope_paginated, remove_upload_retention, upsert_file_usage
from app.services.task_service import TaskService
from app.services.task_queries import task_file_state


FILE_ORDER_FIELDS = {"display_name", "created_at", "updated_at"}


def _file_record(item: FileItem) -> FileRecord:
    """将持久化行投影为业务文件记录。"""
    return FileRecord(
        id=item.id, type=item.type, name=item.display_name, storage_key=item.storage_key,
        content_type=item.content_type, size_bytes=item.size_bytes, tags=item.tags,
        thumbnail_key=item.thumbnail_key, is_project_cover=item.is_project_cover,
        content_hash=item.content_hash, duration_ms=item.duration_ms, width=item.width, height=item.height,
        delete_requested_at=item.delete_requested_at, deleted_at=item.deleted_at,
        delete_storage_failed=item.delete_storage_failed,
    )


class SqlAlchemyFileMetadataRepository:
    """投影文件记录，保留现有业务事务及文件行锁。"""

    def __init__(self, db: AsyncSession, *, confirmed_history=None):
        if not isinstance(db.sync_session, TenantSession):
            raise ValueError("文件元数据需要租户会话")
        self._db = db
        self._confirmed_history = confirmed_history

    async def generated_output_state(self, task_id: str, ordinal: int) -> tuple[bool, str | None]:
        """未登记时返回实际任务目标，用于选择归档前校验。"""
        if await self._db.get(TaskOutput, (task_id, ordinal)) is not None:
            return True, None
        task = await self._db.get(Task, task_id)
        return False, task.target_type if task else None

    async def register_generated_output(self, task_id: str, ordinal: int, file_id: str) -> None:
        """原执行资格失效时回滚登记，不能误删接管者正在复用的存储对象。"""
        if await TaskService(self._db).add_output(task_id, ordinal=ordinal, file_id=file_id) is None:
            raise InvalidGeneratedOutput("output_registration_stopped")

    async def get(self, file_id: str, *, for_update: bool = False) -> FileRecord | None:
        """读取文件身份和状态，可与引用检查、删除操作共享同一行锁。"""
        stmt = select(FileItem).where(FileItem.id == file_id, await file_condition(self._db))
        if for_update:
            stmt = stmt.with_for_update()
        item = await self._db.scalar(stmt.execution_options(populate_existing=True))
        return _file_record(item) if item is not None else None

    async def list_files(self, query: FileListQuery) -> tuple[list[FileRecord], int]:
        """保留全局查询和项目用途查询各自的筛选、排序及分页规则。"""
        if query.project_id is not None:
            items, total = await list_files_by_scope_paginated(
                self._db, project_id=query.project_id, chapter_title=query.chapter_title,
                q=query.q, order=query.order, is_desc=query.is_desc, page=query.page,
                page_size=query.page_size, file_type=query.file_type, position_ids=query.position_ids,
            )
        else:
            pending = FileItem.delete_requested_at
            stmt = select(FileItem).where(
                pending.is_not(None) if query.delete_storage_failed else pending.is_(None),
                FileItem.delete_storage_failed.is_(query.delete_storage_failed), FileItem.deleted_at.is_(None),
                FileItem.is_project_cover.is_(False), await file_condition(self._db),
            )
            if query.position_ids is not None:
                stmt = stmt.where(FileItem.id.in_(query.position_ids))
            if query.file_type is not None:
                stmt = stmt.where(FileItem.type == query.file_type)
            stmt = apply_keyword_filter(stmt, q=query.q, fields=[FileItem.display_name])
            stmt = apply_order(
                stmt, model=FileItem, order="display_name" if query.order == "name" else query.order, is_desc=query.is_desc,
                allow_fields=FILE_ORDER_FIELDS, default="created_at",
            )
            items, total = await paginate(
                self._db, stmt=stmt.order_by(FileItem.id), page=query.page, page_size=query.page_size,
            )
        return [_file_record(item) for item in items], total

    async def get_with_usages(self, file_id: str) -> tuple[FileRecord, list[FileUsageRecord]] | None:
        """使用同一会话读取文件详情及用途，避免懒加载逃离事务。"""
        stmt = select(FileItem).where(FileItem.id == file_id)
        usages = FileItem.usages
        if not isinstance(self._db, TenantAsyncSession):
            raise ValueError("文件详情需要用户会话")
        projects = await readable_projects(self._db)
        stmt = stmt.where(visible_file(self._db, projects))
        allowed = FileUsage.project_id.in_(projects)
        if self._db.access.principal.membership.is_tenant_admin:
            allowed = or_(allowed, FileUsage.project_id.is_(None))
        usages = usages.and_(allowed)
        item = await self._db.scalar(stmt.options(selectinload(usages)).execution_options(populate_existing=True))
        if item is None:
            return None
        return _file_record(item), [
            FileUsageRecord(
                id=usage.id, file_id=usage.file_id, project_id=usage.project_id,
                chapter_id=usage.chapter_id, usage_kind=usage.usage_kind, source_ref=usage.source_ref,
            )
            for usage in item.usages
        ]

    async def update(self, file_id: str, changes: FilePatch) -> FileRecord:
        """将调用方事务中持有的行锁下的业务更新写入文件记录。"""
        item = await self._db.get(FileItem, file_id)
        if item is None:
            raise FileNotFound(entity_not_found("File"))
        patch_model(item, dict(changes))
        return _file_record(await flush_and_refresh(self._db, item))

    async def add(self, record: FileRecord, *, upload: FileUpload | None = None) -> None:
        """新上传的首次登记与归属同时写入。只有独立上传能保留个人读取依据。"""
        item = FileItem(**asdict(record))
        if upload is not None:
            if not isinstance(self._db, TenantAsyncSession):
                raise ValueError("上传需要用户会话")
            if upload.project_id:
                item.usages.append(FileUsage(
                    project_id=upload.project_id, chapter_id=upload.chapter_id,
                    usage_kind=upload.usage_kind or "upload", source_ref=(upload.source_ref or "")[:128],
                ))
            else:
                item.owner_user_id = self._db.access.principal.user.user_id
        self._db.add(item)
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

    async def require_unreferenced(
        self, record: FileRecord, *, project_id: str | None = None, ignored_usage_ids: tuple[int, ...] = (),
    ) -> None:
        """历史任务引用不阻止删除字节，保护活动任务和实际业务引用。"""
        from app.services.studio.plan_references import plan_references
        from app.services.studio.resource_references import require_no_saved_references

        if await self._db.blocked_portrait_files({record.id}):
            raise FileConflict("原件来源或依赖未核清，请保留文件")
        if await plan_references(self._db, {record.id}, project_id):
            raise FileConflict("素材仍被业务使用")

        try:
            await require_no_saved_references(
                self._db, {"file_id": record.id}, label=f"图片「{record.name}」", within_project=project_id,
            )
        except HTTPException as error:
            if error.status_code != 409:
                raise
            raise FileConflict(error.detail) from error
        usage = select(FileUsage.id).where(FileUsage.file_id == record.id)
        if ignored_usage_ids:
            usage = usage.where(FileUsage.id.not_in(ignored_usage_ids))
        if project_id is not None:
            usage = usage.where(FileUsage.project_id == project_id)
        if record.storage_key.startswith(CANVAS_MCP_UPLOAD_PREFIX):
            upload_origin = select(FileItem.id).where(
                FileItem.id == FileUsage.file_id, mcp_upload_origin(FileUsage.source_ref),
            ).exists()
            usage = usage.where(~upload_origin)
        if await self._db.scalar(usage.limit(1)) is not None:
            raise FileConflict("素材仍被业务使用")

        for kind in ASSET_IMAGE_KINDS:
            spec = entity_spec(kind)
            image = spec.image_model
            refs = select(image.id).where(image.file_id == record.id)
            if project_id is not None:
                refs = refs.join(spec.model, spec.model.id == getattr(image, spec.id_field)).where(
                    spec.model.project_id == project_id,
                )
            if await self._db.scalar(refs.limit(1)) is not None:
                raise FileConflict("素材仍被业务使用")

        for member in (CharacterLookImage, BorrowedLookImage):
            refs = select(member.file_id).where(member.file_id == record.id)
            if project_id is not None:
                if member is CharacterLookImage:
                    refs = refs.join(CharacterLook, CharacterLook.id == member.look_id)
                    owner = CharacterLook.character_id
                else:
                    owner = member.character_id
                refs = refs.join(Character, Character.id == owner).where(Character.project_id == project_id)
            if await self._db.scalar(refs.limit(1)) is not None:
                raise FileConflict("素材仍被业务使用")

        # 固定记录不能只依赖可解除的目录关系。保留真实场次、章节和封面引用。
        covers = select(Project.id).where(Project.cover_file_id == record.id)
        if project_id is not None:
            covers = covers.where(Project.id == project_id)
        if await self._db.scalar(covers.limit(1)) is not None:
            raise FileConflict("请在项目设置中管理封面")
        for model in (Take, CutFrame):
            fixed = select(model.id).where(model.file_id == record.id)
            if project_id is not None:
                fixed = fixed.join(Sequence, Sequence.id == model.sequence_id).join(
                    Chapter, Chapter.id == Sequence.chapter_id,
                ).where(Chapter.project_id == project_id)
            if await self._db.scalar(fixed.limit(1)) is not None:
                raise FileConflict("素材仍被固定记录使用")
        for relation in (TaskInput, TaskOutput):
            active = select(relation.task_id).join(Task, Task.id == relation.task_id).where(
                relation.file_id == record.id, task_file_state(relation) != "history",
            ).limit(1)
            if project_id is not None:
                active = active.where(Task.project_id == project_id)
            if await self._db.scalar(active) is not None:
                raise FileConflict("文件仍在使用或依赖尚未核清")

    async def mark_delete_requested(self, file_id: str, at: datetime) -> None:
        """文件锁内保留仍可找回的候选，历史状态只说明执行已结束。"""
        if await has_history_impact(self._db, file_id, self._confirmed_history):
            raise FileConflict("请重新核对文件归属和使用")
        for relation in (TaskInput, TaskOutput):
            candidate = select(relation.task_id).join(Task, Task.id == relation.task_id).where(
                relation.file_id == file_id, Task.target_type.in_(APPEARANCE_IMAGE_TARGETS),
            ).limit(1)
            if await self._db.scalar(candidate) is not None:
                raise FileConflict("外貌候选任务仍需保留原件")
        await self._db.execute(update(FileItem).where(FileItem.id == file_id).values(delete_requested_at=at))

    async def upload_retention_ids(self, file_id: str, project_id: str) -> tuple[int, ...]:
        """返回文件在指定项目中的上传保留关系。"""
        ids = await self._db.scalars(select(FileUsage.id).where(
            FileUsage.file_id == file_id, FileUsage.project_id == project_id,
            FileUsage.usage_kind == "generation_upload",
        ))
        return tuple(ids)

    async def remove_upload_retention(self, usage_ids: tuple[int, ...]) -> None:
        """在当前事务中移除已校验的上传保留关系。"""
        await remove_upload_retention(self._db, usage_ids)

    async def list_pending_deletions(self, *, after_id: str, limit: int) -> list[PendingFileDeletion]:
        """每页只扫描一次共享关系，领取后按主键复核。"""
        rows = (await self._db.execute(select(FileItem.id, FileItem.storage_key, FileItem.thumbnail_key).where(
            FileItem.delete_requested_at.is_not(None), FileItem.deleted_at.is_(None), FileItem.id > after_id,
        ).order_by(FileItem.id).limit(limit))).all()
        if not rows:
            return []
        candidates = {key for _, original, thumb in rows for key in (original, thumb) if key}
        references = await self._db.execute(select(
            FileItem.id, FileItem.storage_key, FileItem.thumbnail_key,
        ).where(
            FileItem.deleted_at.is_(None),
            or_(FileItem.storage_key.in_(candidates), FileItem.thumbnail_key.in_(candidates)),
        ))
        # MySQL 缩略图列可能忽略大小写，按存储键原文归集。
        by_key: dict[str, set[str]] = {}
        for file_id, original, thumb in references:
            for key in (original, thumb):
                if key:
                    by_key.setdefault(key, set()).add(file_id)
        return [
            PendingFileDeletion(
                file_id, tuple(sorted(by_key[original] | by_key.get(thumb, set()))),
                tuple(key for key in dict.fromkeys((original, thumb)) if key),
            )
            for file_id, original, thumb in rows
        ]

    async def deletion_keys(self, item: PendingFileDeletion) -> tuple[tuple[str, ...], dict[str, int | None]] | None:
        """已受理文件的对象键固定，最后完成的一件负责释放共享对象。"""
        rows = (await self._db.execute(select(
            FileItem.id, FileItem.storage_key, FileItem.thumbnail_key,
            FileItem.delete_requested_at, FileItem.deleted_at,
        ).where(FileItem.id.in_(item.reference_ids)))).all()
        if len(rows) != len(item.reference_ids):
            return None
        protected = set()
        keys = None
        for file_id, original, thumb, requested, deleted in rows:
            if deleted:
                continue
            if file_id != item.id:
                protected.update((original, thumb))
            elif requested:
                keys = (original, thumb)
        if keys is None or {key for key in keys if key} != set(item.keys):
            return None
        sizes = await self._db.scalar(select(FileItem.deletion_sizes).where(FileItem.id == item.id))
        return tuple(key for key in item.keys if key not in protected), sizes or {}

    async def record_deletion_sizes(self, file_id: str, sizes: dict[str, int | None]) -> None:
        """在发出 DELETE 前持久化长度，重启时只按键覆盖，不累加。"""
        await self._db.execute(update(FileItem).where(
            FileItem.id == file_id, FileItem.delete_requested_at.is_not(None), FileItem.deleted_at.is_(None),
        ).values(deletion_sizes=sizes))

    async def mark_delete_storage_failed(self, file_id: str) -> None:
        """迟到的失败不能覆盖已完成的申请。"""
        await self._db.execute(update(FileItem).where(
            FileItem.id == file_id, FileItem.delete_requested_at.is_not(None), FileItem.deleted_at.is_(None),
            FileItem.delete_storage_failed.is_(False),
        ).values(delete_storage_failed=True))

    async def mark_deleted(self, file_id: str, at: datetime) -> None:
        """只更新待清理状态，重复记账不覆盖已经保存的时间。"""
        await self._db.execute(update(FileItem).where(
            FileItem.id == file_id, FileItem.delete_requested_at.is_not(None), FileItem.deleted_at.is_(None),
        ).values(deleted_at=at, delete_storage_failed=False))

    async def has_registered_key(self, key: str) -> bool:
        """包括历史记录登记的原件和缩略图。"""
        return bool(await self._db.scalar(select(select(FileItem.id).where(or_(
            FileItem.storage_key == key, FileItem.thumbnail_key == key,
        )).exists())))

    async def has_active_task(self, task_id: str) -> bool:
        """保护尚未确认结束的生成任务。"""
        return bool(await self._db.scalar(select(select(Task.id).where(
            Task.id == task_id, task_file_state() != "history",
        ).exists())))
