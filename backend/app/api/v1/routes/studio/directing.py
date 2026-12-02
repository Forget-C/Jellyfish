"""场次工作区 API；业务校验由领域服务负责，事务必须在响应发送前提交。"""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.directing.workspace import (
    AIRequest, ChapterOverview, ChapterSequences, DivisionTaskRequest, SequenceCreate, SequenceRead, SequenceUpdate, TaskAccepted,
)
from app.core.contracts.directing.division import DivisionDraft, DivisionPreview, DivisionSave, DivisionSaved
from app.services.directing.division import DivisionService
from app.services.directing.shooting_preparation import ShootingPreparationService
from app.core.contracts.directing.shooting_preparation import ShootingExplanationSave, ShootingExplanationRead, ShootingCheckRequest, ShootingCheckRead
from app.core.contracts.directing.workbench_management import ChapterWorkbenchManagement
from app.services.directing.workbench_management import WorkbenchManagementService
from app.core.contracts.directing.scene_canvas import SceneCanvasCreate, SceneCanvasesRead
from app.schemas.generation_canvas import CanvasRead
from app.core.contracts.directing.scene_storyboard import (StoryboardApplication, StoryboardBasis, StoryboardCheckRequest, StoryboardDiff,
    StoryboardProductionRequest, StoryboardReextractRequest, StoryboardRequest, StoryboardRestore, StoryboardRetry, StoryboardRetryBasis,
    StoryboardTaskRead, StoryboardTaskSummary)
from app.services.generation_canvas.edits import scene_storyboard_edits
from app.services.generation_canvas.generation_inputs import storyboard_generation_inputs
from app.services.generation_canvas.lifecycle import scene_canvas_lifecycle
from app.services.generation_canvas.runs import storyboard_runs
from app.core.contracts.directing.scene_objects import (
    ObjectExtractionRequest, SceneObjectCandidateApplication, SceneObjectCandidateReceipt, SceneObjectCandidateReview,
    SceneObjectChoice, SceneObjectsRead, SceneObjectTaskRead,
)
from app.services.directing.scene_objects import SceneObjectService
from app.core.contracts.directing.division_history import DivisionAnalysisDetail, DivisionHistoryPage, DivisionVersionDetail
from app.services.directing.division_history import DivisionHistoryService
from app.dependencies import get_db
from app.schemas.common import ApiResponse, created_response, success_response
from app.schemas.task import TaskCreatedRead
from app.services.directing.production import ProductionService
from app.services.directing.store import RevisionConflict

router = APIRouter(prefix="/projects/{project_id}/directing", tags=["studio/directing"])


async def _call(awaitable):
    """统一翻译领域错误；不把具体业务规则放到路由。"""
    try:
        return await awaitable
    except RevisionConflict as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.get("/chapters/{chapter_id}", response_model=ApiResponse[ChapterSequences], operation_id="directing_chapter")
async def chapter(project_id: str, chapter_id: str, db: AsyncSession = Depends(get_db, scope="function")):
    """返回章节原文和有序场次。"""
    return success_response(await _call(ProductionService(db, project_id).list_sequences(chapter_id)))


@router.get("/chapters/{chapter_id}/shooting-checks", response_model=ApiResponse[ShootingCheckRead | None],
            operation_id="directing_shooting_check_latest")
async def shooting_check_latest(project_id: str, chapter_id: str, source_version: str = Query(min_length=1, max_length=64),
                                 db: AsyncSession = Depends(get_db, scope="function")):
    """按原文版本读取最近一次整章检查。"""
    return success_response(await _call(ShootingPreparationService(db, project_id).latest_check(chapter_id, source_version)))


@router.post("/chapters/{chapter_id}/shooting-checks", response_model=ApiResponse[ShootingCheckRead],
             operation_id="directing_shooting_check_submit")
async def shooting_check_submit(project_id: str, chapter_id: str, body: ShootingCheckRequest,
                                 db: AsyncSession = Depends(get_db, scope="function")):
    """检查整章原文及其拍摄解释。"""
    return success_response(await _call(ShootingPreparationService(db, project_id).submit_check(chapter_id, body)))


