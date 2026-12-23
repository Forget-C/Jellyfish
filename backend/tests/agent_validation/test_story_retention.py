"""通过实际任务检查持有交接与归属的独立采用。"""
from .controlled import analyze
from .handover import inputs
from .story_handover import story_candidate
from .test_owner_correction import call, feedback


def transfer():
    body = story_candidate()
    event = body['classifications'][1]['events'][0]
    event['relations'].extend([
        dict(subject='lin', kind='holds', target='item', status='结束'),
        dict(subject='jiu', kind='holds', target='item', status='成立'),
    ])
    return body


def test_unresolved_transfer():
    body = transfer()
    body['classifications'][1]['events'][0]['relations'][2]['subject'] = 'missing'
    submit = call('submit_events', request='first', body=body)
    receipts = []

    def stop(request):
        receipts.append(feedback(request, 'submit_events'))
        return ''

    with analyze(inputs(True), {}, shared=True, merge_owner=True, variant='E', candidate_requests=3,
                 rounds=[(submit, 'tool_calls')], final_reply=stop, delivery='error') as run:
        result = run.result['result']
        assert result['applied'] and not result['goal']['complete']
        assert run.after['understanding']['events'] == result['events']
        assert [r['kind'] for r in result['events'][1]['relations']] == ['owns']
        assert {tuple(r['position']) for r in receipts[0]['issues']} == {(1, 0, 1), (1, 0, 2)}


def test_missing_owner_keeps_independent_facts():
    body = transfer()
    body['classifications'][1]['events'][0]['relations'][0]['subject'] = 'missing'
    submit = call('submit_events', request='first', body=body)
    with analyze(inputs(True), {}, shared=True, merge_owner=True, variant='E', candidate_requests=3,
                 rounds=[(submit, 'tool_calls')], final_reply=lambda _: '', delivery='error') as run:
        result = run.result['result']
        assert run.result['status'] == 'succeeded' and not result['goal']['complete']
        assert result['pending_relations'] == [[1, 0, 0]]
        assert result['events'] == run.after['understanding']['events']
        first, handover, thought, statement = result['events']
        assert first['action'] == '工程师在车间外'
        assert handover['action'] == '林渡递眼镜给阿旧'
        assert handover['relations'] == transfer()['classifications'][1]['events'][0]['relations'][1:]
        assert thought['beliefs'] == [dict(character='阿旧', belief='眼镜属于林渡')]
        assert statement['action'] == '林渡澄清眼镜属于工程师'


def test_contradictory_handover_cannot_be_hidden():
    body = transfer()
    links = body['classifications'][1]['events'][0]['relations']
    links.append(dict(links[2], status='否定'))
    submit = call('submit_events', request='first', body=body)
    receipts = []

    def repair(request):
        receipt = feedback(request, 'submit_events')
        receipts.append(receipt)
        ref = next(key for key, path in receipt['refs'].items() if path == [1, 0, 'relations', 3])
        return call('edit_event', request='fixed', ref=ref, value=None, final=True)

    with analyze(inputs(True), {}, shared=True, merge_owner=True, prior_answer=story_candidate(),
                 variant='E', candidate_requests=8, rounds=[(submit, 'tool_calls')],
                 final_reply=repair, delivery='tool_calls') as run:
        assert {tuple(r['position']) for r in receipts[0]['issues']} == {(1, 0, k) for k in (1, 2, 3)}
        assert run.before['understanding']['events'][1]['relations'] == links[:1]
        result = run.result['result']
        assert result['applied'] and not result['goal']['complete']
        assert result['correction_stop'] == '未决关系不可直接删除'
        assert run.after['understanding']['events'] == run.before['understanding']['events']


def test_handover_repaired():
    body = transfer()
    recipient = body['classifications'][1]['events'][0]['participants'].pop(1)
    submit = call('submit_events', request='first', body=body)

    def repair(request):
        receipt = feedback(request, 'submit_events')
        ref = next(key for key, path in receipt['refs'].items() if path == [1, 0, 'event'])
        return call('edit_event', request='fixed', ref=ref, add='participants', value=recipient, final=True)

    with analyze(inputs(True), {}, shared=True, merge_owner=True, prior_answer=story_candidate(),
                 variant='E', candidate_requests=8, rounds=[(submit, 'tool_calls')],
                 final_reply=repair, delivery='tool_calls') as run:
        result = run.result['result']
        assert result['applied'] and result['goal']['complete']
        assert run.after['understanding']['events'][1]['relations'] == body['classifications'][1]['events'][0]['relations']


def test_missing_owner_does_not_erase_prior_handover():
    body = transfer()
    body['classifications'][1]['events'][0]['relations'][0]['subject'] = 'missing'
    submit = call('submit_events', request='first', body=body)
    with analyze(inputs(True), {}, shared=True, merge_owner=True, prior_answer=transfer(),
                 variant='E', candidate_requests=3, rounds=[(submit, 'tool_calls')],
                 final_reply=lambda _: '', delivery='error') as run:
        result = run.result['result']
        assert result['applied'] and not result['goal']['complete']
        assert result['deferred_ranges'] == [[8, 22]]
        assert result['goal']['adopted_events'] == [[0, 8], [22, 34], [34, 46]]
        assert run.after['manual_decisions'] == run.before['manual_decisions']
        assert run.after['understanding']['events'] == run.before['understanding']['events']
