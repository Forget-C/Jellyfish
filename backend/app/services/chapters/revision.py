"""从上一次有效位置投影章节判断，定位与语义复核分开处理。"""
import re

from app.services.chapters.analysis_scope import automatic_classification
from app.services.chapters.fact_references import excluded_source, lost_participant, pending_judgment, relation_sources
from app.services.story_facts.coverage import Selection, locate_selections


def quote_context(text, start, end):
    """核对相邻语句，保留实际换行和断句。"""
    left = re.split(r'([。！？!?；;\r\n]+)', text[max(0, start - 256):start].lstrip())
    right = re.split(r'([。！？!?；;\r\n]+)', text[end:end + 256])
    return left[-3:], right[:3]


def reading_context(text, start, end):
    """已断句处的空行不改变章内判断，句中新增断行仍需核对。"""
    left, right = quote_context(text, start, end)
    for parts in (left, right):
        if len(parts) == 3:
            parts[1] = parts[1].strip('\r\n') or '\n'
    return left, right


def sentence_context(text, start, end):
    """独立提及、特征及线索按所在句核对，不因邻句内容变化失效。"""
    left, right = quote_context(text, start, end)
    return left[-1], [] if text[end - 1] in '。！？!?' else right[:2]


def locate_quote(after, quote, expected, context=quote_context):
    """先核对唯一位置。仅有重复候选时用原先语境消歧。"""
    location, = locate_selections(after, {'body': (0, len(after))}, [Selection('body', quote)])
    if location != 'ambiguous':
        return None if isinstance(location, str) else location[0]
    found = None
    pos = after.find(quote)
    while pos >= 0:
        if context(after, pos, pos + len(quote)) == expected:
            if found is not None:
                return None
            found = pos
        pos = after.find(quote, pos + 1)
    return found


def ambiguous_deletion(before, after):
    """单次删除可左右移动时，新文前后缀重叠处能来自两份原文。"""
    if len(before) <= len(after):
        return 0, 0
    right = next((i for i, (a, b) in enumerate(zip(before, after)) if a != b), len(after))
    removed = len(before) - len(after)
    left = len(after)
    while left and before[left - 1 + removed] == after[left - 1]:
        left -= 1
    return min(left, right), right


def _retained_prefix(before, after, changed):
    """仅删除完整后文或独立整行时，返回未受改动的前文边界。"""
    if len(after) >= len(before):
        return 0
    if before.startswith(after) and after.endswith(('。', '！', '？', '!', '?')):
        return len(after)
    # 同一行里出现的新否定、说明和前文改写仍须重新确认。
    cut = after.rfind('\n', 0, changed) + 1
    resume = cut + len(before) - len(after)
    if (cut and before[resume - 1] == '\n' and before[resume:] == after[cut:]
            and before[:cut].rstrip().endswith(('。', '！', '？', '!', '?'))):
        return cut
    return 0


