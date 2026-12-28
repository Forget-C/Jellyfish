"""全量查询项目，先应用项目事实筛选和排序，再分页。"""

from collections import Counter

from sqlalchemy import String, and_, cast, func, literal, or_, select
from sqlalchemy.orm import aliased

from app.core.tenant_access import TenantAsyncSession
from app.services.studio.project_access import readable_projects
from app.api.utils import apply_order, normalize_q, paginate
from app.models.directing import StoryboardDraft
from app.models.studio import Chapter, Project
from app.models.task import Task
from app.schemas.studio.projects import ProjectFacts, ProjectRead
from app.services.chapters.canvases import delivered_chapter_canvases
from app.services.task_service import AWAITING_STORYBOARD_ANSWER
from app.services.task_visibility import TARGET_COLUMNS, TaskRead, task_reads

PROJECT_ORDER_FIELDS = {"name", "created_at", "updated_at", "progress"}
# 与项目卡片的 String.trim() 一致，覆盖制表符、换行和全角空格。
_BLANK_SOURCE = "^[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*$"


def _drafts():
    return select(Chapter.project_id).join(StoryboardDraft).where(StoryboardDraft.stage != "delivered")


async def _pending_tasks(db: TenantAsyncSession, project_ids: list[str]):
    """忽略已重试的故障以及已被替换或不再属于当前草稿的分镜任务。"""
    retry = aliased(Task)
    retried = select(retry.id).where(retry.retry_of_task_id == Task.id).exists()
    task_ids = cast(StoryboardDraft.task_ids, String)
    if db.get_bind().dialect.name == "mysql":
        # JSON 转文本沿用连接排序规则，可能与任务表不同。任务 ID 按字符精确匹配。
        task_ids = task_ids.collate("utf8mb4_bin")
    active = select(StoryboardDraft.id).join(Chapter).where(
        Chapter.project_id == Task.project_id, StoryboardDraft.stage != 'delivered',
        StoryboardDraft.id == Task.target_id,
        task_ids.contains(literal('"') + Task.id + '"'),
    ).exists()
    candidates = select(*TARGET_COLUMNS, Task.status).where(
        Task.project_id.in_(project_ids),
        Task.target_removed.is_(False),
        or_(Task.status == "failed",
            and_(Task.status == "running", Task.stage == AWAITING_STORYBOARD_ANSWER)),
        ~retried,
        or_(Task.target_type.is_(None), Task.target_type != "storyboard_draft", active),
    )
    # 与任务中心共用真实目标及发起人核实。旧记录管理核查不计入当前项目待办。
    rows = (await db.execute(candidates)).all()
    reads = await task_reads(db, rows)
    return Counter((row.project_id, row.status) for row in rows
                   if reads.get(row.id) in {TaskRead.PRIVATE, TaskRead.SHARED})


def _formal():
    return delivered_chapter_canvases().with_only_columns(Chapter.project_id)


async def project_summaries(db: TenantAsyncSession, projects: list[Project]) -> list[ProjectRead]:
    """按本页项目批量读取全量章节及任务，不逐项请求章节正文。"""
    ids = [item.id for item in projects]
    if not ids:
        return []
    chapters = await db.execute(select(
        Chapter.project_id, func.count(), func.max(Chapter.raw_text.regexp_match(_BLANK_SOURCE)),
    ).where(Chapter.project_id.in_(ids)).group_by(Chapter.project_id))
    source = {key: (count, bool(missing)) for key, count, missing in chapters}
    canvases, drafts = [
        dict((await db.execute(stmt.add_columns(func.count()).where(
            Chapter.project_id.in_(ids)).group_by(Chapter.project_id))).all())
        for stmt in (_formal(), _drafts())
    ]
    pending = await _pending_tasks(db, ids)
    rows = []
    for project in projects:
        key = project.id
        count, missing = source.get(key, (0, True))
        facts = ProjectFacts(chapters=count, missing_source=missing, canvases=canvases.get(key, 0),
                             drafts=drafts.get(key, 0), awaiting_answer=pending.get((key, "running"), 0),
                             failed=pending.get((key, "failed"), 0))
        rows.append(ProjectRead.model_validate(project).model_copy(update={"facts": facts}))
    return rows


async def list_project_page(
    db: TenantAsyncSession,
    *,
    q: str | None,
    order: str | None,
    is_desc: bool,
    stage: str | None,
    page: int,
    page_size: int,
) -> tuple[list[Project], int]:
    """筛选并稳定排序后返回一页项目及匹配总数。"""
    visible = await readable_projects(db)
    stmt = select(Project).where(Project.id.in_(visible))
    if keyword := normalize_q(q):
        stmt = stmt.where(or_(
            Project.name.icontains(keyword, autoescape=True),
            Project.description.icontains(keyword, autoescape=True),
        ))
    project_chapters = select(Chapter.id).where(Chapter.project_id == Project.id)
    if stage == "edit_raw":
        stmt = stmt.where(or_(
            ~project_chapters.exists(),
            project_chapters.where(Chapter.raw_text.regexp_match(_BLANK_SOURCE)).exists(),
        ))
    elif stage == "canvas":
        stmt = stmt.where(Project.id.in_(_formal()))
    elif stage == "draft":
        stmt = stmt.where(Project.id.in_(_drafts()))
    elif stage == "pending":
        pending = await _pending_tasks(db, visible)
        stmt = stmt.where(Project.id.in_({key for key, _ in pending}))
    if order == "chapter_count":
        chapter_count = project_chapters.with_only_columns(func.count(Chapter.id)).scalar_subquery()
        stmt = stmt.order_by(chapter_count.desc() if is_desc else chapter_count.asc())
    else:
        stmt = apply_order(stmt, model=Project, order=order, is_desc=is_desc,
                           allow_fields=PROJECT_ORDER_FIELDS, default="created_at")
    return await paginate(db, stmt=stmt.order_by(Project.id), page=page, page_size=page_size)