@router.post("/chapters/{chapter_id}/shooting-checks/tasks", status_code=201,
             response_model=ApiResponse[TaskCreatedRead], operation_id="directing_create_shooting_check_task")
async def create_shooting_check_task(project_id: str, chapter_id: str, body: ShootingCheckRequest,
                                     db: AsyncSession = Depends(get_db, scope="function")):
    """创建整章拍摄检查任务，通过同一个任务 ID 读取报告。"""
    return created_response(await _call(ShootingPreparationService(db, project_id).submit_check_task(chapter_id, body)))


@router.get("/chapters/{chapter_id}/shooting-checks/{task_id}", response_model=ApiResponse[ShootingCheckRead],
            operation_id="directing_shooting_check_read")
async def shooting_check_read(project_id: str, chapter_id: str, task_id: str,
                               db: AsyncSession = Depends(get_db, scope="function")):
    """读取当前或历史检查的原始结果。"""
    return success_response(await _call(ShootingPreparationService(db, project_id).read_check(chapter_id, task_id)))


@router.get("/chapters/{chapter_id}/shooting-explanations",
            response_model=ApiResponse[ShootingExplanationRead], operation_id="directing_shooting_explanations")
async def shooting_explanations(project_id: str, chapter_id: str, source_version: str = Query(min_length=1, max_length=64),
                                db: AsyncSession = Depends(get_db, scope="function")):
    """读取当前选择的原文版本的拍摄解释。"""
    return success_response(await _call(ShootingPreparationService(db, project_id).read_preparation(chapter_id, source_version)))


@router.put("/chapters/{chapter_id}/shooting-explanations",
            response_model=ApiResponse[ShootingExplanationRead], operation_id="directing_shooting_explanations_save")
async def save_shooting_explanations(project_id: str, chapter_id: str,
                                     body: ShootingExplanationSave, db: AsyncSession = Depends(get_db, scope="function")):
    """独立保存拍摄解释。"""
    return success_response(await _call(ShootingPreparationService(db, project_id).save_preparation(chapter_id, body)))


@router.get("/chapters/{chapter_id}/sequences/{sequence_id}/canvases",
            response_model=ApiResponse[SceneCanvasesRead], operation_id="directing_scene_canvases")
async def scene_canvases(project_id: str, chapter_id: str, sequence_id: str,
                         db: AsyncSession = Depends(get_db, scope="function")):
    """读取场次准备页的原文摘要与独立画布。"""
    return success_response(await scene_canvas_lifecycle(db, project_id).read_canvases(chapter_id, sequence_id))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/canvases",
             response_model=ApiResponse[CanvasRead], operation_id="directing_scene_canvas_create")
async def create_scene_canvas(project_id: str, chapter_id: str, sequence_id: str, body: SceneCanvasCreate,
                              db: AsyncSession = Depends(get_db, scope="function")):
    """建立本场空白画布及固定原文依据。"""
    return created_response(await _call(scene_canvas_lifecycle(db, project_id).create_canvas(chapter_id, sequence_id, body)))


@router.get("/chapters/{chapter_id}/sequences/{sequence_id}/objects",
            response_model=ApiResponse[SceneObjectsRead], operation_id="directing_scene_objects")
async def scene_objects(project_id: str, chapter_id: str, sequence_id: str,
                        db: AsyncSession = Depends(get_db, scope="function")):
    """读取当前对象候选、准备图片及最近的提取任务。"""
    return success_response(await SceneObjectService(db, project_id).read_objects(chapter_id, sequence_id))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/objects/extractions",
             response_model=ApiResponse[SceneObjectTaskRead], operation_id="directing_scene_object_extract")
async def extract_scene_objects(project_id: str, chapter_id: str, sequence_id: str, body: ObjectExtractionRequest,
                                db: AsyncSession = Depends(get_db, scope="function")):
    """明确启动场次对象提取，不提交媒体或分镜。"""
    return success_response(await _call(SceneObjectService(db, project_id).submit_extraction(chapter_id, sequence_id, body)))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/objects/extractions/tasks", status_code=201,
             response_model=ApiResponse[TaskCreatedRead], operation_id="directing_create_scene_object_extraction_task")
