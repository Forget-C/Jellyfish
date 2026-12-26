"""交接样本的受控提供方只读取本次外发，不按轮号决定动作。"""
from copy import deepcopy
from functools import partial
import json

from app.core.contracts.source_analysis import LocatedEvent

from .controlled import analyze
from .handover import inputs, passage
from .test_feedback_search import decide as investigate
from .test_handover import assert_handover
from .test_owner_correction import call, feedback


def test_owner_follows_received_transfer():
    for owner in ('工程师', '技术员'):
        text = (f'{owner}在车间外。林渡把{owner}的眼镜递给阿旧。'
                f'阿旧误以为眼镜属于林渡。林渡澄清眼镜属于{owner}。')
        submission, = decide(dict(messages=[dict(role='user', content=json.dumps(dict(raw_text=text)))]))
        body = json.loads(submission['function']['arguments'])['body']
        event, = body['classifications'][1]['events']
        assert event['relations'][2]['target'] == owner


def decide(request, *, omit_owner=False):
    """只解析合成样本的句式，错误注入仅遗漏参与者。后续动作由实收问题与工具材料决定。"""
    last = request['messages'][-1]
    if last['role'] != 'user':
        receipt = feedback(request, 'submit_events')
        if receipt.get('complete') and not receipt.get('pending'):
            return json.dumps(dict(done=True))
        return investigate(request)
    opening, transfer, mistaken, clarified, _ = json.loads(last['content'])['raw_text'].split('。')
    sender, rest = transfer.split('把')
    owner, rest = rest.split('的')
    item, receiver = rest.split('递给')
    person, belief = mistaken.split('误以为')
    participants = [dict(role='递交者', name=sender), dict(role='接收者', name=receiver),
                    dict(role='物品', name=item)]
    if not omit_owner:
        participants.append(dict(role='所有者', name=owner))
    body = dict(classifications=[
        passage(opening + '。', opening),
        passage(transfer + '。', f'{sender}递{item}给{receiver}', participants=participants, relations=[
            dict(subject=sender, kind='持有', target=item, status='结束'),
            dict(subject=receiver, kind='持有', target=item, status='成立'),
            dict(subject=item, kind='所属', target=owner, status='成立')]),
        passage(mistaken + '。', person + '误认所有者', beliefs=[dict(character=person, belief=belief)]),
        passage(clarified + '。', clarified),
    ])
    return call('submit_events', request='initial', body=body, final=False)


def test_default_handover():
    basis = inputs(True)
    for omit in (False, True):
        reply = partial(decide, omit_owner=omit)
        with analyze(basis, dict(done=True), merge_owner=True, shared=True, verify_scope=True,
                     rounds=[(reply, 'tool_calls')] * (2 if omit else 1),
                     delivery='tool_calls' if omit else 'stop', final_reply=reply) as run:
            result = run.result['result']
            assert result['applied'] and result['goal']['complete']
            assert result['events'] == run.after['understanding']['events']
            assert result['adoption'] == dict(before=run.before['basis_version'], after=run.after['basis_version'])
            assert run.before['manual_decisions'] == run.after['manual_decisions']
            assert run.before['source_identities'] == run.after['source_identities']
            assert run.before['source_explanations'] == run.after['source_explanations']
            assert_handover(basis, [LocatedEvent.model_validate(e) for e in result['events']])
            receipt = feedback(run.requests[1], 'submit_events')
            assert receipt['complete'] == (not omit)
            budget = result['budget']
            if omit:
                issue, = receipt['issues']
                assert issue['position'] == [1, 0, 2]
                matches = feedback(run.requests[2], 'search_source')['matches']
                assert [row['start'] for row in matches] == [27, 38]
                record, = budget['delivery']
                assert record['origin'] == 'agent' and record['received'] == 3
                assert record['original'] == record['material']
                # 只改实收副本。缺少原诊断或诊断已指向他人时，既不查原问题也不落原修改。
                for request in run.requests[1:]:
                    changed = deepcopy(request)
                    message, = [m for m in changed['messages'] if m.get('tool_call_id') == 'submit_events']
                    wrong = json.loads(message['content'])
                    wrong['issues'][0]['link']['target'] = '林渡'
                    message['content'] = json.dumps(wrong)
                    assert not reply(changed)
                    changed['messages'].remove(message)
                    assert not reply(changed)
                assert result['events'] == expected
            else:
                expected = result['events']
            for scope in ('task', 'operation'):
                used = budget[scope]['used']
                assert (used['requests'], used['tools'], used['corrections']) == ((3, 3, 1) if omit else (2, 1, 0))
                assert not any(budget[scope]['reserved'].values())
