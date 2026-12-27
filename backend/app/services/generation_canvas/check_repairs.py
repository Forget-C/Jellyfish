"""从历史报告提取用户指定的问题，供画布助手只读使用。"""
from app.models.generation_canvas import CanvasCheckReport
from app.schemas.canvas_checks import CanvasJointContent
from app.services.generation_canvas.checks import CanvasChecks
from app.services.generation_canvas.errors import diagnostic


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
