"""从上一次有效位置投影章节判断，定位与语义复核分开处理。"""
import re


def preceding(text, start):
    """保留当前句及上一动作，段首承接也要检查。"""
    parts = re.split(r'[。！？!?；;]', text[max(0, start - 256):start])
    return ''.join(''.join(parts[-2:]).split())


def relocate(data, before, after):
    """唯一摘录直接平移，重复摘录用上下文消歧，无法确定则保留原锚点。"""
    same_words = ''.join(before.split()) == ''.join(after.split())
    if same_words:
        positions = dict(zip((i for i, char in enumerate(before) if not char.isspace()),
                             (i for i, char in enumerate(after) if not char.isspace()), strict=True))

    def move(row, field='excerpt'):
        if row.get('needs_review'):
            return dict(row)
        quote = row[field]
        old = row.get('passage_start', row['start'])
        if same_words and all(i in positions for i in (old, old + len(quote) - 1, row['start'], row['end'] - 1)):
            first = positions[old]
            last = positions[old + len(quote) - 1] + 1
            item = dict(row, start=positions[row['start']], end=positions[row['end'] - 1] + 1)
            item[field] = after[first:last]
            if 'passage_start' in row:
                item['passage_start'] = first
            return item
        pos = after.find(quote)
        if pos >= 0 and after.find(quote, pos + 1) >= 0:
            left = preceding(before, old)
            right = re.split(r'[。！？!?；;]', before[old + len(quote):old + len(quote) + 32])[0].strip()
            matches = []
            contextual = []
            while pos >= 0:
                if (not right or after.startswith(right, pos + len(quote))) and (right or preceding(after, pos) == left):
                    matches.append(pos)
                    if preceding(after, pos) == left:
                        contextual.append(pos)
                pos = after.find(quote, pos + 1)
            matches = contextual or matches
            pos = matches[0] if len(matches) == 1 else -1
        if pos < 0:
            return dict(row, needs_review=True)
        item = dict(row, start=row['start'] + pos - old, end=row['end'] + pos - old)
        if 'passage_start' in row:
            item['passage_start'] = pos
        return item

    def reference(row):
        item = move(row)
        if row.get('evidence'):
            item['evidence'] = [move(c) for c in row['evidence']]
        if preceding(before, row['start']) != preceding(after, item['start']):
            item['needs_review'] = True
        return item

    def mention(row):
        item = move(row)
        if row.get('clues'):
            item['clues'] = [move(c, 'quote') for c in row['clues']]
        return item

    def identity(row):
        item = move(row)
        if row.get('aliases'):
            item['aliases'] = [move(alias) for alias in row['aliases']]
        if row.get('references'):
            item['references'] = [reference(ref) for ref in row['references']]
        return item

    def event(row):
        item = move(row)
        # 明确写出的人名从事件后移到事件前，或其揭示出处消失，原限制需要重新核对。
        if row.get('restriction'):
            for person in data.get('identities', []) + data.get('mentions', []):
                if person['name'] in row['restriction']:
                    source = move(person)
                    if source.get('needs_review') or (source['start'] < item['start']) != (person['start'] < row['start']):
                        item['needs_review'] = True
        if re.search(r'随后|接着|次日|翌日|之后|此前|紧接|承接|^(他|她|它)', row['excerpt'] + row['story_time']):
            if preceding(before, row['start']) != preceding(after, item['start']):
                item['needs_review'] = True
        return item

    result = dict(data)
    if not same_words and data.get('analyzed'):
        result['needs_update'] = True
    for key, locate in [('mentions', mention), ('references', reference), ('events', event), ('features', move),
                        ('identities', identity), ('classifications', move)]:
        if data.get(key):
            result[key] = [locate(row) for row in data[key]]
    return result
