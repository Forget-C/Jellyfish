"""Model-facing summaries and exact, bounded fragments of storyboard evidence."""

import json
from collections.abc import Callable

from pydantic import BaseModel

from app.core.contracts.directing.scene_storyboard import StoryboardReviewReport
from app.services.chat.tool_results import present_tool_result, tool_result_fits, tool_result_token_limit


class StoryboardReadReference(BaseModel):
    """Identify one task's issue evidence or repair receipt on its exact draft."""

    task_id: str
    draft_revision: str
    issue: int | None = None
    evidence_revision: str


def present_storyboard_result(payload: dict, reference: Callable[[], StoryboardReadReference],
                              max_input_tokens: int | None) -> str:
    """Keep diagnostics and reread identity when the tool result is too large."""
    summarize = _issue_summary if 'issue' in payload else _repair_summary
    return present_tool_result(
        json.dumps(payload, ensure_ascii=False), max_input_tokens=max_input_tokens,
        summarize=lambda: json.dumps(summarize(payload, reference()), ensure_ascii=False),
        fallback=lambda: json.dumps(summarize(payload, reference(), details=False), ensure_ascii=False),
    )


def _issue_summary(payload, reference, *, details=True):
    issue = payload['issue']
    summary = {'status': 'available', 'summarized': True, 'read_reference': reference.model_dump(),
               'issue': {'kind': issue['kind'], 'shot_ids': issue['shot_ids'] if details else issue['shot_ids'][:5],
                         'requirements': issue['requirements'][:240], 'suggestion': issue['suggestion'][:240]}}
    if not details:
        return {**summary, 'shot_count': len(issue['shot_ids']), 'details_unavailable': True}
    basis = payload['basis']
    script_text = basis['script_text']
    return {**summary,
            'basis': {'script_text': script_text[:320], 'script_text_truncated': len(script_text) > 320,
                      'source_start': basis.get('source_start')},
            'shots': [{'id': shot['id'], 'excerpt': shot.get('excerpt', '')[:120]} for shot in payload['shots']],
            'production_count': len(payload['production']),
            'production_conflicts': [{'shot_id': item['shot_id'], 'requirements': item.get('requirements', '')[:120]}
                                     for item in payload['production_conflicts']]}


def _repair_summary(payload, reference, *, details=True):
    review = StoryboardReviewReport.model_validate(payload['review'])
    repair = payload['repair'] or {}
    changes = repair.get('changes', [])
    summary = {'summarized': True, 'read_reference': reference.model_dump(),
               'review': {'state': review.state, 'issue_count': len(review.issues)},
               'repair': {'status': repair.get('status', 'unavailable'), 'reason': repair.get('reason', '')[:240],
                          'change_count': len(changes)}}
    if not details:
        return {**summary, 'details_unavailable': True}
    summary['review']['issues'] = [{'kind': issue.kind, 'shot_ids': issue.shot_ids,
                                    'requirements': issue.requirements[:160]} for issue in review.issues[:5]]
    summary['repair']['changes'] = [{key: item[key] for key in ('shot_id', 'field_id') if key in item}
                                    for item in changes[:10]]
    return summary


def read_storyboard_fragment(value, reference: StoryboardReadReference, section: str, offset: int,
                             max_input_tokens: int | None) -> str:
    """Page canonical JSON so a reference can recover the full original evidence."""
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True)

    def encode(end):
        return json.dumps({'status': 'available', 'section': section, 'offset': offset, 'content': raw[offset:end],
                           'next_offset': end if end < len(raw) else None, 'read_reference': reference.model_dump()},
                          ensure_ascii=False)

    if offset >= len(raw):
        return encode(len(raw))
    low, high = offset + 1, min(len(raw), offset + tool_result_token_limit(max_input_tokens) * 2)
    best = None
    while low <= high:
        end = (low + high) // 2
        fragment = encode(end)
        if tool_result_fits(fragment, max_input_tokens):
            best, low = fragment, end + 1
        else:
            high = end - 1
    return best or json.dumps({'status': 'context_limited', 'section': section, 'offset': offset}, ensure_ascii=False)
