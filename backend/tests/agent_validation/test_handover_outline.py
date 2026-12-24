"""T01、T08、T09、T19、T26 交接、物主正确时，单独改变概述。"""
import json

import pytest

from .handover import inputs
from .test_fact_batches import facts_task
from .test_fact_handover import identities, original
from .test_owner_correction import call, feedback


@pytest.mark.parametrize('listener,stance,wording', [
    ('', '', ''),
    ('', '离开', '阿旧离开，未听见澄清'),
    ('工程师', '', '只有工程师听见'),
    ('阿旧', '拒信', '阿旧听清却拒信'),
    ('阿旧', '相信', '阿旧听清后改信'),
])
def test_handover_outline(listener, stance, wording):
    raw = inputs().raw_text
    extra = []
    if listener:
        extra.append(('只有' if listener == '工程师' else '') + listener + '听清眼镜属于工程师')
    if stance:
        extra.append('阿旧离开没有听见' if not listener else '阿旧' + stance + '眼镜属于工程师')
    raw += ''.join(line + '。' for line in extra)
    with facts_task(raw, identities(raw)) as (read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, False)
        for line in extra:
            name = listener if '听清' in line else '阿旧'
            start = raw.index(line)

            def mark(word):
                return dict(start=raw.index(word, start), excerpt=word)

            actor = dict(mark(name), identity_id=ids[name], role='主体')
            row = dict(event(line), action=stance, participants=[actor])
            if '听清' in line:
                actor['role'] = '听者'
                row.update(action='听清', reception=dict(mark('眼镜属于工程师'), channel='直接', basis=mark('听清')))
            elif listener:
                actor['role'] = '认知者'
                row['cognition'] = dict(mark('眼镜属于工程师'), scope='现实', stance=stance, basis=mark(stance))
            body['events'].append(row)
        replies.extend([(call('submit_facts', body=json.dumps(body)), 'tool_calls'),
                        ('{}', 'stop'), (json.dumps(review), 'stop')])
        facts = analyze('story_facts')['result']
        assert feedback(receipts[3]['request'], 'submit_facts')['candidates']['events'] == 3 + len(extra)
        assert facts['events'][0]['transfer'] == dict(ended=ids['林渡'], started=ids['阿旧'], item=ids['眼镜'])
        owner, = facts['relations']
        assert owner['source'] == ids['工程师'] and not owner.get('pending_review')
        summary = '林渡递给阿旧工程师的眼镜。阿旧误认林渡是物主，林渡澄清了归属。'
        proof = dict(events=[1, 2, 3], relations=[1],
                     assessments=[dict(start=0, impact='次要', reason='车间外的位置不影响交接')],
                     views=[dict(event=2, field='cognition', value='误认', when='待定', wording='阿旧误认'),
                            dict(event=3, field='statement', value='对话', when='待定', wording='林渡澄清')])

        if wording:
            summary += wording + '。'
            proof['events'].extend(range(4, 4 + len(extra)))
        if listener:
            proof['views'].append(dict(event=4, field='reception', value='直接', when='待定', wording=wording))
            if stance:
                proof['views'].append(dict(event=5, field='cognition', value=stance, when='待定', wording=wording))

        def outline(text):
            replies.append((json.dumps(dict(proof, summary=text)), 'stop'))
            task = analyze('outline')
            payload = json.loads(receipts[-1]['request']['messages'][-1]['content'])
            assert payload['relations'] == [owner] and payload['events'] == facts['events']
            return task

        task = outline(summary)
        assert task['status'] == 'succeeded', task.get('error')
        before = read()
        assert before['understanding']['outline']['summary'] == summary
        attempt = outline(summary + '阿旧已知真相。')
        assert attempt['status'] == 'failed', read()['understanding']['outline']['summary']
        assert read() == before
        proof['support'] = [dict(field='events', index=2, wording='阿旧已知真相')]
        assert outline(summary + '阿旧已知真相。')['status'] == 'failed'
        assert read() == before
        if not extra:
            proof['support'] = [dict(field='events', index=1, wording='阿旧接过')]
            revised = summary.replace('林渡递给阿旧工程师的眼镜', '阿旧接过林渡送来的工程师的眼镜')
            assert outline(revised)['status'] == 'succeeded'
            comparison = read()['understanding']['outline']
            assert comparison['summary'] == summary
            assert comparison['proposal']['summary'] == revised


def test_turn_requires_both_conditions_at_the_right_time():
    raw = '阿旧昨天离职。今天重新入职。电池过热且保护失效导致停机。'
    with facts_task(raw) as (read, analyze, event, _, replies, receipts):
        hot, broken = event('电池过热'), event('保护失效')
        link = dict(start=hot['start'], excerpt=raw[hot['start']:-1], meaning='joint',
                    sources=[dict(start=e['start'], excerpt=e['excerpt'], action=e['action']) for e in (hot, broken)])
        rows = [dict(event('阿旧昨天离职'), action='离职', story_time='昨天'),
                dict(event('今天重新入职'), action='入职', story_time='今天'),
                hot, broken, dict(event('停机'), causes=[link])]
        replies.append((json.dumps(dict(events=rows)), 'stop'))
        facts = analyze('story_facts')['result']['events']
        assert facts[-1]['causes'][0]['meaning'] == 'joint'
        views = [dict(event=1, field='nature', when='昨天', value='实际发生', wording='昨天离职'),
                 dict(event=2, field='nature', when='今天', value='实际发生', wording='今天复职'),
                 dict(event=5, field='causes', when='待定', value='joint', wording='过热和保护失效共同导致停机')]
        response = dict(summary='昨天离职的阿旧今天复职。过热和保护失效共同导致停机。',
                        views=views, events=[1, 2, 3, 4, 5])
        replies.append((json.dumps(response), 'stop'))
        task = analyze('outline')
        assert task['status'] == 'succeeded', task.get('error')
        before = read()
        assert before['understanding']['outline'] == dict(events=facts, summary=response['summary'])
        for invalid in [dict(response, events=[1, 2, 3, 5]),
                        dict(response, views=[dict(views[0], when='今天'), *views[1:]]),
                        dict(gap=dict(start=hot['start'], reason='关键转折缺失'))]:
            replies.append((json.dumps(invalid), 'stop'))
            assert analyze('outline')['status'] == 'failed'
            assert json.loads(receipts[-1]['request']['messages'][-1]['content'])['events'] == facts
            assert read() == before
