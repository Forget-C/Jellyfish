"""助手可提出单次或衔接检查，用户确认后按原范围受理为独立任务。"""
import re
from typing import Annotated, Literal

from langchain.tools import ToolRuntime, tool
from langgraph.types import interrupt
from pydantic import StringConstraints

from app.models.canvas_assistant import CanvasAssistantSession
from app.models.generation_canvas import CanvasCheckReport
from app.schemas.canvas_checks import CanvasBatchRun, CanvasCheckRequest, CanvasJointContent, CanvasJointContentRef, CanvasJointProduct, CanvasJointRequest, CanvasJointRun, CanvasQualityCategory
from app.schemas.generation_canvas import AcceptanceRequirement, CanvasDocument, CanvasSave, CheckCard
from app.services.generation_canvas.checks import CanvasChecks, public_check_basis
from app.services.generation_canvas.execution_basis import digest
from app.services.generation_canvas.errors import CanvasDomainError
from app.services.generation_canvas.joint_checks import CanvasJointChecks
from app.services.generation_canvas.post_checks import CanvasPostChecks
from app.services.generation_canvas.runs import canvas_check_runs
from app.services.generation_canvas.assistant_targets import explicit_generation_quantity

_Material = CanvasJointProduct | CanvasJointContentRef | str
_QUALITY = {'consistency': '文字一致性', 'artifacts': '画面异常', 'continuity': '穿帮', 'motion': '动作自然度'}
QUALITY_GUIDANCE = '、'.join(f'{key} {label}' for key, label in _QUALITY.items())
_METHODS = {'text': '文字', 'image': '图片', 'video_sequence': '连续视频画面', 'video_frame': '视频静帧，不含音轨', 'video_mixed': '混合视频观察', 'materials': '按顺序联合观察'}


def _invalid_scope(context, card_id, focus, quality, run_id, node_id, position, joint):
    product = any(value is not None for value in (run_id, node_id, position))
    if product and not (run_id and node_id and position is not None and position >= 0):
        return '请指定完整的运行、节点和从零开始的输出位置。'
    if joint and (product or quality or focus):
        return '镜头衔接检查请仅指定验收卡和验收模型。'
    if (quality and focus) or (product and not (focus or quality)):
        return '请指定单次要求，或为一个具体产物选择专业审看。'
    if not any(card['id'] == card_id and card['type'] == 'review.check' for card in context.cards
               if card['id'] in context.target_card_ids):
        return '请选择范围内的真实验收卡；没有合适的入口时，请先准备验收卡和连线。'
    return None


def _request_error(context, user, card_id, focus, quality, run_id, node_id, position, joint, keys, target_card_id):
    if re.search(r'(?:原依据|原始依据|旧依据|历史产物|旧版本|旧报告|历史报告).*(?:复核|重验|复查|验收)|(?:复核|重验|复查|验收).*(?:旧报告|历史报告|旧版本|历史产物)', user):
        return '请查看旧报告，当前不支持按原依据复核。如需重验，请重新确认当前材料和要求。'
    if quality and not any(word in user.replace('文本一致性', '文字一致性')
                           for word in ('专业审看', '专业质量审看', _QUALITY[quality])):
        return '请明确是否进行专业审看及具体方式，未提交验收。'
    if joint and '衔接' not in user:
        return '请明确是否进行衔接检查，未提交验收。'
    if explicit_generation_quantity(user):
        return '请等待生成完成，核对实际结果后再确认验收。'
    if re.search(r'只(?:分析|建议|准备|讨论)|不(?:要|用|必)?(?:执行|提交|验收)|暂不', user):
        return '请在需要执行时明确发起验收，本轮仅提供建议。'
    if keys is not None and (joint or focus or quality or target_card_id):
        return '请分别指定本轮所选计划或专项验收。'
    return _invalid_scope(context, card_id, focus, quality, run_id, node_id, position, joint)


