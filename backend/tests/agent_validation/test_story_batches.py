"""T14、T15 同一任务内按实际送达顺序核对结构化反证。"""
from dataclasses import replace

import pytest

from app.services.chapters.candidate_book import CandidateBook, Ownership

from .controlled import analyze
from .handover import inputs
from .test_owner_correction import call, feedback
from .test_story_retention import transfer


def batches(stance='误认', time='现在', reverse=False):
    body = transfer()
    rows = body['classifications']
    event = rows[1]['events'][0]
    event['participants'].pop()
    event['relations'][0]['subject'] = 'lin'
    rows[1]['excerpt'] = event['audience'] = '林渡把自己的旧眼镜递给阿旧。'
    rows[2]['events'][0]['story_time'] = time
    event['relations'].append(dict(subject='jiu', kind='owns', target='item', status='结束'))
    if stance == '相信':
        rows[2]['excerpt'] = rows[2]['events'][0]['audience'] = '阿旧相信眼镜属于林渡。'
        rows[2]['events'][0]['action'] = '阿旧相信林渡是所有者'
    if time == '昨天':
        rows[2]['excerpt'] = rows[2]['events'][0]['audience'] = '昨天阿旧误以为眼镜属于林渡。'
    if reverse:
        owner = rows[1]['events'][0]['relations'].pop(0)
    basis = inputs(True)
    basis.raw_text = ''.join(r['excerpt'] for r in rows)

    def review(request):
        receipt = feedback(request, 'submit_events')
        assert receipt['complete'] == (reverse or time == '昨天')
        ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'event'])
        return call('edit_event', request='later', ref=ref, add='ownership_review',
                    value=dict(source=2, actor='阿旧', subject='lin', target='item', stance=stance))

    def append_owner(request):
        receipt = feedback(request, 'edit_event')
        assert receipt['stage']['ownership_reviews'][0]['outcome'] == '冲突'
        ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'event'])
        return call('edit_event', request='owner', ref=ref, add='relations', value=owner)

    rounds = [(call('submit_events', request='first', body=body), 'tool_calls'), (review, 'tool_calls')]
    if reverse:
        rounds.append((append_owner, 'tool_calls'))
    return analyze(basis, dict(done=True), shared=True, merge_owner=False, verify_scope=True, variant='C',
                   candidate_requests=8, rounds=rounds, final_reply=lambda _: '{"done": true}')


def test_later_conflict():
    with batches() as run:
        receipt = feedback(run.requests[-1], 'edit_event')
        assert receipt['pending'] == [[1, 0, 0], [1, 0, 3]]
        result = run.result['result']
        assert result['stages'][0]['ownership_reviews'] == receipt['stage']['ownership_reviews']
        assert receipt['stage']['ownership_reviews'][0]['evidence'] == [22, 34]
        assert result['events'][2]['beliefs'] == [dict(character='阿旧', belief='眼镜属于林渡')]
        assert result['events'][3]['action'] == '林渡澄清眼镜属于工程师'
        assert not result['goal']['complete']
        assert result['pending_relations'] == [[1, 0, 0], [1, 0, 3]]
        assert result['events'] == run.after['understanding']['events']
        assert result['events'][1]['relations'] == transfer()['classifications'][1]['events'][0]['relations'][1:]


@pytest.mark.parametrize('stance,time', [('相信', '现在'), ('误认', '昨天')])
def test_no_conflict(stance, time):
    with batches(stance, time) as run:
        receipt = feedback(run.requests[-1], 'edit_event')
        assert receipt['complete'] and receipt['stage']['ownership_reviews'][0]['outcome'] == '无冲突'
        assert run.result['result']['goal']['complete']
        assert run.after['understanding']['events'][1]['relations'][0]['subject'] == 'lin'


def test_evidence_first():
    with batches(reverse=True) as run:
        receipt = feedback(run.requests[-1], 'edit_event')
        assert receipt['pending'] == [[1, 0, 2], [1, 0, 3]]
        assert not run.result['result']['goal']['complete']
        assert run.after['understanding']['events'][1]['relations'] == transfer()['classifications'][1]['events'][0]['relations'][1:]


def test_review_protection():

    owner = Ownership('project', 'chapter', 'one', 'task', inputs(True))
    book = CandidateBook(owner)
    body = transfer()
    body['classifications'][1]['events'][0]['relations'][0]['subject'] = 'lin'
    body['classifications'][1]['events'][0]['participants'].pop()
    receipt = book.submit(owner, 'first', body)
    refs = {path: token for token, path in receipt.refs.items()}
    event = refs[1, 0, 'event']
    value = dict(source=2, actor='阿旧', subject='lin', target='item', stance='误认')
    with pytest.raises(ValueError):
        book.edit(owner, 'bad', event, dict(value, source=-1), add='ownership_review')
    with pytest.raises(PermissionError):
        book.edit(replace(owner, task='other'), 'other', event, value, add='ownership_review')
    book.protect(owner, [refs[1, 0, 'relations', 0]])
    with pytest.raises(PermissionError):
        book.edit(owner, 'protected', event, value, add='ownership_review')
    assert book.read(owner) == receipt


def test_duplicate_assertion_cannot_release_previous_owner():

    owner = Ownership('p', 'chapter', 'c', 'task', inputs(True))
    body = transfer()
    event = body['classifications'][1]['events'][0]
    event['participants'].pop()
    link = event['relations'][0]
    link['subject'] = 'lin'
    event['relations'].extend([dict(link, subject='jiu', status='结束'), link.copy()])
    book = CandidateBook(owner)
    first = book.submit(owner, 'first', body)
    ref = next(k for k, path in first.refs.items() if path == (1, 0, 'event'))
    review = book.edit(owner, 'review', ref, dict(source=2, actor='阿旧', subject='lin',
                                                target='item', stance='误认'), add='ownership_review')
    assert not review.stage['lost_relations']
    assert review.stage['pending_relations'] == [(1, 0, 0), (1, 0, 3), (1, 0, 4)]
