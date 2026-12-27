"""从首次外发到章节重读，核对正式任务的最小交接。"""
from .controlled import analyze
from .handover import candidate, inputs
from .story_handover import story_candidate
from .test_owner_correction import call


def test_story_handover():
    def submit(request):
        return call('submit_events', request='first', body=story_candidate(), final=True)

    with analyze(inputs(True), {}, shared=True, merge_owner=True, verify_scope=True, variant='E',
                 candidate_requests=8, final_reply=submit, delivery='tool_calls') as run:
        assert not run.before['understanding'].get('events') and run.before['manual_decisions']
        assert not run.payload.get('prior')
        assert "owns" in run.first_system and "事件内唯一 ref" in run.first_system
        assert run.payload['identities'][0]['aliases'] == ['工程师']
        assert run.before['source_identities'][0]['aliases'][0]['start'] == 11
        assert run.result['status'] == 'succeeded'
        result = run.result['result']
        assert result['goal']['target'] == [[0, 46]]
        assert result['applied'] and result['goal']['complete']
        assert result['events'] == run.after['understanding']['events']
        assert result['goal']['adopted_events'] == [[0, 8], [8, 22], [22, 34], [34, 46]]
        _, event, _, _ = result['events']
        assert (event['start'], event['end'], event['excerpt']) == (8, 22, '林渡把工程师的眼镜递给阿旧。')
        assert [(p['ref'], p['name'], p['role']) for p in event['participants']] == [
            ('lin', '林渡', '递交者'), ('jiu', '阿旧', '接收方'),
            ('item', '眼镜', '被递交物'), ('eng', '工程师', '仅被谈论')]
        assert event['relations'] == [dict(subject='eng', kind='owns', target='item', status='成立')]
        used = result['budget']['task']['used']
        assert (len(run.requests), used['requests'], used['tools'], used['corrections']) == (1, 1, 1, 0)


def test_story_draft_rejects_tool_only_references():
    from uuid import uuid4

    with analyze(inputs(True), story_candidate(), draft_id=str(uuid4()), shared=True,
                 merge_owner=True, verify_scope=True) as run:
        assert run.result['status'] == 'failed'
        assert run.result['error_code'] == 'directing_output_invalid'
        assert len(run.requests) == 1
        assert run.after == run.before


def test_story_draft():
    from uuid import uuid4

    draft = str(uuid4())
    with analyze(inputs(True), candidate(), draft_id=draft, shared=True, merge_owner=True, verify_scope=True) as run:
        assert run.result['status'] == 'succeeded'
        assert run.result['result']['draft_id'] == draft
        assert not run.result['result']['goal']['adopted_events']
        assert run.after == run.before
        assert dict(subject='眼镜', kind='所属', target='工程师', status='成立') in (
            run.result['result']['events'][1]['relations'])
        assert len(run.requests) == 1


def test_story_name_cannot_replace_local_ref():
    from app.services.chapters.candidate_book import CandidateBook, Ownership

    basis = inputs(True)
    basis.identities[0]['aliases'] = [dict(start=11, end=14, excerpt='工程师')]
    owner = Ownership('p', 'chapter', 'c', 't', basis)
    body = story_candidate()
    event = body['classifications'][1]['events'][0]
    event['relations'][0]['subject'] = '工程师'
    report = CandidateBook(owner).submit(owner, 'one', body).report
    issue, = report.issues
    assert issue.reasons == {'subject': '本事件缺少参与者'}
    assert issue.source == (8, 22)
    assert not report.complete and not report.verified.events[1].relations


def test_story_invalid_link_reports_reason():
    from app.services.chapters.event_review import EventReview

    body = story_candidate()
    body['classifications'][1]['events'][0]['relations'].append(None)
    report = EventReview(inputs(True), body).report()
    issue, = report.issues
    assert issue.position == (1, 0, 1)
    assert issue.reasons == {'relation': '关系结构错误'}