def assistant_check_tool(planning, turn_id, checkpoint):
    """只在已保存的画布上为当前选区提供验收工具。"""
    @tool(return_direct=True)
    async def request_canvas_check(runtime: ToolRuntime, card_id: str,
                                   focus: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)] | None = None,
                                   quality: CanvasQualityCategory | None = None, run_id: str | None = None, node_id: str | None = None,
                                   position: int | None = None, joint: bool = False,
                                   check_model_id: str | None = None, target_card_id: str | None = None,
                                   stage: Literal['pre', 'post'] = 'pre', keys: list[str] | None = None,
                                   material_tokens: list[str] | None = None, materials: list[_Material] | None = None) -> str:
        """选择真实验收卡。常规检查传 stage 和 check_plans 中按顺序选择的 keys。限定多材料要求的范围时用 material_tokens 传所选材料 token。专项填 focus 和 target_card_id，产物需运行、节点、位置。专业审看用 quality，衔接用 joint。materials 按顺序指定产物运行节点位置、内容卡和文件，纯文本内容卡只填卡 ID。"""
        user = planning.planner.user_request.strip()
        context = planning.context
        if reason := _request_error(context, user, card_id, focus, quality, run_id, node_id, position, joint, keys, target_card_id):
            return reason
        if materials is not None and (not materials or not (joint or quality) or run_id or target_card_id):
            return '请明确指定本次专项审看的有序材料，勿混用单个目标。'
        if (joint or quality) and (material_tokens is not None or target_card_id):
            return '请按顺序指定本次审看的全部材料。'
        if quality and not materials:
            if run_id is None:
                return '请指定本次审看的当前材料。'
            materials = [CanvasJointProduct(run_id=run_id, node_id=node_id, position=position)]
        canvas_id = planning.canvas_id
        async with planning.sessions() as db:
            checks = CanvasChecks(db, planning.project_id)
            canvas = await checks.store.get(canvas_id, lock=True)
            session = await db.get(CanvasAssistantSession, canvas_id, with_for_update=True)
            if (not session or (session.pending_request or {}).get('command', {}).get('request_id') != turn_id
                    or not session.pending_token or session.pending_token != checkpoint.access.token):
                return '本轮已结束，未提交验收。'
            report_id = digest([canvas_id, session.conversation_generation, turn_id, runtime.tool_call_id])[:32]
            kind = '衔接检查' if joint else '单次验收'
            receipt = f'已提交{kind}，可在验收卡 {card_id} 的检查记录查看报告 {report_id}。'
            if await db.get(CanvasCheckReport, report_id):
                return receipt
            saved = CanvasDocument.model_validate(canvas.document)
            draft = planning.planner.visible_document
            changed = draft.cards != saved.cards or draft.edges != saved.edges or draft.input_order != saved.input_order
            if (canvas.revision != context.revision or canvas.card_types.get(card_id) != 'review.check'
                    or changed or session.pending_request.get('instructions')):
                return '请先核对并保存最新输入，按本轮范围重新发起验收。'
            try:
                change_model = False
                if check_model_id:
                    card = next(item for item in saved.cards if item.id == card_id)
                    effective = card.model_copy()
                    await checks.check_model(effective)
                    change_model = check_model_id != effective.check_model_id
                if change_model:
                    result = await _confirm_model(checks, canvas, saved, card, check_model_id, report_id)
                elif joint:
                    result = await _joint_review(checks, canvas_id, card_id, report_id, receipt, check_model_id, materials)
                elif focus:
                    result = await _review(checks, canvas, card_id, report_id, receipt, focus,
                                           run_id, node_id, position, check_model_id, target_card_id)
                else:
                    result = await _batch(checks, canvas, card_id, report_id, stage, keys, check_model_id, user, session, checkpoint, material_tokens, quality, materials)
                # Commit the native tool reply with the reports, before graph persistence.
                pending = session.pending_request
                bindings = pending['tool_bindings']
                key = runtime.tool_call_id
                binding = {**bindings[key], 'reply': result, 'status': 'success'}
                session.pending_request = {**pending, 'tool_bindings': {**bindings, key: binding}}
                await db.commit()
                return result
            except CanvasDomainError as error:
                await db.rollback()
                return error.detail['message']
    return request_canvas_check


async def _confirm_model(checks, canvas, saved, card, model_id, request_id):
    """换模型属于持久配置修改，不能把同一次批准再用于执行验收。"""
    card.check_model_id = model_id
    model, reason = await checks.check_model(card)
    if not model:
        return reason
    signature = digest([canvas.id, canvas.revision, card.id, model_id, model.model_name])
    answer = interrupt({'text': f'是否将 {model.model_name} 保存为验收卡 {card.name or card.id} 的验收模型？保存后需重新核对验收计划。',
                        'options': ['确认保存', '暂不保存'], 'check_signature': signature})
    if answer != {'answer': '确认保存', 'check_signature': signature}:
        return '未更改验收模型，未提交验收。'
    await checks.store.save(canvas.id, CanvasSave(request_id=request_id, expected_revision=canvas.revision,
                                                  document=saved.model_dump(mode='json')))
    return '已保存验收模型，请刷新画布后重新核对验收计划。本次未提交验收。'


