"""冻结正式分析的授权区间，局部结果只替换相应自动判断。"""
from fastapi import HTTPException

from app.schemas.studio.projects import ChapterRead


def automatic_classification(row):
    """仅未被人工接管的自动分类可在再分析时替换。"""
    identifier = row.get('id')
    return isinstance(identifier, str) and identifier.startswith('auto-')


def covered(row, spans):
    """仅完整包含的引文可以参与本轮判断。"""
    return any(a <= row['start'] and row['end'] <= b for a, b in spans)


def authorize(chapter, body):
    """校验用户看到的基线，禁止空范围回退为全章。"""
    if body.scope == 'first' and not body.spans:
        return []
    if body.basis_version != ChapterRead.model_validate(chapter).basis_version:
        raise HTTPException(409, '请重新核对章节与分析范围')
    spans = authorized_ranges(chapter, body)
    if body.scope == 'identity':
        state = chapter.understanding or {}
        verify_identity_positions(chapter.raw_text, state.get('identities', []), state, body)
    return spans


def verify_identity_positions(text, identities, state, body):
    """界面仅提交所列位置，用归并前的引文反查唯一身份，不能按同名扩展。"""
    positions = {}

    def valid(row):
        return (not row.get('needs_review') and 0 <= row['start'] < row['end'] <= len(text)
                and text[row['start']:row['end']] == row.get('excerpt', row.get('quote')))

    def include(key, row, *support):
        if key and valid(row):
            positions.setdefault(key, set()).update(
                (item['start'], item['end']) for item in (row, *support) if valid(item))

    for person in [*identities, *state.get('identity_reading', {}).get('identities', [])]:
        if valid(person):
            include(person['id'], person, *person.get('aliases', []), *person.get('evidence', []))
            for ref in person.get('references', []):
                include(person['id'], ref, *ref.get('evidence', []))
    for row in state.get('mentions', []):
        for owner in (row.get('identity_id'), row.get('target')):
            include(owner, row, *row.get('clues', []))
    for row in state.get('source_mentions', []):
        for candidate in row.get('candidates', []):
            include(candidate['target'], row, candidate['evidence'])
    for ref in state.get('references', []):
        for owner in ref.get('targets') or []:
            include(owner, ref, *ref.get('evidence', []))
    selected = {(span.start, span.end) for span in body.spans}
    if sum(selected <= linked for linked in positions.values()) != 1:
        raise HTTPException(422, '关联位置失效或无法确定唯一身份，请重新选择依据；跨范围重判需另行授权全文身份分析')


def authorized_ranges(chapter, body):
    """草稿直接冻结提交正文，正式稿在调用前另核对保存版本。"""
    if body.scope == 'first' and not body.spans:
        return []
    if body.scope in ('full', 'classification', 'identity_reading', 'references', 'story_facts', 'outline') and not body.spans:
        return [[0, len(chapter.raw_text)]]
    if body.scope == 'identity' and not body.spans:
        raise HTTPException(422, '缺少身份关联位置，请选择有效依据；全文身份分析需另行授权')
    if body.scope == 'outline':
        raise HTTPException(422, '片段不能生成全章大纲，请使用全章范围')
    if body.scope in ('first', 'full', 'classification', 'identity_reading', 'story_facts') or not body.spans:
        raise HTTPException(422, '请选择分析范围')
    spans = []
    for span in sorted(body.spans, key=lambda s: s.start):
        if span.end > len(chapter.raw_text) or not chapter.raw_text[span.start:span.end].strip():
            raise HTTPException(422, '分析范围无效')
        if spans and spans[-1][1] >= span.start:
            spans[-1][1] = max(spans[-1][1], span.end)
        else:
            spans.append([span.start, span.end])
    if body.scope == 'update':
        spans = list(gaps(chapter.raw_text, chapter.source_classifications, spans))
        if not spans:
            raise HTTPException(409, '选定范围已完成分析')
    return spans


def gaps(text, rows, spans):
    """跳过仍有效的已覆盖片段。"""
    valid = sorted((r['start'], r['end']) for r in rows if not r.get('needs_review')
                   and not r.get('question') and text[r['start']:r['end']] == r['excerpt'])
    for start, end in spans:
        for left, right in [*valid, (end, end)]:
            if start >= end:
                break
            stop = min(left, end)
            if start < stop and text[start:stop].strip():
                yield [start, stop]
            start = max(start, right)


def restrict(inputs):
    """屏蔽范围外正文和附属资料，保留原坐标及全章解释。"""
    spans = inputs.authorized
    if spans == [[0, len(inputs.raw_text)]]:
        return inputs
    text = [' '] * len(inputs.raw_text)
    for a, b in spans:
        text[a:b] = inputs.raw_text[a:b]
    return inputs.model_copy(update=dict(
        raw_text=''.join(text), decisions=[], prior={},
        explanations=[r for r in inputs.explanations if r.get('start') is None or covered(r, spans)],
        classifications=[r for r in inputs.classifications if covered(r, spans)]))


def retain(rows, spans, text):
    """保留人工分类和区间外自动分类，选区截断处按原文分开。"""
    for row in rows:
        if not automatic_classification(row):
            yield row
            continue
        start, end = row['start'], row['end']
        if not any(a < end and start < b for a, b in spans):
            yield row
            continue
        for left, right in [*spans, (end, end)]:
            if start >= end:
                break
            stop = min(left, end)
            # 不能把跨界旧引文的失效部分换成新正文，误报为已覆盖。
            if (start < stop and not row.get('needs_review') and text[start:stop].strip()
                    and text[start:stop] == row['excerpt'][start - row['start']:stop - row['start']]):
                yield dict(row, id=f'auto-{start}-{stop}', start=start, end=stop, excerpt=text[start:stop])
            start = max(start, right)


def withdrawal_conflict(state, reading):
    """采用时再检查已确认身份和角色、提及、指代依赖，防止悬空引用。"""
    removed = {row['id'] for row in reading.get('withdrawn', [])}
    if not removed:
        return False
    protected = set(state.get('story_roles', {}))
    for item in state.get('confirmations', []):
        protected.add(item.get('owner'))
        protected.update(item.get('candidates', []))
    for row in state.get('source_mentions', []):
        protected.update(candidate['target'] for candidate in row['candidates'])
    for owner in [state, *state.get('identities', [])]:
        for ref in owner.get('references', []):
            for key in ('targets', 'excluded', 'candidates'):
                protected.update(ref.get(key) or [])
    return bool(removed & protected)