async def create_scene_object_extraction_task(project_id: str, chapter_id: str, sequence_id: str,
                                              body: ObjectExtractionRequest, db: AsyncSession = Depends(get_db, scope="function")):
    """提交场次对象提取并返回通用任务回执。"""
    return created_response(await _call(SceneObjectService(db, project_id).submit_extraction_task(chapter_id, sequence_id, body)))


@router.get("/chapters/{chapter_id}/sequences/{sequence_id}/objects/extractions/{task_id}/candidate",
            response_model=ApiResponse[SceneObjectCandidateReview], operation_id="directing_scene_object_candidate")
async def read_scene_object_candidate(project_id: str, chapter_id: str, sequence_id: str, task_id: str,
                                      db: AsyncSession = Depends(get_db, scope="function")):
    """读取指定对象提取任务，可用时返回冻结对象和当前准备的整批差异。"""
    return success_response(await SceneObjectService(db, project_id).read_candidate(chapter_id, sequence_id, task_id))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/objects/extractions/{task_id}/discard",
             response_model=ApiResponse[SceneObjectTaskRead], operation_id="directing_scene_object_candidate_discard")
async def discard_scene_object_candidate(project_id: str, chapter_id: str, sequence_id: str, task_id: str,
                                         db: AsyncSession = Depends(get_db, scope="function")):
    """忽略本次未应用候选，保留已保存的对象与资源引用。"""
    return success_response(await _call(SceneObjectService(db, project_id).discard_candidate(chapter_id, sequence_id, task_id)))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/objects/extractions/{task_id}/apply",
             response_model=ApiResponse[SceneObjectCandidateReceipt], operation_id="directing_scene_object_candidate_apply")
async def apply_scene_object_candidate(project_id: str, chapter_id: str, sequence_id: str, task_id: str,
                                       body: SceneObjectCandidateApplication, db: AsyncSession = Depends(get_db, scope="function")):
    """确认应用已核对的整批对象，响应未知可用相同命令核实。"""
    return success_response(await _call(SceneObjectService(db, project_id).apply_candidate(chapter_id, sequence_id, task_id, body)))


@router.put("/chapters/{chapter_id}/sequences/{sequence_id}/objects/{object_id}",
            response_model=ApiResponse[SceneObjectsRead], operation_id="directing_scene_object_choose")
async def choose_scene_object_reference(project_id: str, chapter_id: str, sequence_id: str, object_id: str,
                                        body: SceneObjectChoice, db: AsyncSession = Depends(get_db, scope="function")):
    """只保存本场对象候选的资产和参考图片选择。"""
    return success_response(await _call(SceneObjectService(db, project_id).save_choice(chapter_id, sequence_id, object_id, body)))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/storyboards",
             response_model=ApiResponse[StoryboardTaskRead], operation_id="directing_storyboard_submit")
async def submit_storyboard(project_id: str, chapter_id: str, sequence_id: str, body: StoryboardRequest,
                            db: AsyncSession = Depends(get_db, scope="function")):
    """显式建立目标画布并提交文本分镜任务。"""
    return created_response(await _call(storyboard_runs(db, project_id).submit_storyboard(chapter_id, sequence_id, body)))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}/production",
             response_model=ApiResponse[StoryboardTaskRead], operation_id="directing_storyboard_production")
async def submit_storyboard_production(project_id: str, chapter_id: str, sequence_id: str, task_id: str,
                                       body: StoryboardProductionRequest, db: AsyncSession = Depends(get_db, scope="function")):
    """Select a model for the retained design and submit planning on the same canvas."""
    return created_response(await _call(storyboard_runs(db, project_id).submit_storyboard_production(
        chapter_id, sequence_id, task_id, body)))


@router.get("/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/basis",
            response_model=ApiResponse[StoryboardBasis], operation_id="directing_storyboard_basis")
async def storyboard_basis(project_id: str, chapter_id: str, sequence_id: str,
                           db: AsyncSession = Depends(get_db, scope="function")):
    """读取创建分镜画布前用户可核对的实际依据。"""
    return success_response(await _call(storyboard_generation_inputs(db, project_id).read_storyboard_basis(chapter_id, sequence_id)))


@router.get("/chapters/{chapter_id}/sequences/{sequence_id}/canvases/{canvas_id}/storyboards/candidate",
            response_model=ApiResponse[StoryboardTaskRead], operation_id="directing_storyboard_candidate")
