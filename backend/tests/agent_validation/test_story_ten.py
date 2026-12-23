"""S02c 第 32 票十项对照，按章节重读核对首次提交和工具回执。"""
import pytest

from .controlled import analyze
from .test_owner_correction import call, feedback
from .handover import inputs, passage
from .test_story_delivery import deliver
from .test_story_retention import transfer


def test_original():
    events = replay(transfer())
    assert events[1]['action'] == '林渡递眼镜给阿旧'
    assert events[1]['relations'] == [
        dict(subject='eng', kind='owns', target='item', status='成立'),
        dict(subject='lin', kind='holds', target='item', status='结束'),
        dict(subject='jiu', kind='holds', target='item', status='成立'),
    ]
    assert events[2]['action'] == '阿旧误认所有者'
    assert events[3]['action'] == '林渡澄清眼镜属于工程师'


def replay(body, pending=False):
    basis = inputs(True)
    basis.raw_text = ''.join(row['excerpt'] for row in body['classifications'])
    if basis.raw_text[19:21] != "阿旧":
        start = basis.raw_text.index("阿旧")
        basis.identities[-1].update(start=start, end=start + 2)
    if body['classifications'][-1]['events'][0]['story_time'] == '次日':
        for identity in basis.identities:
            name = identity['name']
            if name != '阿旧':
                start = basis.raw_text.index(name, 46)
                identity['aliases'] = [dict(start=start, end=start + len(name), excerpt=name)]
    with analyze(basis, body, shared=True, merge_owner=True, verify_scope=True) as first:
        events = first.after['understanding']['events']
        assert first.result['result']['goal']['complete'] != pending
        assert events == first.result['result']['events']
        assert first.before['manual_decisions'] == first.after['manual_decisions']
    run, receipt, _ = deliver(body, basis=basis)
    assert receipt['complete'] != pending and not receipt['issues']
    assert receipt['stage'].get('review_required', []) == ([[1, 0, 0]] if pending else [])
    assert run.result['result']['goal']['complete'] != pending
    assert events == run.result['result']['events'] == run.after['understanding']['events']
    return events


@pytest.mark.parametrize('case,expected', [
    ('亲递', [('lin', 'owns', '成立')]),
    ('未接住', [('eng', 'owns', '成立')]),
    ('受托', [('lin', 'keeps', '成立')]),
    ('共有', [('eng', 'owns', '成立'), ('lin', 'owns', '成立')]),
    ('相信', []),
    ('误认', []),
    ('旁听', [('eng', 'owns', '成立')]),
    ('后来', [('eng', 'owns', '成立')]),
    ('漏判', []),
])
def test_variants(case, expected):
    events = replay(scenario(case), case == '漏判')
    event = events[1]
    if case not in ('未接住', '受托'):
        expected = expected + [('lin', 'holds', '结束'), ('jiu', 'holds', '成立')]
        assert event['action'] == '林渡递眼镜给阿旧'
    assert [(r['subject'], r['kind'], r['status']) for r in event['relations']] == expected
    assert all(r['target'] == 'item' for r in event['relations'])
    if case == '未接住':
        assert '未接住' in event['action']
    elif case == '受托':
        assert '保管' in event['action']
    elif case in ('相信', '误认', '旁听', '后来', '漏判'):
        assert events[2]['beliefs'] == [dict(character='阿旧', belief='眼镜属于林渡')]
        assert events[2]['action'] == ('阿旧相信林渡拥有眼镜' if case == '相信' else '阿旧误认所有者')
        if case == '旁听':
            assert events[3]['action'] == '林渡澄清眼镜属于工程师'
            assert events[4]['action'] == '只有工程师听到澄清'
        if case == '后来':
            assert events[4]['story_time'] == '次日'
            assert events[4]['relations'] == [
                dict(subject='eng', kind='owns', target='item', status='结束'),
                dict(subject='lin', kind='owns', target='item', status='成立')]


