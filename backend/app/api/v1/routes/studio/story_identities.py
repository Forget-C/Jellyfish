"""Explicit story identities under the studio project's existing access scope."""
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.dependencies import get_db
from app.schemas.common import ApiResponse, success_response
from app.schemas.studio.story_identities import StoryIdentity, StoryList, StoryQuery, StoryWrite
from app.schemas.studio.story_search import StorySearchBatch, CandidateResults
from app.services.studio.story_identities import ProjectStoryGraph

router = APIRouter(prefix="/projects/{project_id}/story-identities")


def project_graph(project_id: str, db: AsyncSession = Depends(get_db, scope="function")) -> ProjectStoryGraph:
    """Bind every operation to the project in the route."""
    return ProjectStoryGraph(db, project_id)


@router.get("", operation_id="listStoryIdentities", summary="读取项目故事身份")
async def list_identities(graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryList]:
    return success_response(await graph.identities(StoryQuery()))


@router.get("/{identity_id}", operation_id="getStoryIdentity", summary="读取身份设定与依据")
async def get_identity(identity_id: UUID, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryIdentity]:
    return success_response((await graph.identities(StoryQuery(identity_id=identity_id))).items[0])


@router.post("", operation_id="saveStoryIdentity", summary="提交独立项目设定")
async def save_identity(change: StoryWrite, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryIdentity]:
    return success_response(await graph.submit(change))


@router.get("/decisions/{request_id}", operation_id="getStoryDecision", summary="回查创作者决定与原始回执")
async def get_decision(request_id: UUID, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[StoryIdentity]:
    return success_response(await graph.decision(request_id))


@router.post("/search", operation_id="searchStoryIdentities", summary="批量检索项目故事身份候选")
async def search_identities(batch: StorySearchBatch, graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[CandidateResults]:
    return success_response(await graph.search(batch))
