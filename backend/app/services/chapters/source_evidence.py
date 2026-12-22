"""只在一次执行内还原逐字查证的短引用。"""
from secrets import token_urlsafe


class Evidence:
    """按授权片段分别搜索，任何上下文都不跨越片段边界。"""

    def __init__(self, inputs):
        self.text = inputs.raw_text
        self.spans = tuple((a, b) for a, b in (inputs.authorized or [(0, len(self.text))]))
        self.references = {}
        self.pages = {}

    def query(self, query='', reference='', offset=0):
        """按字面查找，或回读本次执行已经发出的短引用。"""
        if reference and not query and offset == 0:
            row = self.references.get(reference)
            return dict(status='完整', matches=[row]) if row else dict(status='引用无效')
        if reference or not query.strip() or not 0 <= offset <= len(self.text):
            return dict(status='查询无效')
        if (query, offset) in self.pages:
            return dict(status='已提供', **self.pages[query, offset])
        matches = []
        for a, b in self.spans:
            start = self.text.find(query, max(offset, a), b)
            while start >= 0:
                if len(matches) == 20:
                    self.pages[query, offset] = dict(references=[r['reference'] for r in matches], next_offset=start)
                    return dict(status='仍有剩余', matches=matches, next_offset=start)
                end = start + len(query)
                key = token_urlsafe(9)
                row = dict(start=start, end=end, excerpt=query, reference=key,
                           context=self.text[max(a, start - 32):min(b, end + 32)])
                self.references[key] = row
                matches.append(row)
                start = self.text.find(query, start + 1, b)
        if matches:
            self.pages[query, offset] = dict(references=[r['reference'] for r in matches])
        return dict(status='完整' if matches else '范围内无匹配', matches=matches)
