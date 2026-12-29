"""文件历史影响按原件身份核对，不能用可见清单代替删除前的完整检查。"""

from sqlalchemy import select

from app.models.generation_canvas import GenerationCanvas


def material_notes(document: dict) -> dict[str, str]:
    """只取正式保存的素材备注，不含临时导出说明和画布文本卡。"""
    notes = document.get("material_notes")
    if not isinstance(notes, dict):
        return {}
    return {key: value for key, value in notes.items() if isinstance(value, str) and value.strip()}


async def has_material_note(db, file_id: str) -> bool:
    """登记删除前也检查未向操作者展示的画布。仅返回阻止信号。"""
    value = GenerationCanvas.document["material_notes"][file_id].as_string()
    return any(not isinstance(note, str) or note.strip() for note in await db.scalars(select(value).where(value.is_not(None))))
