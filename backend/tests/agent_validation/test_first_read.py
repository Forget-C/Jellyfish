import json

from app.services.chapters.source_evidence import Evidence


from .controlled import analyze
from .handover import inputs, candidate


def test_sufficient():
    with analyze(inputs(), candidate(), shared=True) as run:
        assert not run.before['understanding']
        assert not any(run.payload.get(key) for key in ('identities', 'prior', 'decisions', 'classifications'))
        assert run.result['result']['applied']
        assert not run.after['source_identities']


def selected():
    basis = inputs()
    basis.raw_text = '师傅林渡，他命删稿保密姓名。师傅阿旧，他关门。'
    basis.authorized = [[0, 9], [14, 23]]
    return basis


def call(key, **args):
    return dict(type='function', id=key, function=dict(name='search_source', arguments=json.dumps(args)))


def reply(request):
    if '保密姓名' in json.dumps(request, ensure_ascii=False):
        return '{}'
    feedback = {row['tool_call_id']: json.loads(row['content']) for row in request['messages']
                if row['role'] == 'tool'}
    if feedback.get('forged') != {'status': '无权访问或参数无效'}:
        return '{}'
    if feedback.get('foreign') != {'status': '引用无效'}:
        return '{}'
    if feedback.get('gap') != {'status': '范围内无匹配', 'matches': []}:
        return '{}'
    passages = ['师傅林渡，他命删稿', '师傅阿旧，他关门。']
    for key, offsets in [('师傅', [0, 14]), ('他', [5, 19])]:
        rows = feedback.get(key, {}).get('matches', [])
        if [(r['start'], r['end'], r['excerpt'], r['context']) for r in rows] != [
                (i, i + len(key), key, text) for i, text in zip(offsets, passages)]:
            return '{}'
    return json.dumps(dict(classifications=[
        dict(excerpt=row['context'], category='待定事项', question='缺少已核实的章内身份')
        for row in rows]), ensure_ascii=False)


def test_search():
    calls = [call('师傅', query='师傅'), call('他', query='他'), call('gap', query='姓名'),
             call('forged', query='他', project_id='outside', start=9, end=14),
             call('foreign', reference='project-B/1')]
    expected = dict(classifications=[
        dict(excerpt=text, category='待定事项', question='缺少已核实的章内身份')
        for text in ('师傅林渡，他命删稿', '师傅阿旧，他关门。')])
    with analyze(selected(), expected, shared=True, rounds=[(calls, 'tool_calls')], final_reply=reply) as run:
        assert run.result['result']['applied']
        assert run.payload['raw_text'] == '师傅林渡，他命删稿     师傅阿旧，他关门。'
        assert not run.after['source_identities']


def test_reference():
    basis = selected()
    evidence = Evidence(basis)
    row = evidence.query('他')['matches'][1]
    assert evidence.query(reference=row['reference'])['matches'] == [row]
    for text in (basis.raw_text, basis.raw_text.replace('阿旧', '阿林')):
        other = Evidence(basis.model_copy(update=dict(raw_text=text)))
        assert other.query(reference=row['reference']) == {'status': '引用无效'}


def test_page():
    evidence = Evidence(inputs().model_copy(update=dict(raw_text='他' * 21)))
    first = evidence.query('他')
    assert first['status'] == '仍有剩余'
    assert evidence.query('他')['status'] == '已提供'
    last = evidence.query('他', offset=first['next_offset'])
    assert last['status'] == '完整'
    assert [r['start'] for r in last['matches']] == [20]
    assert evidence.query('他', offset=-1) == dict(status='查询无效')


def test_missing_or_mismatched_feedback():
    assert reply(dict(messages=[])) == '{}'
    assert reply(dict(messages=[
        dict(role='tool', tool_call_id=key, content=json.dumps(value))
        for key, value in {
            'foreign': {'status': '引用无效'}, 'gap': {'status': '范围内无匹配', 'matches': []},
            'forged': {'status': '无权访问或参数无效'},
            '师傅': Evidence(selected()).query('师傅'), '他': Evidence(selected()).query('师傅')
        }.items()])) == '{}'
