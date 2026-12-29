"""从历史报告提取用户指定的问题，供画布助手只读使用。"""
from sqlalchemy import select

from app.models.generation_canvas import CanvasCheckReport, CanvasRun, CanvasRunNode
from app.schemas.canvas_checks import CanvasJointContent
from app.services.generation_canvas.checks import CanvasChecks
from app.services.generation_canvas.errors import diagnostic


async def issue_context(db, canvas, issue, context):
    row = await db.get(CanvasCheckReport, issue.report_id)
    invalid = diagnostic('CHECK_ISSUE_UNAVAILABLE', '请选定原问题对应的生成卡', issue.model_dump(), blocks=['check'])
    if (not row or row.canvas_id != canvas.id or context.revision != canvas.revision
            or context.scope != 'selection' or len(context.target_card_ids) != 1):
        raise invalid
    report, = await CanvasChecks(db, canvas.project_id).read_reports([row])
    result = next((item for item in report.results if item.item_id == issue.item_id), None)
    item = next((item for item in report.items if item.id == issue.item_id), None)
    target = context.target_card_ids[0]
    targets = {report.basis.target_card_id}
    products = [report.product] if report.product else []
    if report.joint_products and item:
        index = report.items.index(item)
        products = [p for p in report.joint_products[index:index + 2] if not isinstance(p, CanvasJointContent)]
        targets = {p.source.card_id for p in products}
    if report.materials:
        targets = {entry.source.card_id for entry in report.materials if entry.result_set_id}
    if not item or not result or result.outcome == 'conforming' or target not in targets:
        raise invalid
    # 仅对照所选卡的原稿正文，不带入上游引用展开、执行配置或其他卡的输入。
    versions = {p.result_set_id for p in report.materials or products if p.source.card_id == target and p.result_set_id}
    originals = []
    if versions:
        rows = await db.execute(select(CanvasRunNode, CanvasRun.revision).join(CanvasRun).where(
            CanvasRun.canvas_id == canvas.id, CanvasRunNode.canvas_id == canvas.id,
            CanvasRunNode.card_id == target, CanvasRunNode.result_set_id.in_(versions)))
        for node, revision in rows:
            prompt = (node.basis.get('card') or {}).get('prompt') or {}
            originals.append({'revision': revision, 'result_set_id': node.result_set_id,
                              'text': [part['text'] for part in prompt.get('segments', []) if part.get('kind') == 'text']})
    return {**issue.model_dump(), 'original_prompts': originals, 'target_id': target, 'requirement': item.requirement,
            'finding': result.model_dump(mode='json'),
            'materials': [row.model_dump(mode='json', include={'token', 'source', 'result_set_id'}) for row in report.materials]}