def scenario(case):
    body = transfer()
    rows = body['classifications']
    event = rows[1]['events'][0]
    links = event['relations']
    if case in ('亲递', '共有', '相信', '误认'):
        rows[1]['excerpt'] = event['audience'] = '林渡替工程师把眼镜递给阿旧。'
        if case in ('相信', '误认'):
            links.pop(0)
            rows.pop()
            if case == '相信':
                rows[2] = passage('阿旧相信眼镜属于林渡。', '阿旧相信林渡拥有眼镜',
                                  beliefs=[dict(character='阿旧', belief='眼镜属于林渡')])
        else:
            text = '眼镜属于林渡' if case == '亲递' else '眼镜由林渡与工程师共同拥有'
            rows[2:] = [passage(text + '。', text)]
            if case == '亲递':
                links[0]['subject'] = 'lin'
            else:
                links.insert(1, dict(links[0], subject='lin'))
    elif case == '未接住':
        rows[1]['excerpt'] = event['audience'] = '林渡把工程师的眼镜递给阿旧，但未接住。'
        event['action'] = '林渡递出眼镜但阿旧未接住'
        del links[1:]
    elif case == '受托':
        rows[1:] = [passage('林渡替工程师把眼镜收好，阿旧在场。', '林渡受托保管眼镜',
                            participants=[dict(event['participants'][0], role='保管者'),
                                          dict(event['participants'][2], role='保管物')],
                            relations=[dict(subject='lin', kind='keeps', target='item', status='成立')])]
    elif case == '旁听':
        rows.append(passage('只有工程师听到澄清。', '只有工程师听到澄清'))
    elif case == '后来':
        later = passage('次日工程师将眼镜所有权转给林渡。', '工程师将所有权转给林渡',
                        participants=[dict(p, role={'lin': '受让方', 'eng': '转让方', 'item': '转让物'}[p['ref']]) for p in event['participants'] if p['ref'] != 'jiu'],
                        relations=[dict(links[0], status='结束'), dict(links[0], subject='lin')])
        later['events'][0]['story_time'] = '次日'
        rows.append(later)
    elif case == '漏判':
        links[0]['subject'] = 'lin'
    if case in ('相信', '误认', '亲递', '漏判'):
        event['participants'].pop()
    return body


@pytest.mark.parametrize('point', [None, 'return-2'])
def test_structured_counterevidence(point):
    with review_owner(point) as run:
        result = run.result['result']
        assert not result['goal']['complete']
        assert result['pending_relations'] == [[1, 0, 0]]
        assert run.before['manual_decisions'] == run.after['manual_decisions']
        assert result['events'] == run.after['understanding']['events']
        _, event, thought, statement = result['events']
        assert event['relations'] == [
            dict(subject='lin', kind='holds', target='item', status='结束'),
            dict(subject='jiu', kind='holds', target='item', status='成立')]
        assert thought['action'] == '阿旧误认所有者'
        assert statement['action'] == '林渡澄清眼镜属于工程师'


def review_owner(point):
    """初次误报林渡，下一批才明确提交同范围误认。"""
    def review(request):
        receipt = feedback(request, 'submit_events')
        assert not receipt['complete'] and receipt['stage']['review_required'] == [[1, 0, 0]]
        ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'event'])
        return call('edit_event', request='review', ref=ref, add='ownership_review',
                    value=dict(source=2, actor='阿旧', subject='lin', target='item', stance='误认'))

    def finish(request):
        receipt = feedback(request, 'edit_event')
        record, = receipt['stage']['ownership_reviews']
        assert record['outcome'] == '冲突' and record['evidence'] == [22, 34]
        assert receipt['pending'] == [[1, 0, 0]]
        return '{"done": true}'

    submit = call('submit_events', request='first', body=scenario('漏判'))
    return analyze(inputs(True), dict(done=True), shared=True, merge_owner=True, verify_scope=True,
                   variant='C', candidate_requests=8, interrupt=point, final_reply=finish,
                   rounds=[(submit, 'tool_calls'), (review, 'tool_calls')])
