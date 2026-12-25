"""Read project facts and the original decisions behind them."""
from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.v1.routes.studio.story_identities import project_graph, writable_graph
from app.schemas.studio.story_queue import StoryConcern
from app.services.studio.story_queue import queue
from app.schemas.common import ApiResponse, success_response
from app.schemas.studio.story_evidence import EvidenceReport, EvidenceWrite, Subject, ReviewWrite, ReviewReceipt, SourceReceipt, SourceWrite
from app.services.chapters.story_citations import with_citations
from app.services.studio.story_evidence import attach, report, review_fact, change_source
from app.services.studio.story_identities import ProjectStoryGraph

router = APIRouter(prefix="/projects/{project_id}/story-evidence")


@router.get("/{kind}/{subject_id}", operation_id="storyEvidence", summary="按事实查证创作者决定")
async def read_evidence(kind: Subject, subject_id: UUID,
                        graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[EvidenceReport]:
    return success_response(await with_citations(graph.db, await report(graph, kind, subject_id)))


@router.post("/{kind}/{subject_id}", operation_id="addStoryEvidence", summary="为单项事实补充一组依据")
async def add_evidence(kind: Subject, subject_id: UUID, change: EvidenceWrite,
                       graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[EvidenceWrite]:
    return success_response(await attach(graph, kind, subject_id, change))


@router.post("/{kind}/{subject_id}/review", operation_id="reviewStoryFact", summary="核对反证与人工决定")
async def review(kind: Subject, subject_id: UUID, change: ReviewWrite,
                 graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[ReviewReceipt]:
    return success_response(await review_fact(graph, kind, subject_id, change))


@router.post("/{kind}/{subject_id}/source", operation_id="changeStorySource", summary="撤回或恢复单项事实的出处")
async def source(kind: Subject, subject_id: UUID, change: SourceWrite,
                 graph: ProjectStoryGraph = Depends(writable_graph)) -> ApiResponse[SourceReceipt]:
    return success_response(await change_source(graph, kind, subject_id, change))


@router.get("/queue", operation_id="storyReviewQueue", summary="查阅项目待核对事项")
async def read_queue(graph: ProjectStoryGraph = Depends(project_graph)) -> ApiResponse[list[StoryConcern]]:
    return success_response(await queue(graph))
