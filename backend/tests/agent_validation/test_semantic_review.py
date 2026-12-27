"""T01、T08、T19 在独立读证后合并同一判断的异处反证。"""
import json

from .test_fact_batches import facts_task


def test_later_counter_survives_different_evidence_group():
    first = '阿旧拥有怀表。'
    last = '前文只是转述，阿旧对怀表只有代管权。'
    identities = [dict(unit=1, name=name, excerpt='阿旧拥有' if kind == 'person' else '拥有怀表', reason='直接出现',
                       attributes=dict(kind=kind), aliases=[dict(unit=1, excerpt=name, occurrence=1)])
                  for name, kind in [('阿旧', 'person'), ('怀表', 'object')]]
    with facts_task(first + last, identities) as (read, analyze, _, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        claim = dict(code='owns', source=ids['阿旧'], target=ids['怀表'], start=0, excerpt=first, scope='现实')
        counter = dict(start=len(first), excerpt=last)
        replies.extend([
            (json.dumps(dict(relations=[claim])), 'stop'),
            ('{}', 'stop'),
            (json.dumps(dict(findings=[
                dict(claim=claim, kind='客观归属', reason='首句明示', counter=[]),
                dict(claim=dict(claim, joint_sources=[counter]), kind='转述', reason='后文澄清', counter=[counter]),
            ])), 'stop'),
        ])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task
        assert len(receipts) == 5
        gap, = json.loads(receipts[3]['request']['messages'][-1]['content'])['coverage_gaps']
        assert gap['excerpt'] == last and gap['reserved_reviews'] == 1
        blind = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert blind['raw_text'] == first + last and 'relations' not in blind
        assert blind['review_spans'] == [[0, len(first)]]
        saved, = read()['understanding']['relations']
        assert saved.get('pending_review'), saved
        stage, = task['result']['stages']
        review, = stage['ownership_reviews']
        assert not review['adopted'] and review['counter'][0]['excerpt'] == last
        assert review['kind'] == '待辨' and not stage['semantic_checked']
        assert not task['result']['goal']['complete']