async def _review(checks, canvas, card_id, report_id, receipt, focus, run_id, node_id, position, check_model_id, target_card_id):
    canvas_id = canvas.id
    product = run_id is not None
    standard = AcceptanceRequirement(id=report_id, content=focus,
        stage='post' if product else 'pre', source='本次专项', importance='required')
    if product:
        service = CanvasPostChecks(checks.db, checks.project_id)
        card, preview, observations, model = await service._prepare(
            canvas, card_id, run_id, node_id, position, check_model_id=check_model_id,
            focus=standard, lock_files=True)
        if not preview.estimated_calls:
            return preview.items[0].reason or '没有可执行的观察项目。'
        if target_card_id and target_card_id != preview.product.source.card_id:
            return '请选择与目标一致的实际产物。'
        public = preview.basis
        target = _describe_product(preview.product) + ' · ' + _METHODS[preview.observation_method]
    else:
        card, basis, document = await checks._basis(canvas, card_id, target_card_id)
        if basis is None:
            return '请选择本次检查的直连生成目标。'
        model, reason = await checks.check_model(card, check_model_id)
        if not model:
            return reason
        public = public_check_basis(basis)
        from app.services.generation_canvas.check_requirements import requirement_items
        items, _ = requirement_items(document, basis.card, card, public, reason,
                                     model=model, focus=standard)
        if items[0].reason:
            return items[0].reason
        target = _describe_input(public)
    signature = digest([report_id, public.basis_hash, card.check_model_id,
                        model.model_dump(mode='json'), standard.model_dump(mode='json')])
    answer = interrupt({'text': f'{standard.source} · 验收卡 {card_id} · {target} · {standard.content}。'
                                f'验收模型 {model.model_name}，预计调用 1 次。是否提交？',
                        'options': ['确认验收', '暂不验收'], 'check_signature': signature})
    if answer != {'answer': '确认验收', 'check_signature': signature}:
        return '未确认当前验收范围，未提交任务。'
    if product:
        await service.write_product_report(canvas_id, card, preview, observations, model,
                                           item_id=preview.items[0].id, report_id=report_id)
    else:
        request = CanvasCheckRequest(request_id=report_id, expected_revision=canvas.revision, basis_hash=public.basis_hash,
                                     check_model_id=card.check_model_id, expected_calls=1, target_card_id=public.target_card_id)
        await checks.run(canvas_id, card_id, request, focus=standard, report_id=report_id)
    return receipt


async def _joint_review(checks, canvas_id, card_id, report_id, receipt, check_model_id, materials):
    service = CanvasJointChecks(checks.db, checks.project_id)
    if materials is None:
        choices = await service.choices(canvas_id, card_id)
        if len(choices.segment_order) < 2:
            return '当前镜头没有完整的连续片段，请按顺序指定至少两份当前视频。'
        materials = []
        for key in choices.segment_order:
            candidates = [row for row in choices.products if row.source.card_id == key]
            if len(candidates) != 1:
                return '请明确选择每份视频的输出位置。'
            row, = candidates
            materials.append(CanvasJointProduct(run_id=row.run_id, node_id=row.node_id, position=row.position))
    if len(materials) < 2 or any(isinstance(ref, str) for ref in materials):
        return '衔接检查至少需要两份当前视频，请核对顺序。'
    preview = await service.preview_joint(canvas_id, card_id, CanvasJointRequest(
        products=materials, check_model_id=check_model_id))
    if preview.reason:
        return preview.reason
    order = ' → '.join(f'{row.source.card_id} 文件 {row.file_id}' if isinstance(row, CanvasJointContent)
                       else _describe_product(row) for row in preview.products)
    answer = interrupt({'text': f'验收卡 {card_id} · 产物验收 · 衔接检查顺序 {order}。{preview.scope}验收模型 {preview.check_model_name}，'
                                f'预计调用 {preview.estimated_calls} 次。可在验收卡中调整顺序。是否提交？',
                        'options': ['确认衔接检查', '暂不验收'], 'check_signature': preview.basis_hash})
    if answer != {'answer': '确认衔接检查', 'check_signature': preview.basis_hash}:
        return '未确认当前衔接检查范围，未提交任务。'
    await service.run_joint(canvas_id, card_id, CanvasJointRun(request_id=report_id, products=materials, check_model_id=check_model_id,
        basis_hash=preview.basis_hash, expected_calls=preview.estimated_calls), report_id=report_id)
    return receipt


def _describe_product(product):
    return (f'{product.source.card_id} 运行 {product.run_id} 位置 {product.position + 1}（修订 {product.revision}）'
            f'{product.text or product.file_id or ""}')


def _describe_input(basis):
    media = '、'.join(item.file_id or item.source.card_id for item in basis.input.media)
    return f'{basis.target_card_id} 已保存输入（修订 {basis.revision}）{basis.input.text} {media}'


