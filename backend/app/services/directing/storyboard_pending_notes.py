"""Move undecided content verbatim only after checking its narrative dependencies."""

from copy import deepcopy
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, Field

from app.core.contracts.directing.storyboard_interaction import StoryboardQuestion
from app.services.directing.storyboard_replan import approved_draft_revision
from app.services.directing.errors import DirectingOutputError
from app.services.directing.storyboard_draft_findings import draft_findings
from app.services.directing.storyboard_review import invoke_storyboard_json


class PendingAssessment(BaseModel):
    """Read-only interpretation of one existing field and its dependencies."""

    index: int = Field(ge=0)
    kind: Literal['open', 'assertion']
    assertions: list[int]


class PendingReport(BaseModel):
    assessments: list[PendingAssessment]


def _at(draft, path):
    for key in path:
        draft = draft[key]
    return draft


def _fields(value, path=()):
    if isinstance(value, dict):
        if value.get('state') in ('fact', 'proposal', 'undecided', 'absent', 'not_applicable') and value.get('text'):
            yield path, value
        else:
            for key, child in value.items():
                yield from _fields(child, (*path, key))
    elif isinstance(value, list):
        for index, child in enumerate(value):
            yield from _fields(child, (*path, index))


def _migrate(note):
    reason = '\n'.join(filter(None, (note.get('reason'), note['text'])))
    if len(reason) > 1000:
        raise DirectingOutputError('待定说明超过字段容量，无法完整保留原文。')
    note.update(state='undecided', text='', reason=reason)


def pending_paths(saved, args):
    return [finding.path for finding in draft_findings(saved['draft'], args['objects'], args['script_text'])
            if finding.kind == 'pending_text' and _at(saved['draft'], finding.path)['state'] == 'undecided']


def inspect_pending_notes(harness, args):
    """The model only identifies semantic dependencies; the service owns every edit."""
    draft, paths = args['draft'], args['paths']
    fields = list(_fields(draft))
    inputs = {'pending_notes': [list(path) for path in paths], 'script_text': args['script_text'],
              'source_explanations': args['source_explanations'], 'shooting_notes': args['shooting_notes'],
              'storyboard': draft, 'field_index': [list(path) for path, _ in fields]}
    instruction = (
        '依据场次原文及已有拍摄解释和说明，逐项核对 pending_notes，在 assessments 中每项返回其零基 index。纯疑问或原文留白说明用 open；'
        '正文夹带任何缺乏依据的剧情断言、或其含义无法核实，用 assertion。逐镜核对后续设计是否依赖该待定事项，'
        'assertions 列出所有把答案写成无原文依据的剧情断言的字段，在 field_index 中的零基索引。'
        '即使断言标作拍摄提议也要检查。禁止改写设计或把不明断言当成疑问。')
    report = invoke_storyboard_json(harness, inputs, PendingReport, instruction, '待定说明及其剧情依赖尚无法核实。')
    if sorted(row.index for row in report.assessments) != list(range(len(paths))):
        raise DirectingOutputError('待定说明核对不完整，已保留草案。')
    updated = deepcopy(draft)
    details = []
    conflicts = []
    for row in report.assessments:
        path = paths[row.index]
        if row.kind != 'open' or row.assertions:
            if any(i < 0 or i >= len(fields) for i in row.assertions):
                raise DirectingOutputError('待定说明的依赖位置无法核实。')
            dependencies = [fields[i][0] for i in dict.fromkeys(row.assertions)]
            if any(target[0] != 'shots' or (path[0] == 'shots' and target[1] <= path[1])
                   or target in paths or _at(draft, target)['state'] not in ('fact', 'proposal')
                   or (_at(draft, target)['state'] == 'fact' and _at(draft, target)['text'] in args['script_text'])
                   for target in dependencies):
                raise DirectingOutputError('待定内容与后续断言的依据无法核实，已保留草案。')
            conflicts.append({'path': list(path), 'dependencies': [list(target) for target in dependencies]})
        else:
            _migrate(_at(updated, path))
            label = f'镜头 {path[1]+1:02d}' if path[0] == 'shots' else '全场共享设计'
            details.append(f'{label} 的原有疑问已完整移入待定说明。')
    return updated, details, conflicts


