"""Direct relations within a studio project."""
from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.v1.routes.studio.story_identities import project_graph, require_graph_change
from app.schemas.common import ApiResponse, success_response
from app.schemas.studio.common_neighbors import CommonNeighbors, NeighborQuery
from app.schemas.studio.relation_paths import PathQuery, StoryPaths
from app.schemas.studio.story_relations import DirectQuery, DirectRelations, RelationWrite, StoryRelation
from app.services.studio.story_identities import ProjectStoryGraph
from app.services.studio.relation_query import direct, RelationAccess

router = APIRouter(prefix="/projects/{project_id}/story-relations")


@router.get("/{identity}", operation_id="directStoryRelations", summary="从身份查阅正式关系")
async def direct_relations(identity: UUID, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[DirectRelations]:
    return success_response(await graph.relations(identity))


@router.post("", operation_id="saveStoryRelation", summary="提交项目关系设定")
async def save_relation(change: RelationWrite, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryRelation]:
    await require_graph_change(graph, "update" if change.relation_id else "create")
    result = await graph.save_relation(change)
    # 同义关系在项目锁内才会识别为追加出处。提交前还须核实对原关系的修改资格。
    if result.evidence_start is not None:
        await require_graph_change(graph, "update")
    return success_response(result)


@router.post("/query", operation_id="queryStoryRelations", summary="筛选一跳正式关系")
async def query_relations(query: DirectQuery, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[DirectRelations]:
    return success_response(await graph.query_relations(query))


@router.post("/paused", operation_id="pausedStoryRelations", summary="仅供核对的暂停关系")
async def paused(query: DirectQuery, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[DirectRelations]:
    return success_response(await direct(graph.db, graph.project_id, query, graph.current_receipts(),
                                         RelationAccess(), paused=True))


@router.post("/paths", operation_id="findStoryPaths", summary="查阅限定跳数内的最短关系路径")
async def paths(query: PathQuery, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryPaths]:
    return success_response(await graph.paths(query))


@router.post("/common", operation_id="findCommonNeighbors", summary="查阅共同联系和共同有效时期")
async def common(query: NeighborQuery, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[CommonNeighbors]:
    return success_response(await graph.common_neighbors(query))