def describe_entry(row):
    """与验收卡预览使用同一份固定输入、材料顺序和要求。"""
    if row.materials:
        target = ' → '.join(f'{material.token} {material.source.card_id} 位置 {material.source.position + 1} '
                            f'{material.result_set_id or ""} {material.text or material.file_id}' for material in row.materials)
    elif row.product:
        target = _describe_product(row.product)
    elif row.content:
        target = f'{row.target_card_id}（修订 {row.revision}）{row.content.text or row.content.file_id}'
    else:
        target = _describe_input(row.basis)
    items = '、'.join(item.requirement or item.label for item in row.items if item.enabled and item.availability == 'ready')
    method = _METHODS.get(row.observation_method)
    if any(item.modality == 'video' for item in row.materials):
        method = '按顺序联合观察，视频不含音轨'
    return ' · '.join(filter(None, (target, method, items)))


async def _batch(checks, canvas, card_id, request_id, stage, keys, check_model_id, user, session, checkpoint, material_tokens, quality, materials):
    runs = canvas_check_runs(checks.db, checks.project_id)
    if quality:
        stage = 'post'
    available = await runs.preview_batch(canvas.id, card_id, stage, check_model_id, quality=quality)
    if quality:
        candidates = {}
        for row in available:
            if row.product:
                ref = CanvasJointProduct(run_id=row.product.run_id, node_id=row.product.node_id, position=row.product.position)
            elif row.content:
                ref = CanvasJointContentRef(card_id=row.target_card_id, file_id=row.content.file_id) if row.content.file_id else row.target_card_id
            else:
                continue
            candidates[ref] = row
        keys = []
        for ref in materials:
            row = candidates.get(ref)
            if not row:
                return '请重新选择当前直连材料，历史结果或失效位置不能参加审看。'
            if row.reason:
                return f'{row.target_card_id}：{row.reason}'
            keys.append(row.key)
    by_key = {row.key: row for row in available if not row.reason and row.basis}
    if not keys or len(set(keys)) != len(keys) or not set(keys).issubset(by_key):
        return '请选择当前验收卡可用的验收计划，材料或配置变化后需重新核对。'
    rows = [by_key[key] for key in keys]
    if material_tokens is not None:
        complete = []
        for row in rows:
            missing = [f'{item.token} {item.source.card_id}' for item in row.materials if item.token not in material_tokens]
            if missing:
                signature = digest([keys, row.key, missing])
                answer = interrupt({'text': f'{describe_entry(row)} 缺少：{"、".join(missing)}',
                                    'options': ['补齐所需材料', '本次取消该条'], 'check_signature': signature})
                if answer == {'answer': '本次取消该条', 'check_signature': signature}:
                    continue
                if answer != {'answer': '补齐所需材料', 'check_signature': signature}:
                    complete.clear()
                    break
            complete.append(row)
        if not complete:
            return '本次已取消，未提交验收。'
        rows = complete
        keys = [row.key for row in rows]
    card = CheckCard.model_validate(next(card for card in canvas.document['cards'] if card['id'] == card_id))
    model, reason = await checks.check_model(card, check_model_id)
    calls = sum(row.estimated_calls for row in rows)
    if calls and not model:
        return reason
    method = f'验收模型 {model.model_name}' if calls else '仅执行确定性规则，无需验收模型'
    body = CanvasBatchRun(request_id=request_id, stage=stage, keys=keys, quality=quality, expected_calls=calls, check_model_id=check_model_id)
    if quality:
        method = f'专业审看 · {_QUALITY[quality]} · {len(rows)} 份材料 · {method}'
    summary = ('验收卡 ' + card_id + ' · ' + ('生成前检查' if stage == 'pre' else '产物验收') + ' · '
               + '；'.join(map(describe_entry, rows)) + f'。{method}，预计调用 {calls} 次。')
    command = (rf'(?:请|帮我)?(?:使用|用)验收卡\s*{re.escape(card_id)}\s*按(?:已有|当前|现有)配置'
               rf'验收\s*{re.escape(rows[0].target_card_id)}\s*的生成前输入[。！!]?')
    if not (stage == 'pre' and len(rows) == 1 and calls <= 1 and not check_model_id
            and re.fullmatch(command, user)):
        signature = digest([body.model_dump(mode='json'), summary])
        answer = interrupt({'text': summary + '是否提交？', 'options': ['确认验收', '暂不验收'], 'check_signature': signature})
        if answer != {'answer': '确认验收', 'check_signature': signature}:
            return '未确认当前验收范围，未提交任务。'
    else:
        token, canvas_id = session.pending_token, canvas.id
        await checks.db.rollback()
        await checkpoint.report_progress(reply=summary)
        canvas = await checks.store.get(canvas_id, lock=True)
        await checks.db.refresh(session, with_for_update=True)
        if session.pending_token != token or (session.pending_request or {}).get('instructions'):
            return '本轮已变化，未提交验收。'
    reports = await runs.run_batch(canvas.id, card_id, body)
    return summary + '已提交，可在该验收卡的检查记录查看报告 ' + '、'.join(report.id for report in reports)
