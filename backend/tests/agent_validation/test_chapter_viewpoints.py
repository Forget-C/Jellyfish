"""只在指定事件取回各次陈述、听闻和认知依据。"""
import json
import os
from uuid import uuid4

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_identity_clues import lookup
from .test_mysql_budget import measured


def test_chapter_viewpoints():
    replies = []
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        worker = launch()
        base = CHAPTER.rsplit('/', 1)[0]

        def read(url):
            return client.get(url).raise_for_status().json()['data']

        def prepare(index, person, rows):
            url = CHAPTER if index == 1 else base + f'/account{index}'
            if index != 1:
                client.post(base, json=dict(id=f'account{index}', project_id='project', index=index,
                                            title='事故', raw_text='')).raise_for_status()
            raw = ''.join(row[0] for row in rows)
            client.patch(url, json=dict(raw_text=raw, expected_basis_version=read(url)['basis_version'])).raise_for_status()
            followup = {}

            def analyze(scope, **answer):
                replies.append((json.dumps(answer), 'stop'))
                accepted = client.post(url + '/analysis/tasks', json=dict(
                    request_id=str(uuid4()), scope=scope, basis_version=read(url)['basis_version'], **followup))
                task = execute(client, worker, accepted)
                assert task['status'] == 'succeeded', str(task)
                followup.update(followup=dict(task_id=task['task_id'], intent='reanalyze_with_new_budget'))
                return task['result']

            analyze('classification', classifications=[dict(excerpt=raw, category='剧情正文')])
            roster = analyze('identity_reading', identities=[
                dict(unit=1, name=person, excerpt=raw[:5], reason='直接出现', attributes=dict(kind='person'),
                     aliases=[dict(unit=1, excerpt=person, occurrence=i+1) for i in range(raw.count(person))])
            ])['identity_reading']['identities']
            events = []
            offset = 0
            for line, time, action, role, details in rows:
                def mark(text):
                    return dict(start=raw.index(text, offset), excerpt=text)

                events.append(dict(mark(line), action=action, nature='实际发生', layer='现实',
                                   story_time=time, audience='可见', participants=[
                                       dict(mark(person), identity_id=roster[0]['id'], role=role)], **details(mark)))
                offset += len(line)
            analyze('story_facts', events=events)
            client.patch(url, json=dict(condensed_text='另存', expected_basis_version=read(url)['basis_version'])).raise_for_status()
            return url, read(url + '/history')

        def ask(*queries):
            replies.extend([lookup(*queries), (json.dumps(dict(identities=[
                dict(unit=1, name='林渡', excerpt='林渡', reason='直接出现', attributes=dict(kind='person'))])), 'stop')])
            task = execute(client, worker, client.post(base + '/drafts/analysis/tasks', json=dict(
                project_id='project', raw_text='林渡调查事故和眼镜。', draft_id=str(uuid4()),
                scope='identity_reading', request_id=str(uuid4()))))
            assert task['status'] == 'succeeded', str(task)
            initial, feedback = [r['request'] for r in receipts[-2:]]
            assert '红灯' not in json.dumps(initial, ensure_ascii=False)
            return [r['project']['source'] for r in json.loads(feedback['messages'][-1]['content'])['results']]

        def recall(index, person, time, claim):
            line = f'{time}{person}回忆事故时{claim}。'
            return prepare(index, person, [(line, time, '回忆', '原说话者', lambda mark: dict(
                accounts=[dict(mark(line), viewpoint=person, told_at=time)],
                statement=dict(mark(claim), scope='事故时', channel='回忆', stance='肯定')))])

        first = recall(1, '林渡', '上午', '亮红灯')
        second = recall(2, '阿旧', '下午', '亮绿灯')
        views = ask(*(dict(name='事故', project=True, chapter_indices=[i], event=1) for i in (1, 2)))
        for view, (time, person, claim) in zip(views, [('上午', '林渡', '亮红灯'), ('下午', '阿旧', '亮绿灯')]):
            assert view['accounts'] == [dict(start=0, excerpt=f'{time}{person}回忆事故时{claim}。',
                                             viewpoint=person, told_at=time)]
            assert view['statement']['excerpt'] == claim
            assert view['statement']['scope'] == '事故时' and 'truth' not in view['statement']
        def thought(stance, content='眼镜属于工程师'):
            return lambda mark: dict(cognition=dict(
                mark(content), scope='现实', stance=stance, basis=mark(stance)))

        before = prepare(3, '阿旧', [
            ('早上阿旧误认眼镜属于林渡。', '早上', '误认', '认知者', thought('误认', '眼镜属于林渡')),
            ('随后阿旧带着眼镜离开。', '随后', '离开', '主体', lambda mark: {}),
        ])
        later = prepare(4, '林渡', [
            ('中午林渡澄清眼镜属于工程师。', '中午', '澄清', '原说话者', lambda mark: dict(
                statement=dict(mark('眼镜属于工程师'), scope='现实', channel='对话', stance='肯定'))),
        ])
        after = prepare(5, '阿旧', [
            ('午后阿旧听到眼镜属于工程师却没有听懂。', '午后', '听到', '听者', lambda mark: dict(
                reception=dict(mark('眼镜属于工程师'), channel='旁听', basis=mark('听到')))),
            ('傍晚阿旧听到眼镜属于工程师并听懂了。', '傍晚', '听到', '听者', lambda mark: dict(
                reception=dict(mark('眼镜属于工程师'), channel='直接', basis=mark('听到'), understanding=mark('听懂了')))),
            ('当晚阿旧拒信眼镜属于工程师。', '当晚', '拒信', '认知者', thought('拒信')),
            ('次日阿旧相信眼镜属于工程师。', '次日', '相信', '认知者', thought('相信')),
        ])

        def check(index, *events):
            return ask(*(dict(name='眼镜', project=True, chapter_indices=[index], event=e) for e in events))

        belief, departure = check(3, 1, 2)
        speech, = check(4, 1)
        assert belief['cognition']['stance'] == '误认' and belief['cognition']['truth'] is False
        assert departure['action'] == '离开' and 'reception' not in departure
        assert speech['statement']['excerpt'] == '眼镜属于工程师'
        assert 'reception' not in speech and 'cognition' not in speech
        heard, understood = check(5, 1, 2)
        assert heard['story_time'] == '午后' and heard['reception']['basis']['excerpt'] == '听到'
        assert 'understanding' not in heard['reception'] and 'cognition' not in heard
        assert understood['story_time'] == '傍晚' and understood['reception']['understanding']['excerpt'] == '听懂了'
        assert 'cognition' not in understood
        refused, accepted = check(5, 3, 4)
        assert [(v['story_time'], v['cognition']['stance'], v['cognition']['basis']['excerpt'])
                for v in (refused, accepted)] == [('当晚', '拒信', '拒信'), ('次日', '相信', '相信')]
        assert 'truth' not in accepted['cognition']
        # 同义改述只按该人、该次接收的原句查证，不能给另一人补认知。
        other = prepare(6, '林宁', [
            ('傍晚林宁听到眼镜归工程师所有。', '傍晚', '听到', '听者', lambda mark: dict(
                reception=dict(mark('眼镜归工程师所有'), channel='旁听', basis=mark('听到')))),
        ])
        earlier, accepted_again, overheard = ask(*(
            dict(name='眼镜', project=True, chapter_indices=[chapter], event=event)
            for chapter, event in [(3, 1), (5, 4), (6, 1)]))
        assert earlier == belief and accepted_again == accepted
        assert [p['name'] for p in overheard['participants']] == ['林宁']
        assert overheard['reception']['excerpt'] == '眼镜归工程师所有'
        assert 'understanding' not in overheard['reception'] and 'cognition' not in overheard
        for url, history in (first, second, before, later, after, other):
            assert read(url + '/history') == history
