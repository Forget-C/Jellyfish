"""独立生成画布 HTTP 适配，仅负责收参与响应。"""
from typing import Annotated
from urllib.parse import urlencode
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.tenant import get_tenant_db
from app.core.permissions import Action
from app.services.studio.project_access import require_project
from app.models.llm import ModelCategoryKey
from app.models.types import FileType
from app.schemas.canvas_files import CanvasFileExportReady, CanvasFileExportRequest, CanvasFilePage, CanvasFileSelection, CanvasFileUsageFilter
from app.schemas.canvas_assistant import CanvasAssistantApprovalSetting, CanvasAssistantModelSelection
from app.schemas.canvas_assistant_draft import CanvasDraftSave, CanvasDraftSaved
from app.schemas.common import PaginatedData, paginated_response, ApiResponse, created_response, empty_response, success_response
from app.schemas.generation_canvas import CanvasRename, CanvasSummary, CanvasCreate, CanvasRead, CanvasSave, CanvasSaved, CanvasError, CanvasModelCapability, CanvasCompiledInput
from app.schemas.interaction import ConversationGenerationHeader
from app.services.generation_canvas.lifecycle import canvas_lifecycle, free_canvas_lifecycle
from app.services.generation_canvas.edits import canvas_edits, free_canvas_edits
from app.services.generation_canvas.generation_inputs import canvas_generation_inputs
from app.services.generation_canvas.files import list_canvas_files, select_canvas_file_ids
from app.services.generation_canvas.file_export import claim_canvas_export, prepare_canvas_export, release_canvas_export
from app.schemas.generation_canvas import CanvasModelOptionDetail, CanvasModelOptionPage, CanvasModelPurpose
from app.services.generation_canvas.model_options import enable_subject_images, get_canvas_model_option, get_video_planning_option, list_canvas_model_options
from app.services.generation_canvas.assistant import CanvasAssistant

router = APIRouter()


def canvas_db(action: Action):
    """先核对实际画布与路由项目，再按入口用途验证权限。"""
    async def authorized(canvas_id: str, project_id: str = '',
                         db: AsyncSession = Depends(get_tenant_db, scope='function')):
        await canvas_lifecycle(db, project_id).ensure_access(canvas_id)
        if project_id:
            await require_project(db, project_id, action)
        return db

    return authorized


@router.get('', response_model=ApiResponse[PaginatedData[CanvasSummary]], operation_id='canvas_list')
async def list_canvases(q: str = '', page: int = Query(1, ge=1), page_size: int = Query(24, ge=1, le=100),
                        db: AsyncSession = Depends(get_tenant_db, scope='function')):
    """分页读取独立画布摘要。"""
    items, total = await free_canvas_lifecycle(db).summaries(q=q, page=page, page_size=page_size)
    return paginated_response(items, page=page, page_size=page_size, total=total)


@router.post('', response_model=ApiResponse[CanvasRead], operation_id='canvas_create')
async def create_canvas(body: CanvasCreate, db: AsyncSession = Depends(get_tenant_db, scope='function')):
    """创建不依赖项目的自由画布。"""
    return created_response(await free_canvas_lifecycle(db).create_free(body))


@router.get('/drafts/{canvas_id}', response_model=ApiResponse[CanvasRead], operation_id='canvas_draft_read')
async def read_free_draft(canvas_id: UUID, db: AsyncSession = Depends(get_tenant_db, scope='function')):
    """读取独立草稿，修订 -1 表示尚未创建。"""
    return success_response(await free_canvas_lifecycle(db).read_free_draft(str(canvas_id)))


@router.put('/drafts/{canvas_id}', response_model=ApiResponse[CanvasDraftSaved], operation_id='canvas_draft_save',
            responses={409: {'model': CanvasError}, 422: {'model': CanvasError}})
async def save_free_draft(canvas_id: UUID, body: CanvasDraftSave, db: AsyncSession = Depends(get_tenant_db, scope='function')):
    """原子创建并保存首份有效内容；未知结果可重放原请求。"""
    return success_response(await free_canvas_edits(db).save_free_draft(str(canvas_id), body))


