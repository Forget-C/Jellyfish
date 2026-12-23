"""任务内补交结构化认知，按所指事件内的对象与剧情范围重验。"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.story_relations import Endpoint
from app.services.story_facts.conflicts import Ownership, check_ownership
from app.services.story_facts.information import Cognition
from app.services.story_facts.periods import StoryTime
from app.services.story_facts.relations import chapter_relation


class ReviewBasis(BaseModel):
    """source 为当前原文窗口内从零计数的证据事件。"""
    model_config = ConfigDict(extra='forbid', strict=True, frozen=True)
    source: int = Field(ge=0)
    subject: str
    target: str
    actor: str
    stance: Literal['相信', '误认']

    def check(self, events, index):
        """核对所引认知及两端的原文定位。语义真实性仍需人工读证。"""
        if self.source >= len(events):
            raise ValueError('无此事件')
        source = events[self.source]
        event = events[index]
        names = {p.ref: p.name for p in event.participants}
        ends = [names.get(ref) for ref in (self.subject, self.target)]
        if not self.actor or self.actor not in source.excerpt or not any(
                b.character == self.actor and all(n and n in b.belief and n in source.excerpt for n in ends)
                for b in source.beliefs):
            raise ValueError('未定位认知')
        link = chapter_relation('owns', Endpoint(self.subject, 'person'), Endpoint(self.target, 'object'))
        thought = Cognition(actor=self.actor, time=source.story_time, stance=self.stance, basis=source.excerpt)
        facts = {'关系': Ownership(link, _when(event), event.excerpt),
                 '认知': Ownership(link, _when(source), source.excerpt, thought)}
        result = check_ownership(facts, identities={self.actor, self.subject, self.target})
        return dict(**self.model_dump(), evidence=[source.start, source.end],
                    outcome='冲突' if result.conflicts else '范围待查' if result.pending_scope else '无冲突')


def _when(event):
    return StoryTime({'昨天': -1, '现在': 0, '明天': 1}.get(event.story_time),
                     anchor='当前日', layer=event.layer, condition=event.restriction or '')


def affected_slots(rows, review):
    """同一事件同物只有一对交替时，旧归属结束与新归属成立共同待查。"""
    if review['outcome'] == '无冲突':
        return []
    changes = [k for k, row in enumerate(rows) if isinstance(row, dict)
               and row.get('kind') == 'owns' and row.get('target') == review['target']
               and row.get('status') in ('成立', '结束')]
    matched = [k for k in changes if rows[k]['status'] == '成立' and rows[k].get('subject') == review['subject']]
    if matched and all(k in matched or rows[k]['status'] == '结束' for k in changes):
        return changes
    return matched


def needs_review(events, index, link, reviews):
    """同一剧情范围的认知提到双方时要求逐条复核，不猜测认知真假。"""
    if link.kind != 'owns' or link.status != '成立':
        return False
    event = events[index]
    names = {p.ref: p.name for p in event.participants}
    endpoints = names[link.subject], names[link.target]
    checked = {(row['source'], row['actor']) for row in reviews
               if row['event'] == index and row['subject'] == link.subject and row['target'] == link.target}
    for source, other in enumerate(events):
        if (event.layer, event.story_time, event.restriction) != (other.layer, other.story_time, other.restriction):
            continue
        for belief in other.beliefs:
            if (source, belief.character) not in checked and all(name in belief.belief for name in endpoints):
                return True
    return False
