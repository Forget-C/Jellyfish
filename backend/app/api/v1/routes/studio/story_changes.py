"""Preview and commit an explicit batch of relation decisions."""
from fastapi import APIRouter, Depends

from app.api.v1.routes.studio.story_identities import project_graph
from app.schemas.common import ApiResponse, success_response
from app.schemas.studio.story_changes import StoryChangeReceipt, StoryCommit, StoryPreview, StoryProposal
from app.services.studio import story_changes
from app.services.studio.story_identities import ProjectStoryGraph

router = APIRouter(prefix="/projects/{project_id}/story-changes")


@router.post("/preview", operation_id="previewStoryChanges", summary="核对关系修订与解除范围")
async def preview(change: StoryProposal, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryPreview]:
    return success_response(await story_changes.preview(graph, change))


@router.post("", operation_id="commitStoryChanges", summary="确认一批项目关系变更")
async def commit(change: StoryCommit, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryChangeReceipt]:
    return success_response(await story_changes.commit(graph, change))
