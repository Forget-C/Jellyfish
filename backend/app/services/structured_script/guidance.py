"""剧本建议的章内绑定与授权。"""
from fastapi import HTTPException


def validate_guidance(chapter, update):
    """既有失效建议留待核对。新绑定必须能在同一保存稿内定位。"""
    text = update.get('raw_text', chapter.raw_text)
    scenes = (update.get('structured_script') or chapter.structured_script or {}).get('scenes', [])
    targets = {'scene': {s['id'] for s in scenes}, 'item': {i['id'] for s in scenes for i in s['items']}}
    existing = chapter.script_guidance or []
    rows = [dict(item) for item in update.get('script_guidance', existing) or []]
    for row in rows:
        if row['scope'] == 'selection':
            _bind_selection(row, existing, chapter.raw_text, text)
        elif row not in existing and row['scope'] in targets and row['target'] not in targets[row['scope']]:
            raise HTTPException(422, '请重新指定剧本建议范围')
    update['script_guidance'] = rows or None


def _bind_selection(row, existing, previous, text):
    """仅移动两稿均唯一的原选段。暂停后即使文字恢复也要主动重选。"""
    excerpt = row['excerpt']
    start = row.get('start')
    if any(item.get('excerpt') == excerpt and item.get('start') == start for item in existing):
        if previous != text and start is not None:
            found = text.find(excerpt)
            unique = previous.find(excerpt) == previous.rfind(excerpt) == start
            row['start'] = found if unique and found >= 0 and text.rfind(excerpt) == found else None
        return
    if start is None or not text.startswith(excerpt, start):
        raise HTTPException(422, '请重新指定剧本建议范围')


def _ranges(chapter, row):
    if row['scope'] == 'selection':
        start, excerpt = row.get('start'), row['excerpt']
        return [[start, start + len(excerpt)]] if start is not None and chapter.raw_text.startswith(excerpt, start) else []
    script = chapter.structured_script or {}
    if script.get('source_text') != chapter.raw_text:
        return []
    targets = {row['target']}
    if row['scope'] == 'scene':
        for scene in script['scenes']:
            if scene['id'] in targets:
                targets.update(item['id'] for item in scene['items'])
    links = (script.get('conversion') or {}).get('links', [])
    return [[link['start'], link['end']] for link in links if link['target'] in targets]


def authorized_guidance(chapter, span):
    """任务受理时按正式映射取范围，人工新增且没有出处的项不能外推到原文。"""
    start, end = span
    for row in chapter.script_guidance or []:
        if row['scope'] == 'chapter':
            yield dict(scope='chapter', text=row['text'])
            continue
        spans = [pair for pair in _ranges(chapter, row) if start <= pair[0] < pair[1] <= end]
        if spans:
            yield dict(scope=row['scope'], text=row['text'], spans=spans)


def conversion_guidance(inputs):
    """长场再次按批次过滤，技术重试直接沿用任务输入。"""
    start, end = inputs.authorized[0]
    for row in inputs.script_guidance:
        if row['scope'] == 'chapter':
            yield row
        else:
            spans = [pair for pair in row['spans'] if start <= pair[0] < pair[1] <= end]
            if spans:
                yield dict(row, spans=spans)
    if inputs.suggestion.strip():
        yield dict(scope='once', text=inputs.suggestion)
