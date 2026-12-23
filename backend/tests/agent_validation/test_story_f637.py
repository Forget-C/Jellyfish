"""新版 F637 同任务补查，首轮已见全文，新增位置只证明引用送达。"""
import json

from .controlled import analyze
from .handover import inputs
from .test_first_read import call as search
from .test_full_path import first_owner, verified_search
from .test_owner_correction import call, feedback
from .test_story_correction import transfer, edit


def test_f637():
    with f637() as run:
        assert len(run.requests) == 5
        assert feedback(run.requests[-1], 'edit_event')['complete']
        check_f637(run)


def submit(request):
    if not first_owner(request):
        return []
    return call('submit_events', request='initial', body=transfer()[0])


def expand(request):
    receipt = feedback(request, 'submit_events')
    if receipt.get('issues') and receipt['issues'][0].get('reasons') == {'subject': '本事件缺少参与者'}:
        return [search('owner', query='工程师')]
    return []


def verified_edit(request, **options):
    diagnostic = verified_search(request)
    if not diagnostic or not expand(diagnostic):
        return []
    return edit(diagnostic, transfer()[1], **options)


def finish(request):
    receipt = feedback(request, 'edit_event')
    if receipt.get('complete') and receipt['stage']['resolved_relations'] == [[1, 0, 0]]:
        assert receipt['stage']['retained_relations'] == [[1, 0, 1], [1, 0, 2]]
        assert not receipt['stage']['lost_relations']
        return json.dumps(dict(done=True))
    return '{}'


def f637(cap=8, variant='C', **kwargs):
    rounds = [([search('first', query='工程师', offset=40)], 'tool_calls'),
              (submit, 'tool_calls'), (expand, 'tool_calls'), (verified_edit, 'tool_calls')]
    if variant == 'E':
        rounds[-1] = (lambda request: verified_edit(request, final=True), 'tool_calls')
    if variant == 'E' or cap <= 4:
        rounds = rounds[:cap]
        final, delivery = rounds.pop()
    else:
        final, delivery = finish, 'stop'
    return analyze(inputs(True), dict(done=True), shared=True, merge_owner=True, verify_scope=True,
                   rounds=rounds, final_reply=final, delivery=delivery, candidate_requests=cap,
                   variant=variant, **kwargs)


def check_f637(run):
    assert not run.before['understanding'].get('events') and not run.payload.get('prior')
    assert run.before['source_identities'][0]['aliases'][0]['start'] == 11
    result = run.result['result']
    assert result['budget']['search_results'] == ['完整', '完整']
    assert first_owner(run.requests[1]) == '工程师'
    assert verified_search(run.requests[3])
    assert result['budget']['task']['used']['corrections'] == 1
    assert result['applied'] and result['goal']['complete']
    spans = [[0, 8], [8, 22], [22, 34], [34, 46]]
    assert result['goal']['adopted_events'] == spans
    events = run.after['understanding']['events']
    assert result['events'] == events
    for event, (start, end) in zip(events, spans, strict=True):
        assert [event['start'], event['end']] == [start, end]
        assert event['excerpt'] == run.before['raw_text'][start:end]
    first, handover, thought, clarification = events
    assert first['action'] == '工程师在车间外'
    assert handover['participants'][-1] == dict(ref='eng', name='工程师', role='仅被谈论', kind='person')
    assert [(r['subject'], r['kind'], r['target'], r['status']) for r in handover['relations']] == [
        ('eng', 'owns', 'item', '成立'), ('lin', 'holds', 'item', '结束'), ('jiu', 'holds', 'item', '成立')]
    assert thought['beliefs'] == [dict(character='阿旧', belief='眼镜属于林渡')]
    assert not thought.get('relations')
    assert clarification['action'] == '林渡澄清眼镜属于工程师'