async def read_canvas_candidate(project_id: str, chapter_id: str, sequence_id: str, canvas_id: str,
                                task_id: str | None = None, db: AsyncSession = Depends(get_db, scope="function")):
    """为共同工作区读取同一目标画布的待应用候选。"""
    return success_response(await storyboard_runs(db, project_id).read_canvas_candidate(
        chapter_id, sequence_id, canvas_id, task_id))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/canvases/{canvas_id}/storyboards",
             response_model=ApiResponse[StoryboardTaskRead], operation_id="directing_storyboard_reextract")
async def reextract_storyboard(project_id: str, chapter_id: str, sequence_id: str, canvas_id: str,
                               body: StoryboardReextractRequest, db: AsyncSession = Depends(get_db, scope="function")):
    """针对既有场次画布创建可核对的重新提取任务。"""
    return created_response(await _call(storyboard_runs(db, project_id).reextract_storyboard(
        chapter_id, sequence_id, canvas_id, body)))


@router.get("/chapters/{chapter_id}/sequences/{sequence_id}/storyboards",
            response_model=ApiResponse[list[StoryboardTaskSummary]], operation_id="directing_storyboard_list")
async def list_storyboards(project_id: str, chapter_id: str, sequence_id: str, canvas_id: str | None = None,
                           db: AsyncSession = Depends(get_db, scope="function")):
    """读取本场或本画布近期任务的真实状态。"""
    return success_response(await _call(storyboard_runs(db, project_id).list_storyboards(chapter_id, sequence_id, canvas_id)))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}/retry",
             response_model=ApiResponse[StoryboardTaskRead], operation_id="directing_storyboard_retry")
async def retry_storyboard(project_id: str, chapter_id: str, sequence_id: str, task_id: str, body: StoryboardRetry,
                           db: AsyncSession = Depends(get_db, scope="function")):
    """在同一画布恢复失败任务，原任务及已保存内容保持可查。"""
    return created_response(await _call(storyboard_runs(db, project_id).retry_storyboard(chapter_id, sequence_id, task_id, body)))


@router.get("/chapters/{chapter_id}/sequences/{sequence_id}/canvases/{canvas_id}/continuity-check",
            response_model=ApiResponse[StoryboardTaskRead], operation_id="directing_saved_storyboard_check_get")
async def read_saved_storyboard_check(project_id: str, chapter_id: str, sequence_id: str, canvas_id: str,
                                      db: AsyncSession = Depends(get_db, scope="function")):
    """Read the latest explicit check without starting work."""
    return success_response(await _call(storyboard_runs(db, project_id).saved_check(chapter_id, sequence_id, canvas_id)))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/canvases/{canvas_id}/continuity-check",
             response_model=ApiResponse[StoryboardTaskRead], operation_id="directing_saved_storyboard_check_submit")
async def submit_saved_storyboard_check(project_id: str, chapter_id: str, sequence_id: str, canvas_id: str, body: StoryboardCheckRequest,
                                        db: AsyncSession = Depends(get_db, scope="function")):
    """Review the saved design only after explicit admission."""
    return created_response(await _call(storyboard_runs(db, project_id).saved_check(chapter_id, sequence_id, canvas_id, body)))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/canvases/{canvas_id}/continuity-check/tasks", status_code=201,
             response_model=ApiResponse[TaskCreatedRead], operation_id="directing_create_saved_storyboard_check_task")
async def create_saved_storyboard_check_task(project_id: str, chapter_id: str, sequence_id: str, canvas_id: str,
                                             body: StoryboardCheckRequest, db: AsyncSession = Depends(get_db, scope="function")):
    """冻结当前已保存画布并返回通用任务回执。"""
    return created_response(await _call(storyboard_runs(db, project_id).submit_saved_check_task(chapter_id, sequence_id, canvas_id, body)))


@router.get("/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}/retry/basis",
            response_model=ApiResponse[StoryboardRetryBasis], operation_id="directing_storyboard_retry_basis")
