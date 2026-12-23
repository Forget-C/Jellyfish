"""Direct relations within a studio project."""
from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.v1.routes.studio.story_identities import project_graph
from app.schemas.common import ApiResponse, success_response
from app.schemas.studio.story_relations import DirectQuery, DirectRelations, RelationWrite, StoryRelation
from app.services.studio.story_identities import ProjectStoryGraph

router = APIRouter(prefix="/projects/{project_id}/story-relations")


@router.get("/{identity}", operation_id="directStoryRelations", summary="从身份查阅正式关系")
async def direct_relations(identity: UUID, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[DirectRelations]:
    return success_response(await graph.relations(identity))


@router.post("", operation_id="saveStoryRelation", summary="提交项目关系设定")
async def save_relation(change: RelationWrite, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryRelation]:
    return success_response(await graph.save_relation(change))


@router.post("/query", operation_id="queryStoryRelations", summary="筛选一跳正式关系")
async def query_relations(query: DirectQuery, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[DirectRelations]:
    return success_response(await graph.query_relations(query))