def relocate(data, before, after):
    """唯一摘录直接平移，重复摘录用上下文消歧，无法确定则保留原锚点。"""
    if before == after:
        return data

    # 在完整句后追加独立句，不改变前句的语境。重复位置仍在全稿中核对。
    appended = after.startswith(before) and before.endswith(('。', '！', '？', '!', '?'))

    ambiguous_start, ambiguous_end = ambiguous_deletion(before, after)

    def move(row, field='excerpt', *, contextual=True, context=reading_context):
        if row.get('needs_review'):
            return dict(row)
        quote = row[field]
        old = row.get('passage_start', row['start'])
        if appended and quote not in after[len(before):] and before.startswith(quote, old):
            return dict(row)
        expected = context(before, old, old + len(quote))
        pos = locate_quote(after, quote, expected, context)
        if pos is None or (ambiguous_start <= pos and pos + len(quote) <= ambiguous_end):
            return dict(row, needs_review=True)
        item = dict(row, start=row['start'] + pos - old, end=row['end'] + pos - old)
        if contextual and context(after, pos, pos + len(quote)) != expected:
            item['needs_review'] = True
        if 'passage_start' in row:
            item['passage_start'] = pos
        return item

    # 先迁移注解，再按改稿前的精确位置与身份检查事件。保留同一所指的独立支持。
    broken = set()
    supported = set()

    retained = _retained_prefix(before, after, ambiguous_end)
    names = {}
    for person in (data.get('identity_reading') or {}).get('identities', []):
        names.setdefault(person['name'], []).append(person['id'])

    def reference(row, owner=None):
        from app.services.chapters.reference_support import retain_support
        # 仅同句直接支持、没有同名歧义的具名提及可在删去后文时只核对前文和本句。
        # 代词、跨句支持和反证仍核对相邻语境。
        ids = names.get(row['excerpt'], [])
        direct = (row['end'] <= retained and row['start'] < ambiguous_start
                  and len(ids) == 1 and ids == ([owner] if owner else row.get('targets'))
                  and after.startswith(row['excerpt'], row['start']) and row.get('evidence') and all(
                      not c.get('purpose') and c['start'] <= row['start'] and row['end'] <= c['end'] <= retained
                      and after.startswith(c['excerpt'], c['start'])
                      and not re.search(r'[。！？!?；;\r\n]', c['excerpt'][:-1]) for c in row['evidence']))
        item = dict(row) if direct else move(row)
        # 删除重复提及后，唯一剩下的同名词可能已有独立指代，不能把失效注解移到它上面。
        if (item.get('needs_review') and item['start'] != row['start']
                and before.count(row['excerpt']) > 1):
            item = dict(row, needs_review=True)
        if row.get('evidence'):
            item['evidence'] = [dict(c) if direct else move(c) for c in row['evidence']]
            # 即使两段内部没变，依据从指代之前移到之后仍需核对。
            for old, new in zip(row['evidence'], item['evidence'], strict=True):
                if (old['start'] < row['start']) != (new['start'] < item['start']):
                    new['needs_review'] = True
            if not retain_support(item, lambda c: c.get('needs_review')):
                item['needs_review'] = True
        target = broken if item.get('needs_review') else supported
        for key in [owner] if owner else row.get('targets', []):
            target.add((row['start'], row['end'], key))
        return item

    def local_fact(row, field='excerpt'):
        return move(row, field, context=sentence_context)

    def relation(row):
        # 暂停组可能仍保留已删的合读引文，不能拿旧坐标读取本次改稿前的文本。
        if row.get('needs_review'):
            return dict(row)
        # 关系依据和支持它的事件可能在不同位置，各自定位后平移事件内的两端。
        item = local_fact(row)
        if row.get('joint_sources'):
            item['joint_sources'] = []
            for origin in row['joint_sources']:
                moved = local_fact(dict(origin, end=origin['start'] + len(origin['excerpt'])))
                if moved.get('needs_review'):
                    item['needs_review'] = True
                item['joint_sources'].append(dict(origin, start=moved['start']))
        if row.get('event_links'):
            item['event_links'] = []
            for ref in row['event_links']:
                moved = move(dict(ref, end=ref['start'] + len(ref['excerpt'])), contextual=False)
                if moved.get('needs_review'):
                    item['needs_review'] = True
                delta = moved['start'] - ref['start']
                item['event_links'].append(dict(ref, start=moved['start'],
                    source_start=ref['source_start'] + delta, target_start=ref['target_start'] + delta))
        return item

    def classification(row):
        # 自动分类只按所在句计算分析缺口，人工分类还要核对相邻断行。
        return local_fact(row) if automatic_classification(row) else move(row, context=quote_context)

    def source_mention(row):
        item = local_fact(row)
        if question := row.get('question'):
            item['question'] = dict(question, counterevidence=[local_fact(c) for c in question['counterevidence']])
        item['candidates'] = [dict(c, evidence=local_fact(c['evidence'])) for c in row['candidates']]
        return item

    def mention(row):
        item = local_fact(row)
        if row.get('clues'):
            item['clues'] = [local_fact(c, 'quote') for c in row['clues']]
        return item

    def identity(row):
        item = move(row, contextual=row.get('source') == 'automatic', context=sentence_context)
        if row.get('evidence'):
            item['evidence'] = [local_fact(cite) for cite in row['evidence']]
            if any(new.get('needs_review') or (old['start'] < row['start']) != (new['start'] < item['start'])
                   for old, new in zip(row['evidence'], item['evidence'], strict=True)):
                item['needs_review'] = True
        for key in ('roles', 'role_questions'):
            if row.get(key):
                item[key] = [local_fact(cite) for cite in row[key]]
        if row.get('aliases'):
            item['aliases'] = [local_fact(alias) for alias in row['aliases']]
        if row.get('references'):
            item['references'] = [reference(ref, row.get('id')) for ref in row['references']]
        return item

    def comparison(row):
        item = local_fact(row)
        for side in ('left', 'right'):
            item[side] = local_fact(row[side])
            if item[side].get('needs_review'):
                item['needs_review'] = True
        return item

    def event(row):
        linked = re.search(r'随后|接着|次日|翌日|之后|此前|紧接|承接|^(他|她|它)', row['excerpt'] + row['story_time'])
        item = move(row, contextual=bool(linked))
        # 主句完整移动时，句内重复的动词和人名保持相对位置。另处回忆按自身出处定位。
        delta = item['start'] - row['start']

        def within(quote):
            if 'start' not in quote:
                return quote
            shifted = dict(quote, start=quote['start'] + delta, end=quote['end'] + delta)
            if quote.get('states'):
                shifted['states'] = [within(state) for state in quote['states']]
            return shifted

        for key in ('steps', 'participants'):
            if row.get(key):
                item[key] = [within(quote) for quote in row[key]]
        for old, moved in zip(row.get('participants', []), item.get('participants', []), strict=True):
            if (old.get('start'), old.get('end'), old.get('identity_id')) in broken:
                moved.update(needs_review=True, reference_issue='归属待核对')
        if row.get('causes'):
            item['causes'] = []
            for cause in row['causes']:
                basis = local_fact(cause)
                basis['sources'] = [local_fact(ref) for ref in cause['sources']]
                if any(ref.get('needs_review') for ref in basis['sources']):
                    basis['needs_review'] = True
                item['causes'].append(basis)
        if heard := row.get('reception'):
            item['reception'] = dict(within(heard), basis=within(heard['basis']))
            if proof := heard.get('understanding'):
                item['reception']['understanding'] = within(proof)
        if view := row.get('cognition'):
            item['cognition'] = dict(within(view), basis=within(view['basis']))
        if row.get('statement'):
            item['statement'] = within(row['statement'])
            if basis := row['statement'].get('intent_basis'):
                item['statement']['intent_basis'] = within(basis)
        if row.get('outcome'):
            item['outcome'] = within(row['outcome'])
        for key in ('accounts', 'time_links'):
            if not row.get(key):
                continue
            item[key] = [local_fact(quote) for quote in row[key]]
            # 另一次叙述失效只暂停该处引文。时间参照仍约束主事件。
            if key == 'time_links' and any(quote.get('needs_review') for quote in item[key]):
                item['needs_review'] = True
        # 明确写出的人名从事件后移到事件前，或其揭示出处消失，原限制需要重新核对。
        if row.get('restriction'):
            for person in data.get('identities', []) + data.get('mentions', []):
                if person['name'] in row['restriction']:
                    source = move(person)
                    if source.get('needs_review') or (source['start'] < item['start']) != (person['start'] < row['start']):
                        item['needs_review'] = True
        return item

    def confirmation(row):
        moved = identity(row)
        if row['kind'] == 'basis':
            evidence = [local_fact(cite) for cite in row['value']['evidence']]
            moved['value'] = dict(row['value'], evidence=evidence)
            if any(cite.get('needs_review') for cite in evidence):
                moved['needs_review'] = True
        return moved

    result = dict(data)
    for key in ('confirmations', 'retained'):
        if data.get(key):
            result[key] = [confirmation(row) for row in data[key]]
    if data.get('fact_waits'):
        waits = []
        for row in data['fact_waits']:
            moved = local_fact(row)
            delta = moved['start'] - row['start']
            anchor = row['anchor']
            moved['anchor'] = dict(anchor, start=anchor['start'] + delta, end=anchor['end'] + delta)
            waits.append(moved)
        result['fact_waits'] = waits
    if groups := data.get('story_roles'):
        result['story_roles'] = {}
        for key, group in groups.items():
            roles = [local_fact(role) for role in group['roles']]
            valid = {role['id'] for role in roles if not role.get('needs_review')}
            links = [local_fact(link) for link in group['links']]
            for link in links:
                if link.get('needs_review') or link['role_id'] not in valid:
                    link['role_id'] = None
            result['story_roles'][key] = dict(roles=roles, links=links)
    if reading := data.get('identity_reading'):
        result['identity_reading'] = dict(reading, complete=False,
                                          identities=[identity(row) for row in reading['identities']],
                                          questions=[move(row) for row in reading.get('questions', [])],
                                          empty=[move(row) for row in reading.get('empty', [])])
        if reading.get('withdrawn'):
            result['identity_reading']['withdrawn'] = [move(row) for row in reading['withdrawn']]
        if reading.get('corrections'):
            changes = []
            for entry in reading['corrections']:
                moved = {key: [local_fact(row) for row in entry[key]]
                         for key in ('resolved', 'remaining', 'moves', 'conflicts')}
                changes.append(dict(entry, **moved, evidence=[comparison(link) for link in entry['evidence']]))
            result['identity_reading']['corrections'] = changes
        if reading.get('comparisons'):
            result['identity_reading']['comparisons'] = [comparison(row) for row in reading['comparisons']]
    if before.strip() != after.strip() and data.get('analyzed'):
        result['needs_update'] = True
    for key, locate in [('source_mentions', source_mention), ('mentions', mention), ('references', reference),
                        ('identities', identity), ('classifications', classification), ('relations', relation),
                        ('features', local_fact)]:
        if data.get(key):
            result[key] = [locate(row) for row in data[key]]
    broken.difference_update(supported)
    if data.get('events'):
        result['events'] = [event(row) for row in data['events']]
    if data.get("outline"):
        result["outline"] = check_outline(result, event=event, relation=relation)
    return result