async def storyboard_retry_basis(project_id: str, chapter_id: str, sequence_id: str, task_id: str,
                                 db: AsyncSession = Depends(get_db, scope="function")):
    """读取重试原画布时实际采用的原文、对象参考和模型。"""
    return success_response(await _call(storyboard_generation_inputs(db, project_id).read_storyboard_retry_basis(
        chapter_id, sequence_id, task_id)))


@router.get("/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}",
            response_model=ApiResponse[StoryboardTaskRead], operation_id="directing_storyboard_get")
async def read_storyboard(project_id: str, chapter_id: str, sequence_id: str, task_id: str,
                          db: AsyncSession = Depends(get_db, scope="function")):
    """读取当前任务状态、候选和应用基线。"""
    return success_response(await _call(storyboard_runs(db, project_id).read_storyboard(chapter_id, sequence_id, task_id)))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}/diff",
             response_model=ApiResponse[StoryboardDiff], operation_id="directing_storyboard_diff")
async def preview_storyboard_application(project_id: str, chapter_id: str, sequence_id: str, task_id: str,
                                         body: StoryboardApplication, db: AsyncSession = Depends(get_db, scope="function")):
    """核对当前修订的卡片差异及保留影响。"""
    return success_response(await _call(scene_storyboard_edits(db, project_id).apply_storyboard(
        chapter_id, sequence_id, task_id, body, preview=True)))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}/apply",
             response_model=ApiResponse[CanvasRead], operation_id="directing_storyboard_apply")
async def apply_storyboard(project_id: str, chapter_id: str, sequence_id: str, task_id: str,
                           body: StoryboardApplication, db: AsyncSession = Depends(get_db, scope="function")):
    """明确应用本场候选，原子保存已核对的共同文档。"""
    return success_response(await _call(scene_storyboard_edits(db, project_id).apply_storyboard(
        chapter_id, sequence_id, task_id, body)))


@router.post("/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}/restore",
             response_model=ApiResponse[CanvasRead], operation_id="directing_storyboard_restore")
async def restore_storyboard(project_id: str, chapter_id: str, sequence_id: str, task_id: str,
                              body: StoryboardRestore, db: AsyncSession = Depends(get_db, scope="function")):
    """在真实应用回执约束下撤销或重做同一批次。"""
    return success_response(await _call(scene_storyboard_edits(db, project_id).restore_storyboard(
        chapter_id, sequence_id, task_id, body)))


@router.get("/chapters/{chapter_id}/workbench-management", response_model=ApiResponse[ChapterWorkbenchManagement],
            operation_id="directing_chapter_workbench_management")
async def chapter_workbench_management(project_id: str, chapter_id: str,
                                       db: AsyncSession = Depends(get_db, scope="function")):
    """读取章节工作台管理的轻量摘要。"""
    return success_response(await _call(WorkbenchManagementService(db, project_id).chapter_management(chapter_id)))


@router.get("/chapters/{chapter_id}/overview", response_model=ApiResponse[ChapterOverview], operation_id="directing_chapter_overview")
async def chapter_overview(project_id: str, chapter_id: str, db: AsyncSession = Depends(get_db, scope="function")):
    """返回有序场次的整场计数与已确认采用身份。"""
    return success_response(await _call(ProductionService(db, project_id).chapter_overview(chapter_id)))


@router.get("/chapters/{chapter_id}/history", response_model=ApiResponse[list[SequenceRead]], operation_id="directing_chapter_history")
async def chapter_history(project_id: str, chapter_id: str, db: AsyncSession = Depends(get_db, scope="function")):
    """按需列出历史场次，不参与当前数量与章节组合。"""
    return success_response(await _call(DivisionService(db, project_id).historical_sequences(chapter_id)))


@router.get("/chapters/{chapter_id}/division/history", response_model=ApiResponse[DivisionHistoryPage], operation_id="directing_division_history")
async def division_history(project_id: str, chapter_id: str, page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100), db: AsyncSession = Depends(get_db, scope="function")):
    """分页列出保存版本及未关联的分析记录，不加载所有历史正文。"""
    return success_response(await _call(DivisionHistoryService(db, project_id).history(chapter_id, page=page, page_size=page_size)))


