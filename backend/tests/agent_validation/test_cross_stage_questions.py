"""AN-11 身份结案后，物主未明只影响依赖称谓的判断。"""
import json
from uuid import uuid4

from app.services.chapters.reference_use import reference_use
from .controlled import CHAPTER
from .handover import inputs
from .test_fact_batches import facts_task
from .test_fact_handover import identities, original
from .test_identity_clues import PEOPLE


def annotations(ids):
    refs = [dict(excerpt='工程师', occurrence=2, targets=[], candidates=[ids['工程师']], role='物主',
                 certainty='未知', reason='另有同称谓者', evidence=['工程师的眼镜']),
            dict(excerpt='他', targets=[ids['阿旧']], role='主体', certainty='已确定',
                 reason='紧承接收方', evidence=['递给阿旧'])]
    clue = dict(unit=1, excerpt='另一位工程师', kind='称谓',
                candidates=[dict(target=ids['工程师'], evidence=dict(unit=1, excerpt='工程师在车间外'),
                                 reason='同称谓', uncertainty='另一位')],
                question=dict(kind='漏人', impact='眼镜物主未定', suggestion='核实是否新增第二位工程师',
                              counterevidence=[dict(unit=1, excerpt='另一位工程师进门')]))
    return refs, clue


def test_cross_stage_questions():
    raw = inputs().raw_text[:22] + '他转身。另一位工程师进门。'
    people = identities(raw)
    people[0]['aliases'] = people[0]['aliases'][:1]
    api = None
    project = {}
    paths = [PEOPLE]

    def remember(client, _):
        nonlocal api
        api = client
        sentinel = api.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                            attributes=dict(display_name='旁观者', kind='person'))).raise_for_status().json()['data']
        paths.append(PEOPLE.replace('story-identities', 'story-relations/') + sentinel['id'])
        project.update(snapshot())

    def snapshot():
        return {path: api.get(path).raise_for_status().json()['data']
                for path in paths}

    with facts_task(raw, people, defaults=True, prepare=remember) as (read, analyze, event, _, replies, calls):
        upstream = read()['understanding']['identity_reading']
        ids = {p['name']: p['id'] for p in upstream['identities']}
        assert upstream['rounds_used'] == 0
        refs, clue = annotations(ids)

        def annotate(request):
            payload = json.loads(request['messages'][-1]['content'])
            assert {p['id'] for p in payload['identities']} == set(ids.values())
            return json.dumps(dict(references=refs, mentions=[clue]))

        replies.append((annotate, 'stop'))
        ref_task = analyze('references')
        assert ref_task['status'] == 'succeeded', ref_task.get('error')
        before = read()['understanding']
        unknown, actor = before['references']
        assert (unknown['start'], unknown['targets'], actor['start']) == (11, [], 22)
        mention, = before['source_mentions']
        assert mention['start'] == 26 and mention['candidates'][0]['target'] == ids['工程师']
        assert mention['question'] == dict(clue['question'], counterevidence=[
            dict(start=26, end=34, excerpt='另一位工程师进门')])
        body, _ = original(event, ids, False, transfer_only=True)
        body['events'].insert(0, event(raw[:8]))
        body['events'].extend([event('他转身。'), event('另一位工程师进门。')])

        def propose(request):
            payload = json.loads(request['messages'][-1]['content'])
            assert payload['raw_text'] == raw and payload['source_mentions'] == [mention]
            assert payload['references'] == [unknown, actor]
            return json.dumps(body)

        replies.append((propose, 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        stage, = result['stages']
        assert not result['goal']['complete']
        assert stage['questions'] == [dict(start=11, excerpt='工程师的眼镜', need='归属限定')]
        assert stage['candidates']['relations'] == 1
        assert stage['validated_transfers'] == [8]
        assert len(calls) == 4
        for receipt in (ref_task, task):
            budget = receipt['result']['budget']
            print(receipt['task_id'], budget['task']['remaining'])
            for layer in ('task', 'operation'):
                assert budget[layer]['used']['requests'] == 1
                assert budget[layer]['used']['corrections'] == 0

        def check(chapter):
            saved = chapter['understanding']
            assert saved['identity_reading'] == upstream
            assert saved['references'] == before['references']
            assert saved['source_mentions'] == [mention]
            assert reference_use(chapter, unknown, '归属').status == '依赖未决'
            assert reference_use(chapter, actor, '身份').targets == (ids['阿旧'],)
            delivery = saved['events'][1]
            assert delivery['transfer'] == dict(ended=ids['林渡'], started=ids['阿旧'], item=ids['眼镜'])
            assert {p['start'] for p in delivery['participants']} == {8, 15, 19}
            assert not saved.get('relations')
            assert snapshot() == project

        current = read()
        check(current)
        decision = dict(subject='event', action='暂缓', reason='转身动作待查',
                        evidence=[current['understanding']['events'][2]])
        api.patch(CHAPTER, json=dict(expected_basis_version=current['basis_version'],
                                     relation_decisions=[decision])).raise_for_status()
        changed = read()
        assert changed['manual_decisions'] == [dict(decision, kind='chapter_event')]
        events = changed['understanding']['events']
        assert events[2]['judgments']['event']['pending_review']
        assert events[:2] == result['events'][:2] and events[3:] == result['events'][3:]
        assert len(calls) == 4
        check(changed)