def check_outline(data, *, event=None, relation=None):
    """只对照成文时可见的因果，其余事实仍须完整相符。"""
    def present(key, item):
        for current in data.get(key, []):
            if current == item:
                return True
            if key == 'events' and 'causes' in item and current.get('causes'):
                if (dict(current, causes=item['causes']) == item
                        and all(link in current['causes'] for link in item['causes'])):
                    return True
        return False

    def check(row):
        result = dict(row)
        result.pop('proposal', None)
        for key, move in (('events', event), ('relations', relation)):
            if not row.get(key):
                continue
            sources = [move(item) if move else item for item in row[key]]
            result[key] = sources
            if any(not present(key, item) or item.get('needs_review') or item.get('pending_review')
                   or item.get('reference_issue') or item.get('support_issue')
                   or lost_participant(item) or pending_judgment(item)
                   or any(excluded_source(data.get('classifications', []), span) for span in relation_sources(item))
                   for item in sources):
                result['needs_review'] = True
        if proposal := row.get('proposal'):
            candidate = check(proposal)
            if 'items' in proposal:
                candidate['items'] = [check(item) for item in proposal['items']]
            if not candidate.get('needs_review') and not any(
                    item.get('needs_review') for item in candidate.get('items', [])):
                result['proposal'] = candidate
        return result

    outline = check(data['outline'])
    if outline.get('items'):
        outline['items'] = [check(row) for row in outline['items']]
    return outline
