"""首页跨项目画布与资产库的限量摘要查询。"""
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import and_, func, literal, or_, select, union_all

from app.core.tenant_access import TenantAsyncSession
from app.services.generation_canvas.store import filter_canvas_covers, free_canvas_scope
from app.services.studio.project_access import readable_projects
from app.models.generation_canvas import GenerationCanvas
from app.models.studio import Project
from app.services.chapters.canvases import delivered_chapter_canvases
from app.schemas.studio.home import HomeRecentAsset, HomeRecentCanvas
from app.services.studio.entity_specs import entity_spec
from app.services.studio.entity_thumbnails import resolve_thumbnails


def _timestamp_column(db: TenantAsyncSession, column):
    """MySQL 按会话时区把 DATETIME 转为时间戳；SQLite 的 CURRENT_TIMESTAMP 已使用 UTC。"""
    if db.get_bind().dialect.name == "mysql":
        return func.unix_timestamp(column).label("display_updated_at")
    return column.label("display_updated_at")


def _updated_at(value: datetime | int | Decimal) -> datetime:
    if isinstance(value, datetime):
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
    return datetime.fromtimestamp(float(value), UTC)


async def recent_canvases(db: TenantAsyncSession) -> list[HomeRecentCanvas]:
    """读取最近保存的独立画布及已交付的章节画布。"""
    canvas = GenerationCanvas
    delivered = delivered_chapter_canvases().subquery()
    recent = (
        select(canvas.id, canvas.updated_at, canvas.kind, Project.name.label("project_name"),
               Project.id.label("project_id"), delivered.c.chapter_id)
        .outerjoin(Project, Project.id == canvas.project_id)
        .outerjoin(delivered, delivered.c.id == canvas.id)
        .where(or_(
            and_(canvas.kind == "free", canvas.project_id.is_(None), *free_canvas_scope(db)),
            and_(Project.id.in_(await readable_projects(db)), delivered.c.chapter_id.is_not(None)),
        ))
        .order_by(canvas.updated_at.desc(), canvas.id.desc())
        .limit(3)
        .subquery()
    )
    # 先限制结果，再读取 JSON 字段，避免将大文档带入数据库排序。
    rows = await db.execute(
        select(
            recent.c.id, recent.c.kind, recent.c.project_name, recent.c.project_id, recent.c.chapter_id,
            _timestamp_column(db, recent.c.updated_at),
            canvas.document["name"].as_string().label("name"),
            func.nullif(canvas.document["cover_file_id"].as_string(), "null").label("cover_file_id"),
        )
        .join(canvas, canvas.id == recent.c.id)
        .order_by(recent.c.updated_at.desc(), recent.c.id.desc())
    )
    summaries = [
        HomeRecentCanvas(
            id=row.id, kind=row.kind, name=row.name, updated_at=_updated_at(row.display_updated_at),
            cover_file_id=row.cover_file_id, project_name=row.project_name,
            project_id=row.project_id, chapter_id=row.chapter_id,
        )
        for row in rows
    ]
    await filter_canvas_covers(db, summaries)
    return summaries


async def recent_assets(db: TenantAsyncSession) -> list[HomeRecentAsset]:
    """合并四类库内资产，按档案更新时间取前六项并批量补齐缩略图。"""
    specs = {kind: entity_spec(kind) for kind in ("actor", "scene", "prop", "costume")}
    candidates = union_all(*(
        select(literal(kind).label("type"), spec.model.id, spec.model.name, spec.model.updated_at)
        .where(spec.model.project_id.is_(None))
        for kind, spec in specs.items()
    )).subquery()
    rows = (await db.execute(
        select(candidates.c.id, candidates.c.type, candidates.c.name, _timestamp_column(db, candidates.c.updated_at))
        .order_by(candidates.c.updated_at.desc(), candidates.c.type, candidates.c.id)
        .limit(6)
    )).all()
    thumbnails = {
        kind: await resolve_thumbnails(
            db, image_model=spec.image_model, parent_field_name=spec.id_field,
            parent_ids=[row.id for row in rows if row.type == kind],
        )
        for kind, spec in specs.items()
    }
    return [
        HomeRecentAsset(
            id=row.id, type=row.type, name=row.name, updated_at=_updated_at(row.display_updated_at),
            thumbnail=thumbnails[row.type].get(row.id),
        )
        for row in rows
    ]
