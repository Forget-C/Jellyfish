"""Project identity splits under the existing studio scope."""
from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.v1.routes.studio.story_identities import project_graph, writable_graph
from app.schemas.common import ApiResponse, success_response
from app.schemas.studio.story_splits import SplitTarget, SplitCommand, SplitPreview, SplitReceipt
from app.services.studio import story_splits
from app.services.studio.story_identities import ProjectStoryGraph

router = APIRouter(prefix="/projects/{project_id}/story-splits")


@router.post("/preview", operation_id="previewStorySplit", summary="按出处核对身份拆分范围")
async def preview(change: SplitTarget, graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[SplitPreview]:
    return success_response(await story_splits.preview(graph, change))


@router.post("", operation_id="commitStorySplit", summary="确认身份拆分")
async def commit(change: SplitCommand, graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[SplitReceipt]:
    return success_response(await story_splits.commit(graph, change))


@router.get("/{identity_id}", operation_id="storySplitHistory", summary="查阅身份拆分与待核对归属")
async def history(identity_id: UUID, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[list[SplitReceipt]]:
    return success_response(await story_splits.history(graph, identity_id))
