"""创作者对本章关系的判断与自动证据分开保存。"""
from copy import deepcopy

from fastapi import HTTPException

from app.services.chapters.source_lookup import summarize


def apply_relation_decisions(update, chapter=None):
    """持锁后比对整组原判，分期以原文已有时段为限。保留原判不能解除待复核。"""
    changes = update.pop('relation_decisions', None)
    if not changes:
        return
    text = update.get('raw_text', chapter.raw_text if chapter else '')
    state = deepcopy(update.get('understanding', chapter.understanding if chapter else None))
    state = summarize(state, text) or {}
    decisions = list(update.get('manual_decisions', chapter.manual_decisions if chapter else None) or [])
    for change in changes:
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
        for row in group:
            row['decision'] = decision
            if action not in ('确认当前判断', '分期保留'):
                row['pending_review'] = True
    update.update(understanding=state, manual_decisions=decisions)
