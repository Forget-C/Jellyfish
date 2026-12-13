"""将具体问题、审批组和实际写入回执挂回原报告，不改变原结论。"""
from uuid import uuid4

from sqlalchemy import select

from app.models.generation_canvas import CanvasCheckReport
from app.schemas.canvas_checks import CanvasCheckRepair, CanvasJointContent, CanvasJointContentRef, CanvasJointProduct, CanvasJointRequest, CanvasJointRun
from app.schemas.generation_canvas import AcceptanceRequirement
from app.services.generation_canvas.checks import CanvasChecks
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.material_checks import review_link, review_materials
from app.services.generation_canvas.post_checks import QUALITY_REVIEW


async def issue_context(db, canvas, issue, context):
    row = await db.get(CanvasCheckReport, issue.report_id)
    invalid = diagnostic('CHECK_ISSUE_UNAVAILABLE', '请选定原问题对应的生成卡', issue.model_dump(), blocks=['check'])
    if not row or row.canvas_id != canvas.id or len(context.target_card_ids) != 1:
        raise invalid
    report, = await CanvasChecks(db, canvas.project_id).read_reports([row])
    result = next((item for item in report.results if item.item_id == issue.item_id), None)
    item = next((item for item in report.items if item.id == issue.item_id), None)
    target = context.target_card_ids[0]
    targets = {report.basis.target_card_id}
    if report.joint_products and item:
        index = report.items.index(item)
        targets = {p.source.card_id for p in report.joint_products[index:index + 2] if not isinstance(p, CanvasJointContent)}
    if report.materials:
        targets = {entry.source.card_id for entry in report.materials if entry.result_set_id}
    if not item or not result or result.outcome == 'conforming' or target not in targets:
        raise invalid
    return {**issue.model_dump(), 'target_id': target, 'requirement': item.requirement,
            'finding': result.model_dump(mode='json'),
            'materials': [row.model_dump(mode='json', include={'token', 'source', 'result_set_id'}) for row in report.materials]}


async def record_repair(db, turn, *, groups=(), state=None, revision=None):
    issue = (turn.context or {}).get('check_issue')
    if not issue or not turn.proposal:
        return
    row = await db.scalar(select(CanvasCheckReport).where(CanvasCheckReport.id == issue['report_id'],
        CanvasCheckReport.canvas_id == turn.canvas_id).with_for_update())
    if not row:
        return
    links = list(row.report.get('repairs', ()))
    if state is None:
        created = []
        for group in turn.proposal.get('groups') or ():
            edits = group['edits']
            if not any(edit['card_id'] == issue['target_id'] for edit in edits):
                continue
            changes = [f"{edit['card_id']} · {edit['target']['kind']} · {edit['before']} → {edit['after']}" for edit in edits]
            repair = CanvasCheckRepair(id=uuid4().hex, item_id=issue['item_id'], turn_id=turn.request_id,
                target_id=issue['target_id'], group_id=group['id'], suggestion=group.get('suggestion') or group['title'],
                changes=changes)
            links.append(repair.model_dump(mode='json'))
            created.append(repair.id)
        turn.proposal_receipt = {**(turn.proposal_receipt or {}), '_repair_ids': created}
    else:
        created = (turn.proposal_receipt or {}).get('_repair_ids', ())
        links = [{**link, 'state': state, 'applied_revision': revision if state == 'applied' else None}
                 if link['id'] in created and link['group_id'] in groups and link['state'] == 'pending'
                 else link for link in links]
    row.report = {**row.report, 'repairs': links}