@router.patch('/{canvas_id}/name', response_model=ApiResponse[CanvasRead], operation_id='canvas_rename')
async def rename_canvas(canvas_id: str, body: CanvasRename, db: AsyncSession = Depends(get_tenant_db, scope='function')):
    """按修订重命名独立画布，复用完整保存校验。"""
    return success_response(await free_canvas_lifecycle(db).rename(canvas_id, body.name, body.expected_revision))


@router.get('/model-options', response_model=ApiResponse[CanvasModelOptionPage], operation_id='canvas_model_options')
async def model_options(category: ModelCategoryKey, video_planning: bool = False,
                        purpose: CanvasModelPurpose | None = None, q: str = Query('', max_length=255),
                        cursor: str | None = Query(None, max_length=2048), page_size: int = Query(24, ge=1, le=100),
                        db: AsyncSession = Depends(get_tenant_db, scope='function')):
    """查询两种画布可用的选模摘要，显式用途仅在入口要求时传入。

    video_planning=true 时只查询可规划分镜片段的视频模型，须指定 category=video 且不能传 purpose。
    """
    return success_response(await list_canvas_model_options(
        db, category=category, purpose=purpose, q=q, cursor=cursor, page_size=page_size, video_planning=video_planning))


@router.get('/models/{model_id}/capability', response_model=ApiResponse[CanvasModelOptionDetail],
            operation_id='canvas_model_option')
async def model_option(model_id: str, video_planning: bool = False, db: AsyncSession = Depends(get_tenant_db, scope='function')):
    """读取选定模型的当前有效能力，支持尚未保存的自由画布草稿。

    video_planning=true 时读取视频模型的分镜规划能力，不保证可运行，生成视频时仍需核对启用状态和凭据。
    """
    if video_planning:
        return success_response(await get_video_planning_option(db, model_id))
    return success_response(await get_canvas_model_option(db, model_id))


@router.post('/models/{model_id}/subject-images', response_model=ApiResponse[CanvasModelOptionDetail],
             operation_id='canvas_enable_subject_images')
async def enable_model_subject_images(model_id: str, db: AsyncSession = Depends(get_tenant_db, scope='function')):
    """显式启用所选模型的主体图片类型，保留其他声明。"""
    return success_response(await enable_subject_images(db, model_id))


