"""Preview and commit an explicit batch of relation decisions."""
from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.v1.routes.studio.story_identities import project_graph, writable_graph
from app.schemas.common import ApiResponse, success_response
from app.schemas.studio.story_changes import StoryChangeReceipt, StoryCommit, StoryPreview, StoryProposal
from app.services.studio import story_changes, story_undo
from app.schemas.studio.story_undo import UndoCommand, UndoEntry, UndoPreview, UndoReceipt
from app.services.studio.story_identities import ProjectStoryGraph

router = APIRouter(prefix="/projects/{project_id}/story-changes")


@router.post("/preview", operation_id="previewStoryChanges", summary="核对关系修订与解除范围")
async def preview(change: StoryProposal, graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[StoryPreview]:
    return success_response(await story_changes.preview(graph, change))


@router.post("", operation_id="commitStoryChanges", summary="确认一批项目关系变更")
async def commit(change: StoryCommit, graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[StoryChangeReceipt]:
    return success_response(await story_changes.commit(graph, change))


@router.get("/undo", operation_id="listStoryUndo", summary="读取项目最近 30 次可撤销操作")
async def history(graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[list[UndoEntry]]:
    return success_response(await story_undo.history(graph))


@router.get("/undo/{change_id}", operation_id="previewStoryUndo", summary="核对原值与后续修改")
async def undo_preview(change_id: UUID, graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[UndoPreview]:
    return success_response(await story_undo.preview(graph, change_id))


@router.post("/undo", operation_id="commitStoryUndo", summary="确认撤销选中的决定")
async def undo(change: UndoCommand, graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[UndoReceipt]:
    return success_response(await story_undo.commit(graph, change))
