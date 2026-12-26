"""将已核实且落在当前剧本内容中的事实固定一次，未决问题独立保留。"""
from app.core.contracts.source_analysis import LocatedEvent
from app.services.chapters.fact_coverage import delivery_questions
from app.services.chapters.fact_references import fact_source
from app.services.chapters.outline import outline_facts


def _delivery_gaps(inputs, events, relations):
    """查漏回执不随章节保存。复用原交接核对，只提示缺失判断，不补写关系。"""
    manual = {row['id'] for row in inputs.identities}
    automatic = [row for row in inputs.prior.get('identity_reading', []) if row['id'] not in manual]
    context = inputs.model_copy(update={'identities': [*inputs.identities, *automatic]})
    for event in events:
        if not any(p['role'] == '被递交物' for p in event['participants']):
            continue
        if not all('identity_id' in p for p in event['participants']):
            continue
        located = LocatedEvent.model_validate(event, extra='ignore')
        for gap in delivery_questions(context, event, [located], relations):
            if gap['need'] == '归属限定':
                yield dict(gap, end=gap['start'] + len(gap['excerpt']))


def script_facts(inputs, rows, targets, scenes):
    """按原文位置关联，不按相同称呼或物件跨事件补全归属、认知和接收。"""
    events, relations = outline_facts(inputs)
    waits = [row for row in inputs.prior.get('fact_waits', []) if fact_source(inputs, row)
             and inputs.raw_text[row['start']:row['end']] == row['excerpt'] and not row.get('needs_review')]
    waits.extend(_delivery_gaps(inputs, events, relations))
    spans = [(row.line.span, targets[row.line.span[0]]) for row in rows if row.kind != 'scene']

    def freeze(facts):
        for fact in facts:
            matches = [target for (left, right), target in spans if left < fact['end'] and right > fact['start']]
            if matches:
                yield dict(targets=matches, fact=fact)

    bound = list(freeze(events))
    _mark_mentions(scenes, bound)
    return dict(events=bound, relations=list(freeze(relations)), fact_waits=list(freeze(waits)))


def _mark_mentions(scenes, bound):
    """同一人的真实在场和被提及分项判断，避免把缺席物主列为在场。"""
    for scene in scenes:
        members = {p['id']: p['identity_id'] for p in scene['participants']}
        for item in scene['items']:
            people = [p for row in bound if item['id'] in row['targets'] for p in row['fact']['participants']]
            for member in item['participant_ids']:
                identity = members[member]
                roles = {p['role'] for p in people if p.get('identity_id') == identity}
                if roles and roles <= {'仅关联', '仅被谈论', '认知中的物主'}:
                    item['participation'].setdefault(member, dict(roles=[], modes=['mentioned']))
