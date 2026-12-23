"""每条因果只解释一次结果。单独暂缓不完整或循环的联系。"""
from collections import Counter, defaultdict

from app.services.story_facts.causes import Link, Occurrence
from app.services.story_facts.periods import StoryTime

from .analysis_scope import covered
from .fact_references import Anchor, fact_source


def locate_causes(inputs, causes):
    """整句依据与其引用的各行动分开定位。"""
    if not isinstance(causes, list):
        raise ValueError('因果须逐条提交')
    located = []
    for cause in causes:
        basis = Anchor(start=cause['start'], excerpt=cause['excerpt']).locate(inputs.raw_text)
        target = inputs.fact_target
        if not fact_source(inputs, basis, ('剧情正文',)) or (
                target and target.span and not covered(basis, [(target.span.start, target.span.end)])):
            raise ValueError('因果依据须在目标正文内')
        sources = [dict(ref, **Anchor(start=ref['start'], excerpt=ref['excerpt']).locate(inputs.raw_text))
                   for ref in cause['sources']]
        located.append(dict(cause, **basis, sources=sources))
    return located


def _key(row):
    return row['start'], row['excerpt'], row['action']


def _supported(result, cause, counts, layer):
    """不得借用另一次发生。因果依据要覆盖全部端点，不能只有结果。"""
    def point(row):
        if (counts[_key(row)] != 1 or layer[_key(row)] != result['layer']
                or not cause['start'] <= row['start'] < row['end'] <= cause['end']):
            raise ValueError('事件在本次依据内不唯一')
        return Occurrence(str(_key(row)), 'event', result['layer'], StoryTime(None))

    try:
        sources = tuple(point(ref) for ref in cause['sources'])
        Link(sources, point(result), cause['meaning'])
        return len(set(sources)) == len(sources) and cause['excerpt'] != result['action']
    except ValueError:
        return False


def _reaches(edges, source, result):
    pending = [source]
    seen = set()
    while pending:
        node = pending.pop()
        if node == result:
            return True
        if node not in seen:
            seen.add(node)
            pending.extend(edges[node])
    return False


def check_causes(events, prior):
    """先建全批依赖，再检查回路。已有判断参与查环但不会被新联系撤销。"""
    rows = [event.model_dump() for event in events]
    counts = Counter(map(_key, rows))
    layer = {_key(row): row['layer'] for row in rows}
    edges = defaultdict(set)
    for row in prior:
        if not row.get('needs_review') and row.get('action'):
            for cause in row.get('causes', []):
                if not cause.get('needs_review'):
                    edges[_key(row)].update(map(_key, cause['sources']))
    candidates = []
    for event, row in zip(events, rows):
        for cause, link in zip(row.get('causes', []), event.causes):
            if _supported(row, cause, counts, layer):
                edges[_key(row)].update(map(_key, cause['sources']))
                candidates.append((event, link, row, cause))
        event.causes = []
    for event, link, row, cause in candidates:
        if not any(_reaches(edges, _key(ref), _key(row)) for ref in cause['sources']):
            event.causes.append(link)
    return [dict(start=row['start'], excerpt=row['excerpt'], need='核对因果依据与共同条件')
            for row, event in zip(rows, events) if len(row.get('causes', [])) > len(event.causes)]
