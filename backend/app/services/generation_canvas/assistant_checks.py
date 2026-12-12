"""助手只能提出单次验收，用户确认后按原范围受理为独立任务。"""
from typing import Annotated

from langchain.tools import ToolRuntime, tool
from langgraph.types import interrupt
from pydantic import StringConstraints

from app.models.canvas_assistant import CanvasAssistantSession
from app.models.generation_canvas import CanvasCheckReport
from app.schemas.canvas_checks import CanvasCheckRequest
from app.schemas.generation_canvas import AcceptanceRequirement
from app.services.generation_canvas.checks import CanvasChecks, public_check_basis
from app.services.generation_canvas.execution_basis import digest
from app.services.generation_canvas.errors import CanvasDomainError
from app.services.generation_canvas.post_checks import CanvasPostChecks

_QUALITY = '仅提出有依据的专业风险和改进建议。核查穿帮、动作自然度、画面异常或文字前后不一致'
_METHODS = {'text': '文字', 'image': '图片', 'video_sequence': '连续视频画面', 'video_frame': '视频静帧'}


def _invalid_scope(context, card_id, focus, quality, run_id, node_id, position):
    product = any(value is not None for value in (run_id, node_id, position))
    if product and not (run_id and node_id and position is not None and position >= 0):
        return '请指定完整的运行、节点和从零开始的输出位置。'
    if quality == bool(focus) or quality and not product:
        return '请指定单次要求，或为一个具体产物选择专业审看。'
    if not any(card['id'] == card_id and card['type'].startswith('model.') for card in context.cards
               if card['id'] in context.target_card_ids):
        return '请选择范围内的一张生成卡。'
    return None


def assistant_check_tool(planning, turn_id):
    """只在已保存的画布上为当前选区提供单目标工具。"""
    @tool(return_direct=True)
    async def request_canvas_check(runtime: ToolRuntime, card_id: str,
                                   focus: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)] | None = None,
                                   quality: bool = False, run_id: str | None = None, node_id: str | None = None,
                                   position: int | None = None,
                                   check_model_id: str | None = None) -> str:
        """单次验收已保存输入，若指定运行、节点和输出位置则验收对应产物。只填本次 focus 或对产物用 quality 请求专业审看。"""
        context = planning.context
        if reason := _invalid_scope(context, card_id, focus, quality, run_id, node_id, position):
            return reason
        canvas_id = planning.canvas_id
        async with planning.sessions.begin() as db:
            checks = CanvasChecks(db, planning.project_id)
            canvas = await checks.store.get(canvas_id, lock=True)
            session = await db.get(CanvasAssistantSession, canvas_id, with_for_update=True)
            if not session or (session.pending_request or {}).get('command', {}).get('request_id') != turn_id or not session.pending_token:
                return '本轮已结束，未提交验收。'
            report_id = digest([canvas_id, session.conversation_generation, turn_id, runtime.tool_call_id])[:32]
            receipt = f'已提交单次验收，可在生成卡 {card_id} 的检查记录查看报告 {report_id}。'
            if await db.get(CanvasCheckReport, report_id):
                return receipt
            if canvas.revision != context.revision or not canvas.card_types.get(card_id, '').startswith('model.'):
                return '画布已变化，请按已保存版本重新发起验收。'
            return await _review(checks, canvas, card_id, report_id, receipt, focus, quality,
                                 run_id, node_id, position, check_model_id)
    return request_canvas_check


async def _review(checks, canvas, card_id, report_id, receipt, focus, quality, run_id, node_id, position, check_model_id):
    canvas_id = canvas.id
    product = run_id is not None
    standard = AcceptanceRequirement(id=report_id, content=_QUALITY if quality else focus,
        stage='post' if product else 'pre', source='专业审看' if quality else '本次专项',
        importance='advisory' if quality else 'required')
    if product:
        service = CanvasPostChecks(checks.db, checks.project_id)
        try:
            card, preview, observations, model = await service._prepare(
                canvas, card_id, run_id, node_id, position, check_model_id=check_model_id,
                focus=standard, lock_files=True)
        except CanvasDomainError as error:
            return error.detail['message']
        if not preview.estimated_calls:
            return preview.items[0].reason or '没有可执行的观察项目。'
        public = preview.basis
        target = f'运行 {run_id} 位置 {position + 1} 的{_METHODS[preview.observation_method]}'
    else:
        card, basis, _ = await checks._basis(canvas, card_id)
        model, reason = await checks.check_model(card, check_model_id)
        if not model:
            return reason
        public = public_check_basis(basis)
        target = f'已保存输入（修订 {canvas.revision}）'
    signature = digest([report_id, public.basis_hash, card.check_model_id,
                        model.model_dump(mode='json'), standard.model_dump(mode='json')])
    answer = interrupt({'text': f'{standard.source} · 生成卡 {card_id} · {target} · {standard.content}。'
                                f'验收模型 {model.model_name}，预计调用 1 次。是否提交？',
                        'options': ['确认验收', '暂不验收'], 'check_signature': signature})
    if answer != {'answer': '确认验收', 'check_signature': signature}:
        return '未确认当前验收范围，未提交任务。'
    if product:
        await service.write_product_report(canvas_id, card, preview, observations, model,
                                           item_id=preview.items[0].id, report_id=report_id)
    else:
        request = CanvasCheckRequest(expected_revision=canvas.revision, basis_hash=public.basis_hash,
                                     check_model_id=card.check_model_id, expected_calls=1)
        await checks.run(canvas_id, card_id, request, focus=standard, report_id=report_id)
    return receipt
