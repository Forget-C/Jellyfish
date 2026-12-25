"""逐处核对事实的必要所指，只记录待辨出处和缺口，不构造各候选的剧情。"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .analysis_scope import covered
from .reference_use import reference_use


class Anchor(BaseModel):
    """原文字符位置，不按字面匹配其他同名提及。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    start: int = Field(ge=0)
    excerpt: str = Field(pattern=r'\S')

    def locate(self, text):
        end = self.start + len(self.excerpt)
        if text[self.start:end] != self.excerpt:
            raise ValueError('待辨出处不符')
        return dict(start=self.start, end=end, excerpt=self.excerpt)


class IdentityClue(BaseModel):
    """只向创作者交回疑问，候选不构成新的指代。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    reason: str = Field(pattern=r'\S')
    impact: str = Field(pattern=r'\S')
    candidates: list[str] = []
    counter: str | None = Field(default=None, pattern=r'\S')


class Dependency(Anchor):
    """不用猜出身份即可指出关键缺口。"""
    anchor: Anchor
    clue: IdentityClue | None = None
    need: Literal['行动', '关系', '具体阶段', '状态']


def fact_chapter(inputs):
    return dict(raw_text=inputs.raw_text, source_identities=inputs.identities,
                understanding={key: inputs.prior.get(key, []) for key in ('references', 'source_mentions')})


def check_reference(chapter, anchor, need):
    """指代优先。只有未作指代注解的直接称谓才可回到身份锚点。"""
    # 集体行动可指向群体本身。仍须只有一个目标，不能展开为成员或选择其中一人。
    purpose = {'具体阶段': '具体阶段', '行动': '身份'}.get(need, '唯一主体')
    use = reference_use(chapter, anchor, purpose)
    targets = set(use.targets)
    if use.status == '未处理' and need != '具体阶段':
        targets = {person['id'] for person in chapter['source_identities']
                   for item in [person, *person.get('aliases', [])] if not item.get('needs_review')
                   and (item['start'], item['end']) == (anchor['start'], anchor['end'])}
    return use, targets


def receipt_start(chapter, recipient, outcome):
    """结果分句重述接收人时，只沿用已核对为同一身份的该处指代。"""
    text = chapter['raw_text']
    start = recipient['end']
    if text[start:start + 1] not in ('，', ',') or outcome['start'] != start + 1:
        return start
    name = recipient['excerpt']
    if not outcome['excerpt'].startswith(name):
        return start
    anchor = dict(start=start + 1, end=start + 1 + len(name), excerpt=name)
    if check_reference(chapter, anchor, '行动')[1] != {recipient['identity_id']}:
        return None
    return anchor['end']


def wait_for(span, need, use):
    status = use.uncertainty or ('未处理' if use.status == '未处理' else '待核对')
    return dict(span, need=need, anchor=use.source, status=status, reason=use.reason)


def relation_sources(row):
    """合读摘录没有结束位置，以字符而非字节计算。"""
    yield row
    for source in [*row.get('joint_sources', []), *row.get('event_links', [])]:
        yield dict(source, end=source['start'] + len(source['excerpt']))


def lost_participant(event):
    """迁移后有些事件只在参与者上标记所指失效。"""
    return any(row.get('needs_review') or row.get('reference_issue')
               for row in event.get('participants', []))


def pending_judgment(event):
    """未决的人工判断不能充当完成证据。"""
    return any(row.get('pending_review') for row in event.get('judgments', {}).values())


def excluded_source(classifications, span):
    """局部排除优先于覆盖整段的分类，合读出处须逐个核对。"""
    return any(not row.get('needs_review') and '剧情事实' in row.get('exclude', [])
               and row['start'] < span['end'] and span['start'] < row['end'] for row in classifications)


def fact_source(inputs, span, categories=('剧情正文', '背景设定'), action=None):
    """可读背景不等于事实依据。局部排除优先于覆盖整段的其他分类。"""
    if not covered(span, inputs.authorized) or excluded_source(inputs.classifications, span):
        return False
    eligible = False
    for row in inputs.classifications:
        if row.get('needs_review') or inputs.raw_text[row['start']:row['end']] != row['excerpt']:
            continue
        if row['start'] >= span['end'] or span['start'] >= row['end']:
            continue
        if row['start'] <= span['start'] and span['end'] <= row['end'] and not row.get('question'):
            if row['category'] in categories or (action and row['category'] == '连续性说明'
                                                 and row.get('scope') and action in span['excerpt']):
                eligible = True
    return eligible


def declared_wait(inputs, item):
    dependency = Dependency.model_validate(item)
    span = dependency.locate(inputs.raw_text)
    anchor = dependency.anchor.locate(inputs.raw_text)
    if not covered(anchor, [(span['start'], span['end'])]) or not fact_source(inputs, span):
        raise ValueError('待辨位置或分类不符')
    use, targets = check_reference(fact_chapter(inputs), anchor, dependency.need)
    if clue := dependency.clue:
        known = {row['id'] for row in inputs.identities}
        if not known.issuperset(clue.candidates) or len(set(clue.candidates)) != len(clue.candidates):
            raise ValueError('候选须为本章不同身份')
        if clue.counter and clue.counter not in dependency.excerpt:
            raise ValueError('反证须摘自待核对原句')
        if targets and not clue.counter:
            raise ValueError('已有所指须交回反证')
        return dict(span, need=dependency.need, anchor=anchor, status='身份线索', reason=clue.reason,
                    clue=clue.model_dump(exclude={'reason'}, exclude_none=True), prior_targets=sorted(targets))
    if len(targets) == 1:
        raise ValueError('此处所指已明确')
    return wait_for(span, dependency.need, use)


def in_scope(inputs, wait):
    """指定对象时仅允许该处实际指向或列作候选的对象，不凭同句出现放行。"""
    target = inputs.fact_target
    if not target:
        return True
    if target.span and not covered(wait, [(target.span.start, target.span.end)]):
        return False
    if not target.identity_id:
        return True
    anchor = wait['anchor']
    use, targets = check_reference(fact_chapter(inputs), anchor, '行动')
    if use.status == '依赖未决':
        for row in inputs.prior.get('references', []):
            if not row.get('needs_review') and all(row[key] == anchor[key] for key in ('start', 'end', 'excerpt')):
                targets.update(row['targets'])
                targets.update(row.get('candidates', []))
    return target.identity_id in targets


def resolved_waits(inputs):
    """仅提示已有所指足以补做的位置。实际采用对应事实后才移除缺口。"""
    chapter = fact_chapter(inputs)
    for row in inputs.prior.get('fact_waits', []):
        if (row.get('needs_review') or not fact_source(inputs, row) or not in_scope(inputs, row)
                or inputs.raw_text[row['start']:row['end']] != row['excerpt']):
            continue
        _, targets = check_reference(chapter, row['anchor'], row['need'])
        if len(targets) == 1 and targets != set(row.get('prior_targets', [])):
            yield row


def defer_identity_clues(inputs, resolved, waits, events, relations):
    """同一提及尚未交回上游处理时，不能用旧所指抵消反证。"""
    for row in inputs.prior.get('fact_waits', []):
        if not row.get('clue') or row in resolved or row.get('needs_review'):
            continue
        if not fact_source(inputs, row) or not in_scope(inputs, row):
            continue
        if not any(w.get('clue') and w['anchor'] == row['anchor'] and w['need'] == row['need'] for w in waits):
            waits.append(row)
    for row in waits:
        if not row.get('clue'):
            continue
        anchor = row['anchor']
        if row['need'] == '关系':
            relations[:] = [link for link in relations if not (
                link['start'] <= anchor['start'] and anchor['end'] <= link['end']
                and set(row['prior_targets']).intersection((link['source'], link['target'])))]
        else:
            events[:] = [event for event in events if not any(
                p.start == anchor['start'] and p.end == anchor['end'] for p in event.participants)]

    # 联动关系引用已核实过的事件。移除其中之一时，不能留下指向缺失事件的端点。
    retained = {(event.start, event.excerpt, event.action) for event in events}
    relations[:] = [link for link in relations if all(
        (ref['start'], ref['excerpt'], ref['action']) in retained for ref in link.get('event_links', []))]


def merge_waits(current, result):
    """补做同一处行动不影响同句其他角色或状态疑问。"""
    rows = list(current.get('fact_waits', []))
    for event in result.get('events', []):
        anchors = {(p['start'], p['end']) for p in event['participants'] if 'start' in p}
        rows = [row for row in rows if row['need'] != '行动' or row['start'] != event['start']
                or row['end'] != event['end'] or (row['anchor']['start'], row['anchor']['end']) not in anchors]
    rows = [row for row in rows if row not in result.get('settled_waits', [])]
    for item in result.get('fact_waits', []):
        rows = [row for row in rows if any(row[k] != item[k] for k in ('start', 'end', 'anchor', 'need'))]
        rows.append(item)
    if rows or 'fact_waits' in current:
        current['fact_waits'] = rows
