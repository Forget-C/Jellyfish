"""查证编号按对象和种类绑定，独立于当前页、命中顺序及可见上下文。"""
from hashlib import sha256


class ClueReferences:
    """仅在任务中解析已发出的编号。接管时由经复核的工具调用重建。"""

    def __init__(self):
        self.bindings = {}

    def resolve(self, query):
        """展开请求后仍须经过原词、权限、可见候选和有效依据检查。"""
        updates = {}
        for field, kind in [('candidate_id', 'P'), ('peer_id', 'P'), ('source_id', 'S')]:
            key = getattr(query, field)
            if key in self.bindings and key.startswith(kind):
                updates[field] = self.bindings[key]
        return query.model_copy(update=updates)

    def describe(self, result, page):
        """仅索引本次可见的实体。编号本身不能让已被压缩的材料视作已提供。"""
        refs = {}

        def bind(kind, value):
            digest = sha256(value.encode()).hexdigest()
            key = kind + digest[:10]
            if self.bindings.get(key, value) != value:
                key = kind + digest[:63]
            self.bindings[key] = refs[key] = value

        for person in result['candidates']:
            bind('C', person)
        for person in result['prior']:
            bind('C', person['id'])
        for item in page.get('items', []):
            if page.get('relation') == 'direct':
                bind('R', item['id'])
            elif page.get('relation') == 'common':
                for side in ('left', 'right'):
                    bind('R', item[side]['relation']['id'])
            elif 'id' in item:
                bind('P', item['id'])
                for fact in item['facts']:
                    for group in fact['groups']:
                        for source in group['sources']:
                            bind('S', source['request_id'])
            elif 'chapter_id' in item:
                bind('S', location(item))
        for key in ('paths', 'uncertain_paths'):
            for path in page.get(key, []):
                for step in path:
                    bind('R', step['relation']['id'])
        if 'chapter_id' in page:
            bind('S', location(page))
        elif 'summary' in page:
            bind('S', f"summary:{page['index']}:{page['line']}")
        elif 'source' in page:
            bind('S', page['source']['request_id'])
        if refs:
            result['refs'] = refs


def location(item):
    """同章不同修订的事件号不可混用。"""
    target = item.get('event') or item.get('code', 'outline')
    return f"{item['chapter_id']}:{item['revision']}:{target}:{item.get('start', '')}"
