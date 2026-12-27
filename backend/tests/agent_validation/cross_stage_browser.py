"""AN-11 同稿，从正式章的五个独立入口核对采用与保存。"""
import json
import subprocess

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider, task_cap
from .handover import inputs
from .test_cross_stage_questions import annotations
from .test_fact_handover import identities, original
from .test_identity_clues import PEOPLE
from .test_owner_correction import call, feedback

RAW = inputs().raw_text[:22] + '他转身。另一位工程师进门。'


def run(request_cap=None):
    def lookup(request):
        assert json.loads(request['messages'][-1]['content'])['raw_text'] == RAW
        return call('search_source', query='工程师')

    def classify(request):
        assert len(feedback(request, 'search_source')['matches']) == 3
        return full()

    def full():
        return json.dumps(dict(classifications=[dict(excerpt=RAW[a:b], category='剧情正文')
                                                 for a, b in [(0, 8), (8, 22), (22, 26), (26, len(RAW))]]))

    def identify(request):
        payload = json.loads(request['messages'][-1]['content'])
        assert payload["units"] == [dict(unit=1, text=RAW)]
        people = identities(RAW)
        people[0]['aliases'] = people[0]['aliases'][:1]
        return json.dumps(dict(identities=people, comparisons=[]))

    def annotate(request):
        payload = json.loads(request['messages'][-1]['content'])
        ids.update({p['name']: p['id'] for p in payload['identities']})
        assert ids == {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        refs, clue = annotations(ids)
        return json.dumps(dict(references=refs, mentions=[clue]))

    def event(word):
        return dict(start=RAW.index(word), excerpt=word, action=word, nature='实际发生',
                    layer='现实', story_time='待定', audience='可见', participants=[])

    def propose(request):
        payload = json.loads(request['messages'][-1]['content'])
        assert payload['raw_text'] == RAW and payload['references'] == read()['understanding']['references']
        body, _ = original(event, ids, False, transfer_only=True)
        body['events'].insert(0, event(RAW[:8]))
        body['events'].extend([event('他转身。'), event('另一位工程师进门。')])
        return json.dumps(body)

    def outline(request):
        payload = json.loads(request['messages'][-1]['content'])
        assert payload["questions"][0]["waits"][0]["anchor"]["start"] == 11
        assert not payload['relations']
        assert payload['events'][1] == read()['understanding']['events'][1]
        return json.dumps(dict(summary='林渡递给阿旧一副眼镜。', events=[2],
                               assessments=[dict(start=q['start'], impact='次要', reason='概述只涉及交接，不判断物主')
                                            for q in payload['questions']]))

    def renew(request):
        assert json.loads(request['messages'][-1]['content'])['raw_text'] == RAW
        return full()

    def revise(request):
        payload = json.loads(request['messages'][-1]['content'])
        assert payload['segment_start'] == 8
        assert payload['raw_text'] == '林渡把工程师的眼镜展示给阿旧。'
        return json.dumps(dict(classifications=[dict(excerpt=payload['raw_text'], category='剧情正文')]))

    ids = {}
    replies = [(lookup, 'tool_calls')] + [(fn, 'stop') for fn in [classify, identify, annotate, propose, outline, renew, revise]]
    with workload(iter(replies), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, database, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']
        client.patch(CHAPTER, json=dict(raw_text=RAW, expected_basis_version=read()['basis_version'])).raise_for_status()
        project = client.get(PEOPLE).raise_for_status().json()['data']
        assert not read()['understanding']
        launch()
        subprocess.run(['node', 'tests/crossStage.mjs', str(client.base_url).rstrip('/'),
                        str(database.parent / 'vite')], cwd=BACKEND.parent / 'front', check=True)
        assert project == client.get(PEOPLE).raise_for_status().json()['data']
        # 分类发送带版本的方法名，专项发送方法正文。
        classification = 'content-classification@'
        skills = [classification, classification, '只判身份', '按单元和原文顺序逐处判断',
                  'fact_target 指定本轮允许提交的目标', 'summary 是简短概述', classification, classification]
        for receipt, skill in zip(calls, skills, strict=True):
            system = receipt['request']['messages'][0]['content']
            assert skill in system, (skill, system[:120])


if __name__ == '__main__':
    run()
