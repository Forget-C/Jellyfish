"""Explicit story identities under the studio project's existing access scope."""
from dataclasses import dataclass
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.tenant import get_tenant_db
from app.core.permissions import Action
from app.core.tenant_access import TenantAsyncSession
from app.models.studio import Chapter
from app.schemas.common import ApiResponse, success_response
from app.schemas.studio.story_undo import UndoEntry
from app.schemas.studio.story_removal import RemovalCommand, RemovalPreview, RemovalReceipt, RemovalTarget
from app.schemas.studio.story_merge import MergeCommand, MergePair, MergePreview, MergeReceipt
from app.services.studio import story_merge, story_role_change, story_removal
from app.schemas.studio.story_role_change import RoleCommand, RolePlan, RolePreview, RoleReceipt
from app.schemas.studio.story_identities import StoryIdentity, StoryList, StoryQuery, StoryWrite
from app.schemas.studio.story_search import StorySearchBatch, CandidateResults
from app.services.studio.project_access import allows_story
from app.services.studio.story_identities import ProjectStoryGraph

router = APIRouter(prefix="/projects/{project_id}/story-identities")


@dataclass(frozen=True)
class StoryAccess:
    """A trusted, project-specific grant. Read permission alone never allows a write."""

    project_id: str
    read: bool = True

    @property
    def readable_project(self) -> str | None:
        return self.project_id if self.read else None


async def story_project(request: Request, db: AsyncSession = Depends(get_tenant_db, scope="function")) -> str:
    """章节分析沿用项目资料的读取授权，正式章以数据库中的归属为准。"""
    if "project_id" in request.path_params:
        return request.path_params["project_id"]
    if chapter := request.path_params.get("chapter_id"):
        return await db.scalar(select(Chapter.project_id).where(Chapter.id == chapter)) or ""
    if not await request.body():
        return ""
    body = await request.json()
    return body.get("project_id", "") if isinstance(body, dict) else ""


async def story_access(project_id: str = Depends(story_project),
                       db: TenantAsyncSession = Depends(get_tenant_db, scope="function")) -> StoryAccess:
    """每次按真实项目重查故事资料的授权，旧游标和历史选择不提供资格。"""
    if not isinstance(project_id, str) or not project_id:
        return StoryAccess("", read=False)
    read = await allows_story(db, project_id, "read")
    return StoryAccess(project_id, read=read)


def project_graph(project_id: str, access: StoryAccess = Depends(story_access),
                  db: AsyncSession = Depends(get_tenant_db, scope="function")) -> ProjectStoryGraph:
    """Verify the route against the server grant before looking up any project data."""
    if access.project_id != project_id or not access.read:
        raise HTTPException(403, "无权读取故事资料")
    return ProjectStoryGraph(db, project_id)


async def require_graph_change(graph: ProjectStoryGraph, action: Action) -> None:
    """只在实际预演和提交时核权，写资格暂不可用不阻止只读回查。"""
    await graph.project(lock=True)
    if not await allows_story(graph.db, graph.project_id, action):
        raise HTTPException(403, "无权修改故事资料")


async def writable_graph(graph: ProjectStoryGraph = Depends(project_graph)) -> ProjectStoryGraph:
    """合并、拆分、修订和撤销均修改现有项目资料。"""
    await require_graph_change(graph, "update")
    return graph


async def removal_graph(graph: ProjectStoryGraph = Depends(project_graph)) -> ProjectStoryGraph:
    """独立移除的预演和提交都需要删除权限，不能从关系修订资格推断。"""
    await require_graph_change(graph, "delete")
    return graph


@router.get("", operation_id="listStoryIdentities", summary="读取项目故事身份（最多 20 项，超出时请分页检索）",
            responses={409: {"description": "身份超过 20 项，请使用 searchStoryIdentities 分页检索"}})
async def list_identities(graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryList]:
    return success_response(await graph.identities(StoryQuery()))


@router.get("/{identity_id}", operation_id="getStoryIdentity", summary="读取身份设定与依据")
async def get_identity(identity_id: UUID, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryIdentity]:
    return success_response((await graph.identities(StoryQuery(identity_id=identity_id))).items[0])


@router.post("", operation_id="saveStoryIdentity", summary="提交独立项目设定")
async def save_identity(change: StoryWrite, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryIdentity]:
    await require_graph_change(graph, "update" if change.identity_id else "create")
    return success_response(await graph.submit(change))


@router.get("/decisions/{request_id}", operation_id="getStoryDecision", summary="回查创作者决定与原始回执")
async def get_decision(request_id: UUID, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryIdentity]:
    return success_response(await graph.decision(request_id))


@router.post("/search", operation_id="searchStoryIdentities", summary="批量检索项目故事身份候选")
async def search_identities(batch: StorySearchBatch, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[CandidateResults]:
    return success_response(await graph.search(batch))


@router.post("/merge/preview", operation_id="previewIdentityMerge", summary="核对合并双方与受影响的关系")
async def preview_merge(pair: MergePair, graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[MergePreview]:
    return success_response(await story_merge.preview(graph, pair))


@router.post("/merge", operation_id="commitIdentityMerge", summary="确认合并项目身份")
async def merge(change: MergeCommand, graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[MergeReceipt]:
    return success_response(await story_merge.commit(graph, change))


@router.post("/role-change/preview", operation_id="previewRoleChange", summary="核对故事角色及关联范围")
async def role_preview(plan: RolePlan, graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[RolePreview]:
    return success_response(await story_role_change.preview(graph, plan))


@router.post("/role-change", operation_id="commitRoleChange", summary="确认故事角色拆并或改派")
async def role_change(change: RoleCommand, graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[RoleReceipt]:
    return success_response(await story_role_change.commit(graph, change))


@router.post("/remove/preview", operation_id="previewIdentityRemoval", summary="核对身份移除影响")
async def removal_preview(target: RemovalTarget, graph: ProjectStoryGraph = Depends(removal_graph)) -> ApiResponse[RemovalPreview]:
    return success_response(await story_removal.preview(graph, target))


@router.post("/unlink", operation_id="unlinkIdentityChapters", summary="仅解除预览中的章节关联，保留项目身份")
async def unlink(change: RemovalCommand, graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[UndoEntry]:
    return success_response(await story_removal.unlink(graph, change))


@router.post("/remove", operation_id="commitIdentityRemoval", summary="移除无有效引用的项目身份")
async def remove(change: RemovalCommand, graph: ProjectStoryGraph = Depends(removal_graph)) -> ApiResponse[RemovalReceipt]:
    return success_response(await story_removal.commit(graph, change))
