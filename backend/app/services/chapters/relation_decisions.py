"""创作者对本章事实的判断与自动证据分开保存。"""
from copy import deepcopy

from fastapi import HTTPException

from app.services.chapters.source_lookup import summarize


def _event_decision(state, original, change, decisions):
    """同一事件可分别处理陈述、接收与认知。各项都以提交前的完整事件为准。"""
    subject = change['subject']
    basis = change['evidence'][0]
    indexes = [i for i, row in enumerate(original) if row == basis]
    if len(indexes) != 1 or len(change['evidence']) != 1:
        raise HTTPException(409, '事件或依据已变化，请重新核对')
    if (basis.get('needs_review') or any(person.get('needs_review') for person in basis.get('participants', []))
            or (subject != 'event' and not basis.get(subject))):
        raise HTTPException(409, '事件或依据已变化，请重新核对')
    if change['action'] in ('分期保留', '补充适用限制', '核实不存在并移除'):
        raise HTTPException(422, '此处理方式仅适用于关系')
    judgments = state['events'][indexes[0]].setdefault('judgments', {})
    if subject in judgments:
        raise HTTPException(409, '该判断已有决定，请重新核对')
    decision = dict(action=change['action'], reason=change['reason'].strip())
    decisions.append(dict(decision, kind='chapter_event', subject=subject, evidence=change['evidence']))
    judgments[subject] = dict(decision, pending_review=decision['action'] != '确认当前判断')


def apply_relation_decisions(update, chapter=None):
    """持锁后比对整组原判，分期以原文已有时段为限。保留原判不能解除待复核。"""
    changes = update.pop('relation_decisions', None)
    if not changes:
        return
    text = update.get('raw_text', chapter.raw_text if chapter else '')
    state = deepcopy(update.get('understanding', chapter.understanding if chapter else None))
    state = summarize(state, text) or {}
    decisions = list(update.get('manual_decisions', chapter.manual_decisions if chapter else None) or [])
    original = deepcopy(state.get('events', []))
    for change in changes:
        if change.get('subject', 'relation') != 'relation':
            _event_decision(state, original, change, decisions)
            continue
        basis = change['evidence'][0]
        fields = ('code', 'source', 'target', 'scope', 'restriction', 'qualifiers', 'period', 'basis',
                  'pending_review', 'review_reason')
        group = [row for row in state.get('relations', []) if not row.get('needs_review')
                 and all(row.get(key) == basis.get(key) for key in fields)]
        if group != change['evidence'] or any(row.get('decision') for row in group):
            raise HTTPException(409, '关系、依据或决定已变化，请重新核对')
        action = change['action']
        if action == '分期保留' and not basis.get('period'):
            raise HTTPException(422, '请先核对关系的适用时期')
        decision = dict(action=action, reason=change['reason'].strip())
        decisions.append(dict(decision, kind='chapter_relation', evidence=deepcopy(group)))
        if action == '核实不存在并移除':
            # 仅创作者逐组核实并正式保存后移除，人工记录仍保留完整原判和出处。
            state['relations'] = [row for row in state['relations'] if row not in group]
            continue
        for row in group:
            row['decision'] = decision
            # 人工限制只收窄用途，不修改原文依据和既有冲突。
            if action not in ('确认当前判断', '分期保留', '补充适用限制'):
                row['pending_review'] = True
    update.update(understanding=state, manual_decisions=decisions)


def _support_context(row, notes, classifications):
    """只比较覆盖本组的解释和分类含义，不依赖自动转人工时可能变化的分类编号。"""
    origins = [row, *row.get('joint_sources', []), *row.get('event_links', [])]

    def relevant(item):
        return item.get('start') is None or any(
            item['start'] < ref['start'] + len(ref['excerpt']) and ref['start'] < item['end']
            for ref in origins)

    uses = [(item['category'], item.get('scope'), item.get('question'), '剧情事实' in item.get('exclude', []))
            for item in classifications if relevant(item) and not item.get('needs_review')]
    return [note for note in notes if relevant(note)], uses


def review_support(state, chapter, candidate, classifications):
    """只解除由依据变化导致的暂停。原判、决定、正文和适用范围必须仍与暂停前一致。"""
    from app.services.chapters.explanations import explanation_digest, storyboard_explanations, source_version
    from app.services.chapters.independent_relations import review_ownership

    before, after = map(storyboard_explanations, (chapter, candidate))
    previous = chapter.source_classifications or []
    if before == after and classifications == previous:
        return state
    rows = []
    version = source_version(chapter.raw_text)
    # relocate 只投影位置，不会重排关系。旧依据必须按投影前的原坐标核对。
    original = chapter.understanding['relations']
    for source, row in zip(original, state['relations'], strict=True):
        prior = row.get('support_basis')
        if row.get('needs_review') and not prior:
            rows.append(row)
            continue
        old = _support_context(source, before, previous)
        new = _support_context(row, after, classifications)
        if old == new:
            rows.append(row)
            continue
        clean = {k: v for k, v in row.items() if k not in ('needs_review', 'support_basis', 'support_issue')}
        if (prior and chapter.raw_text == candidate.raw_text
                and prior == explanation_digest([version, clean, new])):
            # 保存末尾 summarize 会再次检查原文、用途、端点与事件。
            review_ownership([clean], state.get('events', []))
            rows.append(clean)
        else:
            basis = prior or explanation_digest([version, clean, old])
            issue = '原意解释已变化' if old[0] != new[0] else '用途分类已变化'
            rows.append(dict(row, needs_review=True, support_basis=basis, support_issue=issue))
    return dict(state, relations=rows)
