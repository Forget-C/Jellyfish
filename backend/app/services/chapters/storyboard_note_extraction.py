"""将模型的局部编号还原为同一份分镜草稿的说明出处与场次范围。"""
from app.services.chapters.storyboard_context import DraftShootingNote


def extracted_notes(task_id, suggestions, raw_text, sources, scenes):
    """只有可逐字核实的明确要求可直接生效。无出处、无效范围和制作版本不进入解释。"""
    result = []
    for index, item in enumerate(suggestions):
        if any(number < 1 or number > len(sources) for number in item.source_numbers):
            continue
        linked = [sources[number - 1] for number in dict.fromkeys(item.source_numbers)]
        if any(note.category == 'production' for note in linked):
            continue
        ids = None
        if item.scene_numbers != 'chapter':
            if not item.scene_numbers or any(number < 1 or number > len(scenes) for number in item.scene_numbers):
                continue
            ids = [scenes[number - 1].id for number in dict.fromkeys(item.scene_numbers)]
        explicit = (item.kind == 'explicit'
                    and not any(note.needs_review or note.category == 'pending' for note in linked)
                    and any(item.text in raw_text[note.span.start:note.span.end] for note in linked))
        result.append(DraftShootingNote(
            id=f'{task_id}:explain:{index}', text=item.text, source='check', explicit=explicit,
            scene_ids=ids, source_note_ids=[note.id for note in linked], choice='adopt' if explicit else 'review'))
    return result