async def review_repair(service, canvas_id, card_id, report_id, repair_id, body):
    """只接收用户点选的变更后新产物。复验只用当前组合。"""
    canvas = await service.checks.store.get(canvas_id, lock=True)
    row = await service.checks.followup_report(canvas_id, report_id)
    original, = await service.checks.read_reports([row])
    link = next((entry for entry in original.repairs if entry.id == repair_id), None)
    invalid = diagnostic('CHECK_REPAIR_UNAVAILABLE', '请选择已应用修改后对应目标的新产物',
                         {'report_id': report_id}, blocks=['check'])
    if not link or not link.applied_revision or link.state != 'applied':
        raise invalid
    products = await service.post_checks.retained_products(canvas_id, [link.target_id])
    if not any(row.run_id == body.run_id and row.node_id == body.node_id and row.position == body.position
               and row.revision >= link.applied_revision and row.generation_status == 'succeeded' for row in products):
        raise invalid
    item = next(item for item in original.items if item.id == link.item_id)
    context = service.checks.followup_context(canvas, card_id, original, item)
    if original.materials:
        if body.joint_side:
            raise invalid
        review = await review_materials(service.post_checks, canvas, context, card_id, original, item, link, body)
    elif original.joint_products:
        index = original.items.index(item)
        pair = original.joint_products[index:index + 2]
        side = int(body.joint_side == 'right')
        if not body.joint_side or pair[side].source.card_id != link.target_id:
            raise invalid
        if pair[side].source.position != body.position:
            raise invalid
        choices = (await service.joint.choices(canvas_id, card_id)).products
        refs = []
        for prior in pair:
            current = next((row for row in choices if row.source == prior.source), None)
            if not current:
                raise diagnostic('CHECK_REPAIR_UNAVAILABLE', f'{prior.source.card_id} 当前材料不可用，请核对文件和权限',
                                 prior.source.model_dump(mode='json'), blocks=['check'])
            refs.append(CanvasJointContentRef(card_id=current.source.card_id, file_id=current.file_id)
                        if isinstance(current, CanvasJointContent) else CanvasJointProduct(run_id=current.run_id, node_id=current.node_id, position=current.position))
        request = CanvasJointRequest(products=refs, check_model_id=body.check_model_id)
        preview = await service.joint.preview_joint(canvas_id, card_id, request)
        if preview.reason:
            raise diagnostic('CHECK_REPAIR_UNAVAILABLE', preview.reason, {'card_id': card_id}, blocks=['check'])
        repair_id = review_link(pair, preview.products, pair[side].source, preview.basis_hash, link, body)
        review = await service.joint.run_joint(canvas_id, card_id, CanvasJointRun(request_id=body.request_id, **request.model_dump(),
            basis_hash=preview.basis_hash, expected_calls=body.expected_calls), repair_id=repair_id)
    else:
        if body.joint_side or not original.product or original.product.position != body.position:
            raise invalid
        finding = next(result for result in original.results if result.item_id == link.item_id)
        quality = item.standard is None and item.label == QUALITY_REVIEW
        if quality:
            focus = AcceptanceRequirement(id=link.id, stage='post', source=QUALITY_REVIEW,
                content=f'复看原风险是否仍然存在。原观察：{finding.message}', importance='advisory')
        else:
            focus = AcceptanceRequirement(id=link.id, stage='post', source='原问题复验',
                content=(item.requirement or finding.message)[:16000], scope=item.standard.scope if item.standard else '',
                importance=item.standard.importance if item.standard else 'required')
        card, preview, requirements, model = await service.post_checks._prepare(canvas, card_id,
            body.run_id, body.node_id, body.position, check_model_id=body.check_model_id, lock_files=True, focus=focus)
        if preview.estimated_calls != body.expected_calls:
            raise diagnostic('CHECK_REPAIR_UNAVAILABLE', preview.items[0].reason or '该产物无法按原问题复验',
                             {'report_id': report_id}, blocks=['check'])
        review = await service.post_checks.write_product_report(canvas_id, card, preview, requirements, model,
            item_id=preview.items[0].id, repair_id=link.id)
    if not review.repair_id:
        return review
    link.review_ids.append(review.id)
    row.report = {**row.report, 'repairs': [entry.model_dump(mode='json') for entry in original.repairs]}
    return review
