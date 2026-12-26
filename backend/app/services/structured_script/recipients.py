"""按已核实的转换出处检查人工交接决定，不读取或更新故事层。"""
from collections import Counter

from fastapi import HTTPException


def _mapped_items(proof, row, items):
    """只追踪该次交接和明确依赖该物件的内容，移出项不继续支配剧本。"""
    event = row['fact']
    transfer = event['transfer']
    names = {p.get('identity_id'): p['name'] for p in event['participants']}
    targets = set(row['targets'])
    related = {edge['target'] for edge in proof.get('continuity', [])
               if edge['kind'] == '持有' and edge['source'] in targets
               and edge['subject'] == names.get(transfer['item'])}
    for link in proof['links']:
        key = link['target']
        if key not in items or key not in targets | related:
            continue
        for item, members in items[key]:
            if link['field'] != item['kind']:
                continue
            span = item.get('piece') or link
            mentions = [ref for ref in proof['references'] if ref.get('targets') == [transfer['started']]
                        and span['start'] <= ref['start'] < ref['end'] <= span['end']]
            if mentions:
                yield item, members, mentions, key in related


def _matches(item, members, mentions, old, recipient):
    """接收和接住可在同项出现两次，不能用一次名字命中抵消另一处矛盾。"""
    names = {members[key].get('identity_id'): members[key]['name'] for key in item.get('participant_ids', [])}
    if recipient not in names or (old != recipient and old in names):
        return False
    required = Counter(ref['excerpt'] if old == recipient else names[recipient] for ref in mentions)
    return all(item['text'].count(word) >= count for word, count in required.items())


def _check_event(proof, row, items, edit):
    transfer = row['fact']['transfer']
    old = transfer['started']
    pending = set(edit['pending']) if edit else set()
    recipient = edit['started'] if edit else old
    if edit and (recipient in transfer.values() or len(pending) != len(edit['pending'])):
        raise HTTPException(422, '请核对剧本接收人和交接未决范围')
    direct = False
    for item, members, mentions, related in _mapped_items(proof, row, items):
        if related and item['id'] in pending:
            pending.remove(item['id'])
            continue
        direct |= not related
        if not _matches(item, members, mentions, old, recipient):
            raise HTTPException(422, '请核对接收人、持有变化和后场，再保存剧本。')
    if pending or (edit and not direct):
        raise HTTPException(422, '交接决定缺少对应动作或未决范围无效')


def validate_recipients(script):
    """人工调整覆盖转换中的原判。不得以无关项作为暂停范围，或丢掉同步决定。"""
    proof = script.get('conversion') or {}
    edits = script.get('recipient_edits', [])
    decisions = {edit['event_index']: edit for edit in edits}
    if len(decisions) != len(edits):
        raise HTTPException(422, '同次交接只能决定一次')
    items = {}
    for scene in script['scenes']:
        members = {p['id']: p for p in scene.get('participants', [])}
        for item in scene['items']:
            original = (item.get('piece') or {}).get('original', item['id'])
            items.setdefault(original, []).append((item, members))
    for index, row in enumerate(proof.get('events', [])):
        if row['fact'].get('transfer'):
            _check_event(proof, row, items, decisions.pop(index, None))
    if decisions:
        raise HTTPException(422, '交接决定与原事件不符')