@router.get("/chapters/{chapter_id}/division/versions/{version_id}", response_model=ApiResponse[DivisionVersionDetail], operation_id="directing_division_version")
async def division_version(project_id: str, chapter_id: str, version_id: str, db: AsyncSession = Depends(get_db, scope="function")):
    """按需读取保存时的完整快照；查看不切换当前版本。"""
    return success_response(await _call(DivisionHistoryService(db, project_id).version_detail(chapter_id, version_id)))


@router.get("/chapters/{chapter_id}/division/analyses/{task_id}", response_model=ApiResponse[DivisionAnalysisDetail], operation_id="directing_division_analysis")
async def division_analysis(project_id: str, chapter_id: str, task_id: str, db: AsyncSession = Depends(get_db, scope="function")):
    """展开分析时按需读取业务快照与资料缺失说明。"""
    return success_response(await _call(DivisionHistoryService(db, project_id).analysis_detail(chapter_id, task_id)))


@router.post("/chapters/{chapter_id}/division/preview", response_model=ApiResponse[DivisionPreview], operation_id="directing_preview_division")
async def preview_division(project_id: str, chapter_id: str, body: DivisionDraft, db: AsyncSession = Depends(get_db, scope="function")):
    """校验最终范围和完整集合，返回实际影响及阻塞；不写正式场次。"""
    return success_response(await _call(DivisionService(db, project_id).preview_division(chapter_id, body)))


@router.put("/chapters/{chapter_id}/division", response_model=ApiResponse[DivisionSaved], operation_id="directing_save_division")
async def save_division(project_id: str, chapter_id: str, body: DivisionSave, db: AsyncSession = Depends(get_db, scope="function")):
    """确认预览后原子保存；同请求同内容重试返回回执，不重复创建。"""
    return success_response(await _call(DivisionService(db, project_id).save_division(chapter_id, body)))


@router.get("/chapters/{chapter_id}/division/receipts/{request_id}", response_model=ApiResponse[DivisionSaved | None], operation_id="directing_division_receipt")
async def division_receipt(project_id: str, chapter_id: str, request_id: str, db: AsyncSession = Depends(get_db, scope="function")):
    """响应丢失后核对回执；不存在返回 null，不能据此更换请求身份盲目重放。"""
    return success_response(await _call(DivisionService(db, project_id).division_receipt(chapter_id, request_id)))


@router.post("/chapters/{chapter_id}/sequences", response_model=ApiResponse[SequenceRead], operation_id="directing_create_sequence")
async def create_sequence(project_id: str, chapter_id: str, body: SequenceCreate, db: AsyncSession = Depends(get_db, scope="function")):
    """确认非空连续原文为正式场次；与同版本已有场次重叠时返回冲突。"""
    return success_response(await _call(ProductionService(db, project_id).write_sequence(chapter_id, body)))


@router.put("/chapters/{chapter_id}/sequences/{sequence_id}", response_model=ApiResponse[SequenceRead], operation_id="directing_update_sequence")
async def update_sequence(project_id: str, chapter_id: str, sequence_id: str, body: SequenceUpdate, db: AsyncSession = Depends(get_db, scope="function")):
    """比较版本修改名称/顺序；仅显式提交 span 才核对来源，新范围不得重叠。"""
    return success_response(await _call(ProductionService(db, project_id).write_sequence(chapter_id, body, sequence_id)))


@router.post("/chapters/{chapter_id}/analyze", response_model=ApiResponse[TaskAccepted], operation_id="directing_analyze_chapter")
async def analyze(project_id: str, chapter_id: str, body: AIRequest, db: AsyncSession = Depends(get_db, scope="function")):
    """提交原文划场建议，结果通过通用任务查询。"""
    task = await _call(ProductionService(db, project_id).submit_ai(kind="directing_divide", body=body, chapter_id=chapter_id))
    return success_response(TaskAccepted(task_id=task.id))


@router.post("/chapters/{chapter_id}/division/tasks", status_code=201,
             response_model=ApiResponse[TaskCreatedRead], operation_id="directing_create_division_task")
async def create_division_task(project_id: str, chapter_id: str, body: DivisionTaskRequest,
                               db: AsyncSession = Depends(get_db, scope="function")):
    """按确认的原文版本创建划场建议任务。"""
    return created_response(await _call(DivisionService(db, project_id).submit_analysis(chapter_id, body)))