@router.get('/{canvas_id}', response_model=ApiResponse[CanvasRead], operation_id='canvas_get')
async def get_canvas(canvas_id: str, project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """读取当前文档。"""
    return success_response(await canvas_lifecycle(db, project_id).read(canvas_id))


@router.get('/{canvas_id}/files', response_model=ApiResponse[CanvasFilePage], operation_id='canvas_files')
async def get_canvas_files(canvas_id: str, project_id: str = '', media_type: FileType | None = None,
                           source_card_id: str | None = Query(None, max_length=64),
                           usage_status: CanvasFileUsageFilter | None = None,
                           page: int = Query(1, ge=1), page_size: int = Query(24, ge=1, le=100),
                           db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """分页读取本画布历次保存的媒体产物。"""
    return success_response(await list_canvas_files(db, project_id, canvas_id, media_type=media_type,
                                                    source_card_id=source_card_id, usage_status=usage_status,
                                                    page=page, page_size=page_size))


@router.get('/{canvas_id}/files/selection', response_model=ApiResponse[CanvasFileSelection],
            operation_id='canvas_files_select')
async def select_canvas_files(canvas_id: str, response: Response, project_id: str = '', media_type: FileType | None = None,
                              source_card_id: str | None = Query(None, max_length=64),
                              usage_status: CanvasFileUsageFilter | None = None,
                              db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """读取本次筛选命中的完整文件 ID 集合。"""
    file_ids = await select_canvas_file_ids(db, project_id, canvas_id, media_type=media_type,
                                            source_card_id=source_card_id, usage_status=usage_status)
    response.headers['Cache-Control'] = 'no-store'
    return success_response(CanvasFileSelection(file_ids=file_ids))


@router.post('/{canvas_id}/files/export', response_model=ApiResponse[CanvasFileExportReady],
             responses={404: {'model': CanvasError}, 409: {'model': CanvasError}}, operation_id='canvas_files_export')
async def export_canvas_files(canvas_id: str, body: CanvasFileExportRequest, request: Request, project_id: str = '',
                              db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """Prepare complete originals for browser-native download."""
    download_id = await prepare_canvas_export(db, project_id, canvas_id, body.file_ids)
    path = request.url_for('download_canvas_files', canvas_id=canvas_id, download_id=download_id).path
    if project_id:
        path += '?' + urlencode({'project_id': project_id})
    return success_response(CanvasFileExportReady(download_path=path))


@router.get('/{canvas_id}/files/export/{download_id}', response_class=FileResponse, operation_id='canvas_files_download',
            responses={200: {'content': {'application/octet-stream': {'schema': {'type': 'string', 'format': 'binary'}}}}})
async def download_canvas_files(request: Request, canvas_id: str, download_id: str, project_id: str = '',
                                db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """Download the completed export in the same canvas scope and release the artifact."""
    download = await claim_canvas_export(
        db, project_id, canvas_id, download_id, mcp_scope=getattr(request.app.state, 'mcp_export_scope', None),
    )
    return FileResponse(download.path, filename=download.name, media_type=download.media_type,
                        headers={'Cache-Control': 'no-store'},
                        background=BackgroundTask(release_canvas_export, download))


@router.patch('/{canvas_id}/assistant/model', response_model=ApiResponse[CanvasAssistantModelSelection],
              operation_id='canvas_assistant_set_model')
async def set_assistant_model(canvas_id: str, body: CanvasAssistantModelSelection, project_id: str = '',
                              db: AsyncSession = Depends(canvas_db('update'), scope='function'),
                              conversation_generation: ConversationGenerationHeader = 0):
    """Set the assistant model for this canvas independently of card generation."""
    return success_response(await CanvasAssistant(db, project_id).set_model(
        canvas_id, body, conversation_generation=conversation_generation))


@router.patch('/{canvas_id}/assistant/approval', response_model=ApiResponse[CanvasAssistantApprovalSetting],
              operation_id='canvas_assistant_set_approval')
async def set_assistant_approval(canvas_id: str, body: CanvasAssistantApprovalSetting, project_id: str = '',
                                 db: AsyncSession = Depends(canvas_db('update'), scope='function'),
                                 conversation_generation: ConversationGenerationHeader = 0):
    """Set the assistant approval mode for this canvas."""
    return success_response(await CanvasAssistant(db, project_id).set_approval(
        canvas_id, body, conversation_generation=conversation_generation))


@router.post('/{canvas_id}/save-receipt', response_model=ApiResponse[CanvasDraftSaved | None],
             operation_id='canvas_save_receipt', responses={409: {'model': CanvasError}})
async def canvas_save_receipt(canvas_id: str, body: CanvasDraftSave, project_id: str = '',
                              db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """只读核对本人原保存命令。空结果表示待核实，不能据此自动重发。"""
    return success_response(await canvas_lifecycle(db, project_id).lookup_save(canvas_id, body))


@router.put('/{canvas_id}', response_model=ApiResponse[CanvasSaved], operation_id='canvas_save',
            responses={409: {'model': CanvasError}, 422: {'model': CanvasError}})
async def save_canvas(canvas_id: str, body: CanvasSave, project_id: str = '', db: AsyncSession = Depends(canvas_db('update'), scope='function')):
    """CAS 保存完整文档并返回持久原回执。补齐同源兼容候选，新建来源须满足接收模型能力。"""
    return success_response(await canvas_edits(db, project_id).save(canvas_id, body))


@router.delete('/{canvas_id}', response_model=ApiResponse[None], operation_id='canvas_delete',
               responses={409: {'model': CanvasError}})
async def delete_canvas(canvas_id: str, expected_revision: Annotated[int, Query(ge=0)],
                        project_id: str = '', db: AsyncSession = Depends(canvas_db('delete'), scope='function')):
    """仅删除已核对修订且没有活动任务的画布。"""
    await canvas_lifecycle(db, project_id).delete(canvas_id, expected_revision=expected_revision)
    return empty_response()


@router.get('/{canvas_id}/models/{model_id}/capability', response_model=ApiResponse[CanvasModelCapability],
            operation_id='canvas_model_capability')
async def get_model_capability(canvas_id: str, model_id: str, project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """核实画布归属后返回所选模型的真实输入与参数能力。"""
    return success_response(await canvas_lifecycle(db, project_id).model_capability(canvas_id, model_id))


@router.get('/{canvas_id}/cards/{card_id}/compile', response_model=ApiResponse[CanvasCompiledInput],
            operation_id='canvas_compile')
async def compile_canvas_card(canvas_id: str, card_id: str, project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """读取已保存文档的单次编译预览，不提交执行也不虚构模型输出。"""
    return success_response(await canvas_generation_inputs(db, project_id).compile_input(canvas_id, card_id))


from app.schemas.generation_canvas import (CanvasPrecheckRequest, CanvasPrecheck, CanvasRunSubmit,
    CanvasRunAccepted, CanvasSnapshot, CanvasRuntimeEvent, CanvasStreamConnection)
from app.services.generation_canvas.runs import canvas_check_runs, canvas_runs


@router.post('/{canvas_id}/precheck', response_model=ApiResponse[CanvasPrecheck], operation_id='canvas_precheck')
async def precheck_canvas(canvas_id: str, body: CanvasPrecheckRequest, project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """核实已保存单卡的实际输入、模型及配置，返回短期预检凭据。"""
    return success_response(await canvas_generation_inputs(db, project_id).precheck(canvas_id, body))


@router.post('/{canvas_id}/run-receipt', response_model=ApiResponse[CanvasRunAccepted | None],
             operation_id='canvas_run_receipt', responses={409: {'model': CanvasError}})
async def canvas_run_receipt(canvas_id: str, body: CanvasRunSubmit, project_id: str = '',
                             db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """只读核对本人原运行命令，查无回执时不会受理或重新生成。"""
    return success_response(await canvas_runs(db, project_id).read_receipt(canvas_id, body.request_id, body))


@router.post('/{canvas_id}/runs', response_model=ApiResponse[CanvasRunAccepted], operation_id='canvas_run_submit',
             responses={409: {'model': CanvasError}})
async def submit_canvas_run(canvas_id: str, body: CanvasRunSubmit, project_id: str = '', db: AsyncSession = Depends(canvas_db('execute'), scope='function')):
    """原子受理并返回原或新运行；不在 HTTP 请求中调用供应商。"""
    return success_response(await canvas_runs(db, project_id).submit(canvas_id, body))


@router.get('/{canvas_id}/runtime', response_model=ApiResponse[CanvasSnapshot], operation_id='canvas_runtime')
async def get_canvas_runtime(canvas_id: str, project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """读取运行、累计正文和当前输出的一致切点。"""
    return success_response(await canvas_runs(db, project_id).snapshot(canvas_id))


@router.get('/{canvas_id}/events/connection', response_model=ApiResponse[CanvasStreamConnection], operation_id='canvas_stream_connection')
async def canvas_stream_connection(canvas_id: str, project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """提供 generated client 可获取的公共流连接地址。"""
    await canvas_lifecycle(db, project_id).ensure_access(canvas_id)
    return success_response(CanvasStreamConnection(url=f'/api/v1/studio/generation-canvases/{canvas_id}/events' + (f'?project_id={project_id}' if project_id else '')))


@router.get('/{canvas_id}/events', response_model=CanvasRuntimeEvent, operation_id='canvas_events')
async def canvas_events(canvas_id: str, cursor: int | None = None, project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """多运行 SSE；读取事务仅持续一次数据库追读，不随连接存活。"""
    from fastapi.responses import StreamingResponse
    from app.services.generation_canvas.stream import stream_events
    await canvas_lifecycle(db, project_id).ensure_access(canvas_id)
    from app.services.event_access import event_reader, guarded_events
    access = db.access
    await db.commit()
    events = stream_events(lambda: event_reader(access, project_id=project_id), project_id, canvas_id, cursor)
    return StreamingResponse(guarded_events(events), media_type='text/event-stream',
                             headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})


from app.schemas.generation_canvas import CanvasRunRead


@router.post('/{canvas_id}/runs/{run_id}/cancel', response_model=ApiResponse[CanvasRunRead], operation_id='canvas_cancel_run')
async def cancel_canvas_run(canvas_id: str, run_id: str, project_id: str = '', db: AsyncSession = Depends(canvas_db('cancel'), scope='function')):
    """取消明确的一轮运行，返回真实节点状态而非提前宣告终态。"""
    return success_response(await canvas_runs(db, project_id).cancel(canvas_id, run_id))


@router.post('/{canvas_id}/runs/{run_id}/nodes/{node_id}/cancel', response_model=ApiResponse[CanvasRunRead], operation_id='canvas_cancel_node')
async def cancel_canvas_node(canvas_id: str, run_id: str, node_id: str, project_id: str = '', db: AsyncSession = Depends(canvas_db('cancel'), scope='function')):
    """仅请求取消目标节点，终态由 TaskService 确认。"""
    return success_response(await canvas_runs(db, project_id).cancel(canvas_id, run_id, node_id))


from app.schemas.generation_canvas import TextContentCard, ImageContentCard, VideoContentCard, CanvasVideoFrameRequest


@router.get('/{canvas_id}/runs/{run_id}/nodes/{node_id}/outputs/{position}/content', response_model=ApiResponse[TextContentCard | ImageContentCard | VideoContentCard], operation_id='canvas_output_content')
async def canvas_output_content(canvas_id: str, run_id: str, node_id: str, position: int, project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """准备独立内容卡；调用方通过已有文档保存队列显式持久化。"""
    return success_response(await canvas_runs(db, project_id).prepare_output_content(canvas_id, run_id, node_id, position))


@router.post('/{canvas_id}/video-frames', response_model=ApiResponse[ImageContentCard], operation_id='canvas_prepare_video_frame')
async def prepare_video_frame(canvas_id: str, body: CanvasVideoFrameRequest,
                              project_id: str = '', db: AsyncSession = Depends(canvas_db('execute'), scope='function')):
    """准备视频选帧素材，调用方可和采用关系一起保存。"""
    return success_response(await canvas_generation_inputs(db, project_id).prepare_video_frame(canvas_id, body))


from app.schemas.generation_canvas import CanvasCardOutputs, CanvasFrameConfirm, CanvasProcessingRetry, CanvasResolvedOutput


@router.post('/{canvas_id}/cards/{card_id}/frames/confirm', response_model=ApiResponse[CanvasResolvedOutput],
             operation_id='canvas_confirm_frame')
async def confirm_canvas_frame(canvas_id: str, card_id: str, body: CanvasFrameConfirm,
                               project_id: str = '', db: AsyncSession = Depends(canvas_db('update'), scope='function')):
    """在手选帧卡固定画面，保留已受理下游使用的原图。"""
    return success_response(await canvas_generation_inputs(db, project_id).confirm_frame(canvas_id, card_id, body))


@router.post('/{canvas_id}/cards/{card_id}/processing/retry', response_model=ApiResponse[CanvasResolvedOutput],
             operation_id='canvas_retry_processing')
async def retry_canvas_processing(canvas_id: str, card_id: str, body: CanvasProcessingRetry,
                                  project_id: str = '', db: AsyncSession = Depends(canvas_db('execute'), scope='function')):
    """重新提交当前来源的失败尝试。"""
    return success_response(await canvas_runs(db, project_id).retry_processing(canvas_id, card_id, body.failed_task_id))


@router.get('/{canvas_id}/cards/{card_id}/outputs', response_model=ApiResponse[CanvasCardOutputs],
            operation_id='canvas_card_outputs')
async def get_card_outputs(canvas_id: str, card_id: str,
                           project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """展示已保存修订的明确出口及直接候选，不修改绑定。"""
    return success_response(await canvas_runs(db, project_id).card_outputs(canvas_id, card_id))


from app.core.contracts.canvas_catalog import CanvasCatalog
from app.services.generation_canvas.catalog import canvas_catalog


@router.get('/catalog/free', response_model=ApiResponse[CanvasCatalog], operation_id='free_canvas_catalog')
async def get_free_canvas_catalog():
    """新建独立画布使用与已有独立画布相同的卡片目录。"""
    return success_response(canvas_catalog(kind='free'))


@router.get('/{canvas_id}/catalog', response_model=ApiResponse[CanvasCatalog], operation_id='canvas_catalog')
async def get_canvas_catalog(canvas_id: str, project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """核实画布归属后提供卡片、兼容用途、采用策略及单值输入约束。"""
    return success_response(await canvas_lifecycle(db, project_id).catalog(canvas_id))


from app.schemas.canvas_checks import CanvasCheckPreview, CanvasCheckReportRead, CanvasCheckRequest


@router.get('/{canvas_id}/checks/{card_id}', response_model=ApiResponse[CanvasCheckPreview],
            operation_id='canvas_check_preview')
async def preview_canvas_check(canvas_id: str, card_id: str,
                               target_card_id: str | None = Query(None, min_length=1, max_length=64),
                               check_model_id: str | None = Query(None, min_length=1, max_length=64),
                               project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """按生成卡或验收卡入口查看已保存目标的实际输入与可用检查项。"""
    return success_response(await canvas_generation_inputs(db, project_id).preview_check(canvas_id, card_id, check_model_id, target_card_id))


@router.post('/{canvas_id}/checks/{card_id}/runs', response_model=ApiResponse[CanvasCheckReportRead],
             operation_id='canvas_check_run', responses={409: {'model': CanvasError}, 422: {'model': CanvasError}})
async def run_canvas_check(canvas_id: str, card_id: str, body: CanvasCheckRequest,
                           project_id: str = '', db: AsyncSession = Depends(canvas_db('execute'), scope='function')):
    """执行用户选择的检查范围，写入独立报告。"""
    return success_response(await canvas_check_runs(db, project_id).run_check(canvas_id, card_id, body))


from app.schemas.canvas_checks import CanvasBatchEntry, CanvasBatchRun, CanvasQualityCategory


@router.get('/{canvas_id}/checks/{card_id}/batch', response_model=ApiResponse[list[CanvasBatchEntry]],
            operation_id='canvas_check_batch_preview')
async def preview_check_batch(canvas_id: str, card_id: str, stage: str = Query(pattern='^(pre|post)$'),
                              check_model_id: str | None = Query(None, min_length=1, max_length=64),
                              version_keys: list[str] | None = Query(None),
                              quality: CanvasQualityCategory | None = None,
                              project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """按阶段列出逐份验收材料、实际依据、可用性与预计调用。"""
    return success_response(await canvas_check_runs(db, project_id).preview_batch(canvas_id, card_id, stage, check_model_id, version_keys, quality))


@router.post('/{canvas_id}/checks/{card_id}/batch/runs', response_model=ApiResponse[list[CanvasCheckReportRead]],
             operation_id='canvas_check_batch_run', responses={409: {'model': CanvasError}, 422: {'model': CanvasError}})
async def run_check_batch(canvas_id: str, card_id: str, body: CanvasBatchRun,
                          project_id: str = '', db: AsyncSession = Depends(canvas_db('execute'), scope='function')):
    """按确认顺序逐份受理并返回独立报告。"""
    return success_response(await canvas_check_runs(db, project_id).run_batch(canvas_id, card_id, body))


@router.get('/{canvas_id}/checks/{card_id}/reports', response_model=ApiResponse[list[CanvasCheckReportRead]],
            operation_id='canvas_check_reports')
async def get_canvas_check_reports(canvas_id: str, card_id: str,
                                   project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """在当前画布按生成目标读取报告，验收卡还保留本卡过去发起的报告。"""
    return success_response(await canvas_check_runs(db, project_id).reports(canvas_id, card_id))


from app.schemas.canvas_checks import CanvasCheckProduct, CanvasContentCheckPreview, CanvasPostCheckPreview, CanvasPostCheckRequest
from app.schemas.canvas_checks import CanvasJointChoices, CanvasJointPreview, CanvasJointRequest, CanvasJointRun


@router.get('/{canvas_id}/checks/{card_id}/joint', response_model=ApiResponse[CanvasJointChoices], operation_id='canvas_joint_choices')
async def canvas_joint_choices(canvas_id: str, card_id: str, project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """读取联合验收可选产物与当前镜头的连续制作顺序。"""
    return success_response(await canvas_check_runs(db, project_id).joint_choices(canvas_id, card_id))


@router.post('/{canvas_id}/checks/{card_id}/joint/preview', response_model=ApiResponse[CanvasJointPreview],
             operation_id='canvas_joint_preview')
async def canvas_joint_preview(canvas_id: str, card_id: str, body: CanvasJointRequest,
                               project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """仅核对用户选择的产物顺序、观察范围和预计调用。"""
    return success_response(await canvas_check_runs(db, project_id).preview_joint(canvas_id, card_id, body))


@router.post('/{canvas_id}/checks/{card_id}/joint/runs', response_model=ApiResponse[CanvasCheckReportRead],
             operation_id='canvas_joint_run')
async def canvas_joint_run(canvas_id: str, card_id: str, body: CanvasJointRun,
                           project_id: str = '', db: AsyncSession = Depends(canvas_db('execute'), scope='function')):
    """按确认的联合范围受理独立报告。"""
    return success_response(await canvas_check_runs(db, project_id).run_joint(canvas_id, card_id, body))


@router.get('/{canvas_id}/checks/{card_id}/contents/{target_card_id}',
            response_model=ApiResponse[CanvasContentCheckPreview], operation_id='canvas_content_check_preview')
async def canvas_content_check_preview(canvas_id: str, card_id: str, target_card_id: str,
                                       check_model_id: str | None = Query(None, min_length=1, max_length=64),
                                       quality: CanvasQualityCategory | None = None,
                                       project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """核对本卡直连内容、适用要求和预计调用。"""
    return success_response(await canvas_generation_inputs(db, project_id).preview_content_check(
        canvas_id, card_id, target_card_id, check_model_id, quality))


@router.post('/{canvas_id}/checks/{card_id}/contents/{target_card_id}/runs',
             response_model=ApiResponse[CanvasCheckReportRead], operation_id='canvas_content_check_run',
             responses={409: {'model': CanvasError}, 422: {'model': CanvasError}})
async def canvas_content_check_run(canvas_id: str, card_id: str, target_card_id: str, body: CanvasPostCheckRequest,
                                   project_id: str = '', db: AsyncSession = Depends(canvas_db('execute'), scope='function')):
    """按已确认的内容快照受理验收。"""
    return success_response(await canvas_check_runs(db, project_id).run_content_check(
        canvas_id, card_id, target_card_id, body))


@router.get('/{canvas_id}/checks/{card_id}/products', response_model=ApiResponse[list[CanvasCheckProduct]],
            operation_id='canvas_check_products')
async def canvas_check_products(canvas_id: str, card_id: str,
                                project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """List retained text outputs for the saved observation target."""
    return success_response(await canvas_generation_inputs(db, project_id).check_products(canvas_id, card_id))


@router.get('/{canvas_id}/checks/{card_id}/products/{run_id}/{node_id}/{position}',
            response_model=ApiResponse[CanvasPostCheckPreview], operation_id='canvas_post_check_preview')
async def canvas_post_check_preview(canvas_id: str, card_id: str, run_id: str, node_id: str, position: int,
                                    check_model_id: str | None = Query(None, min_length=1, max_length=64),
                                    quality: CanvasQualityCategory | None = None,
                                    project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """Show one pinned product, original basis and estimated model calls."""
    return success_response(await canvas_generation_inputs(db, project_id).preview_post_check(
        canvas_id, card_id, run_id, node_id, position, check_model_id, quality))


@router.post('/{canvas_id}/checks/{card_id}/products/{run_id}/{node_id}/{position}/runs',
             response_model=ApiResponse[CanvasCheckReportRead], operation_id='canvas_post_check_run',
             responses={409: {'model': CanvasError}, 422: {'model': CanvasError}})
async def canvas_post_check_run(canvas_id: str, card_id: str, run_id: str, node_id: str, position: int,
                                body: CanvasPostCheckRequest, project_id: str = '', db: AsyncSession = Depends(canvas_db('execute'), scope='function')):
    """Admit an explicit historical product inspection."""
    return success_response(await canvas_check_runs(db, project_id).run_post_check(canvas_id, card_id, run_id, node_id, position, body))

@router.post('/{canvas_id}/checks/{card_id}/reports/{report_id}/cancel',
             response_model=ApiResponse[CanvasCheckReportRead], operation_id='canvas_check_cancel')
async def cancel_canvas_check(canvas_id: str, card_id: str, report_id: str,
                              project_id: str = '', db: AsyncSession = Depends(canvas_db('cancel'), scope='function')):
    """请求停止该报告尚未完成的检查任务，并返回当前执行事实。"""
    return success_response(await canvas_check_runs(db, project_id).cancel_check(canvas_id, card_id, report_id))


@router.get('/{canvas_id}/check-reports/archived', response_model=ApiResponse[list[CanvasCheckReportRead]],
            operation_id='canvas_check_archived_reports')
async def get_archived_canvas_check_reports(canvas_id: str,
                                            project_id: str = '', db: AsyncSession = Depends(canvas_db('read'), scope='function')):
    """读取当前画布中已删除入口留下的原报告。"""
    return success_response(await canvas_check_runs(db, project_id).archived_reports(canvas_id))


from app.schemas.canvas_checks import CanvasRepairReview


@router.post('/{canvas_id}/checks/{card_id}/reports/{report_id}/repairs/{repair_id}/review',
             response_model=ApiResponse[CanvasCheckReportRead], operation_id='canvas_repair_review')
async def canvas_repair_review(canvas_id: str, card_id: str, report_id: str, repair_id: str, body: CanvasRepairReview,
                               project_id: str = '', db: AsyncSession = Depends(canvas_db('update'), scope='function')):
    """将新产物独立复验关联到原问题和已写入的建议。"""
    return success_response(await canvas_check_runs(db, project_id).review_repair(
        canvas_id, card_id, report_id, repair_id, body))


from app.schemas.generation_canvas import CanvasSelectionItem, CanvasSelectionResult
from app.services.generation_canvas.selection import submit_selection


@router.post('/{canvas_id}/run-selection', response_model=ApiResponse[list[CanvasSelectionResult]],
             operation_id='canvas_run_selection')
async def run_selection(canvas_id: str, body: list[CanvasSelectionItem], project_id: str = '',
                        db: AsyncSession = Depends(canvas_db('execute'), scope='function')):
    """一次确认显式就绪范围，不等待任务完成。"""
    return success_response(await submit_selection(db.access, project_id, canvas_id, body))