def _location(path):
    return f'镜头 {path[1]+1:02d}' if path[0] == 'shots' else '全场共享设计'


def _pending_card(draft, conflict, revision):
    paths = [conflict['path'], *conflict['dependencies']]
    excerpts = [f'{_location(path)}写有“{_at(draft, path)["text"]}”' for path in paths]
    ids = list(dict.fromkeys(draft['shots'][p[1]]['id'] for p in paths if p[0] == 'shots'))
    path = paths[0]
    source = f'依据原文“{draft["shots"][path[1]]["excerpt"]}”，' if path[0] == 'shots' else ''
    suggestion = '把上述内容原样保存在待定说明中，镜头保持开放，等待创作者确定结果。'
    return StoryboardQuestion(id=uuid4().hex, draft_revision=revision,
        question=source + excerpts[0] + '，需要确认如何表现尚未确定的剧情。',
        impact='；'.join(excerpts), suggestion=suggestion, shot_ids=ids)


class PendingOpinion(BaseModel):
    choice: Literal['open', 'keep_later', 'unclear']


def _apply_answer(harness, answer, card, draft, conflict):
    action = answer['action']
    if action == 'reject':
        raise DirectingOutputError('已拒绝将所列剧情保留为待定，请明确后续镜头应如何表达。')
    decision = 'open'
    if action == 'opinion':
        decision = invoke_storyboard_json(harness, {'pending_card': card.model_dump(), 'opinion': answer['opinion']},
            PendingOpinion, '仅解释该意见，明确同意保持开放用 open，明确要求采用卡中已列出的后续断言为拍摄提议用 keep_later。'
            '含糊、超出范围、要求另写内容、或只同意部分字段用 unclear。', '无法核实剧情处理意见。').choice
    if decision == 'unclear' or (decision == 'keep_later' and not conflict['dependencies']):
        raise DirectingOutputError('当前意见尚未明确所列镜头应采用的表达，已保留草案。')
    _migrate(_at(draft, conflict['path']))
    for target in conflict['dependencies']:
        note = _at(draft, target)
        if decision == 'open':
            _migrate(note)
        else:
            note['state'] = 'proposal'


def prepare_pending_notes(harness, inputs):
    """Bind the selected narrative decision to the exact draft and preserve prior work."""
    saved, paths, state = inputs['saved'], inputs['paths'], inputs['state']
    revision = approved_draft_revision({'review_draft': saved['draft']})
    if saved.get('pending_note_revision') == revision:
        draft, details = deepcopy(saved['draft']), []
        conflicts = saved['pending_note_conflicts']
    else:
        draft, details, conflicts = inspect_pending_notes(harness, {
            'draft': saved['draft'], 'paths': paths, 'script_text': inputs['script_text'],
            'source_explanations': inputs['source_explanations'], 'shooting_notes': inputs['shooting_notes']})
    saved = {**saved, 'draft': draft, 'grounded_repair_details': [*saved.get('grounded_repair_details', []), *details]}
    resume = state.get('resume') or {}
    for index, conflict in enumerate(conflicts):
        revision = approved_draft_revision({'review_draft': draft})
        scope = 'structure:pending-note:' + '/'.join(map(str, conflict['path']))
        card = _pending_card(draft, conflict, revision)
        # Build the proposed edit on a copy before offering it; a full reason field can block migration.
        for path in [conflict['path'], *conflict['dependencies']]:
            _migrate(_at(draft, path).copy())
        if resume.get('scope') != scope:
            saved.update(pending_note_revision=revision, pending_note_conflicts=conflicts[index:])
            return saved, {'question': card.model_dump(mode='json'), 'scope': scope}
        if resume['question']['draft_revision'] != revision:
            raise DirectingOutputError('分镜草案依据已变更，请重新核对待定内容。')
        _apply_answer(harness, resume['answer'], card, draft, conflict)
        saved['grounded_repair_details'].append(f'已按本次答复处理{_location(conflict["path"])} 及相关剧情，并复查。')
    saved.pop('pending_note_revision', None)
    saved.pop('pending_note_conflicts', None)
    return saved, None
