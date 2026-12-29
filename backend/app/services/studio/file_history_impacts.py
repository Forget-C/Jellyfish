"""文件历史影响按原件身份核对，不能用可见清单代替删除前的完整检查。"""

from sqlalchemy import or_, select

from app.models.generation_canvas import CanvasCheckReport, GenerationCanvas
from app.schemas.studio.files import FileReportImpact


def material_notes(document: dict) -> dict[str, str]:
    """只取正式保存的素材备注，不含临时导出说明和画布文本卡。"""
    notes = document.get("material_notes")
    if not isinstance(notes, dict):
        return {}
    return {key: value for key, value in notes.items() if isinstance(value, str) and value.strip()}


def _report_material(db, file_id):
    """仅匹配本轮送验材料，不搜索说明文字、生成上下文或前次复核引用。"""
    from app.services.studio.resource_references import saved_reference_matches

    report = CanvasCheckReport.report
    return or_(
        report["content"]["file_id"].as_string() == file_id,
        report["product"]["file_id"].as_string() == file_id,
        *(saved_reference_matches(db, CanvasCheckReport, {"file_id": file_id}, column=report[key])
          for key in ("materials", "joint_products")),
    )


async def report_impacts(db, file_id, canvases):
    """复用已核实的画布范围，未获准或来源不明时不返回任何对应报告信息。"""
    rows = select(CanvasCheckReport.id, CanvasCheckReport.canvas_id, CanvasCheckReport.check_card_id).where(
        _report_material(db, file_id),
    ).order_by(CanvasCheckReport.created_at.desc(), CanvasCheckReport.id)
    impacts = []
    hidden = False
    for report_id, canvas_id, card_id in await db.execute(rows):
        canvas = canvases.get(canvas_id)
        if canvas is None:
            hidden = True
            continue
        impacts.append(FileReportImpact(
            report_id=report_id, canvas_id=canvas_id, project_id=canvas.project_id,
            check_card_id=card_id if canvas.card_types.get(card_id) == "review.check" else None,
        ))
    return impacts, hidden


async def has_history_impact(db, file_id: str, confirmed=None) -> bool:
    """登记删除前也检查未向操作者展示的画布。仅返回阻止信号。"""
    if confirmed and confirmed.id != file_id:
        return True
    reports = await db.execute(select(CanvasCheckReport.id, CanvasCheckReport.canvas_id).where(_report_material(db, file_id)))
    expected_reports = {(item.report_id, item.canvas_id) for item in confirmed.report_impacts} if confirmed else set()
    if set(reports) != expected_reports:
        return True
    value = GenerationCanvas.document["material_notes"][file_id].as_string()
    expected = confirmed.material_notes if confirmed else {}
    notes = {}
    for canvas_id, note in await db.execute(select(GenerationCanvas.id, value).where(value.is_not(None))):
        if not isinstance(note, str):
            return True
        if note.strip():
            notes[canvas_id] = note
    return notes != expected



async def directory_reports(db, scopes, visible):
    """分页前一次读取送验材料。画布可见性须按每件文件的归属分别核实。"""
    report = CanvasCheckReport.report
    rows = select(CanvasCheckReport.canvas_id, report["content"], report["product"],
                  report["materials"], report["joint_products"])
    history, hidden = set(), set()
    for canvas_id, content, product, materials, joint in await db.execute(rows):
        canvas = visible.get(canvas_id)
        entries = [content, product]
        for group in (materials, joint):
            entries.extend(group if isinstance(group, list) else [group])
        for entry in entries:
            key = entry.get("file_id") if isinstance(entry, dict) else None
            if not isinstance(key, str) or key not in scopes:
                continue
            if not canvas or (canvas.project_id and canvas.project_id not in scopes[key]):
                hidden.add(key)
            else:
                history.add(key)
    return history, hidden
