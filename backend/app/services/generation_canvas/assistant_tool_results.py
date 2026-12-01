"""Structured receipts for canvas tools with potentially large evidence."""
import json

from app.services.chat.tool_results import present_tool_result, tool_result_fits
from app.services.generation_canvas.model_adapter import PREVIEW_TOOL


PROJECTED_CANVAS_TOOLS = {PREVIEW_TOOL, 'inspect_canvas_inputs', 'delegate_canvas_tasks'}


def canvas_tool_receipt(name, content, reference, max_input_tokens):
    """Use a private copy only when a result cannot be rebuilt from existing business records."""
    if tool_result_fits(content, max_input_tokens):
        return {'name': name, 'content': content}
    result = json.loads(content)
    summary = {'summarized': True, 'read_reference': reference, 'status': 'success'}
    if name == 'delegate_canvas_tasks':
        source = {'subtask_ids': [task['id'] for task in result]}
        summary['subtasks'] = [
            {key: task[key] for key in ('id', 'role', 'status')} for task in result
        ]
    else:
        source = {'original': content}
        if name == PREVIEW_TOOL:
            summary.update(preview_id=result['preview_id'], version=result['version'])
        else:
            summary.update(card_id=result['card_id'], revision=result['revision'], can_run=result['can_run'])

    shown = present_tool_result(
        content, max_input_tokens=max_input_tokens,
        summarize=lambda: json.dumps({**summary, **_summary_details(name, result)}, ensure_ascii=False),
        fallback=lambda: json.dumps({**summary, 'details_unavailable': True}, ensure_ascii=False),
    )
    return {'name': name, 'content': shown, **source}


def _summary_details(name, result):
    if name == 'delegate_canvas_tasks':
        return {'subtasks': [
            {'id': task['id'], 'role': task['role'], 'status': task['status'],
             'card_ids': task['card_ids'], 'result_preview': task['result'][:120]}
            for task in result
        ]}
    if name == PREVIEW_TOOL:
        proposal = result['proposal'] or {}
        return {
            'groups': [
                {'id': group['id'], 'state': group['state'], 'card_ids': group['review_cards']}
                for group in proposal.get('groups') or ()
            ],
            'issue_count': len(result['issues']),
            'issues': [{**issue, 'message': issue['message'][:120]} for issue in result['issues'][:5]],
            'preview_attempts': result['preview_attempts'],
        }
    return {
        'text_preview': result['text'][:120],
        'media_count': len(result['media']), 'source_count': len(result['used']),
        'diagnostic_count': len(result['diagnostics']),
        'diagnostic_codes': [item['code'] for item in result['diagnostics'][:10]],
    }


def pending_canvas_subtasks(pending):
    """Use the same stored specialist results when archiving an incomplete turn."""
    return [receipt['result'] for receipt in pending.get('delegations', {}).values()] or None
