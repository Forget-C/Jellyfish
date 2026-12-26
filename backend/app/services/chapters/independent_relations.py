"""独立对象关系沿用项目关系含义，引用本章身份。"""
import re
from datetime import date

from app.services.story_facts.periods import Period, StoryTime
from app.core.contracts.chapter_relations import RelationClaim
from app.core.story_relations import Endpoint, relations
from app.services.chapters.analysis_scope import covered
from app.services.chapters.fact_references import fact_chapter, fact_source, wait_for
from app.services.chapters.reference_use import reference_use
from app.services.directing.errors import DirectingOutputError
from app.services.story_facts.relations import chapter_relation


def _endpoints(inputs, span):
    """两端须在原句有实际身份锚点、别名或已确定指代，不按名称推断。"""
    def valid(row):
        return (not row.get('needs_review') and covered(row, inputs.authorized)
                and inputs.raw_text[row['start']:row['end']] == row['excerpt'])

    chapter = fact_chapter(inputs)
    unresolved = {}
    rows = [*inputs.prior.get('references', []),
            *(row for person in inputs.identities for row in person.get('references', []))]
    references = set()
    annotated = set()
    for row in rows:
        if not covered(row, [span]):
            continue
        annotated.add((row['start'], row['end']))
        use = reference_use(chapter, row, '身份')
        if use.status == '可用' and len(use.targets) == 1 and all(map(valid, use.evidence)):
            references.update(use.targets)
        elif use.status == '依赖未决' and not row.get('needs_review'):
            for key in [*row.get('targets', []), *row.get('candidates', [])]:
                unresolved.setdefault(key, []).append(use)
    endpoints = {}
    for item in inputs.identities:
        if not valid(item) or not all(map(valid, item.get('evidence', []))):
            continue
        key = item['id']
        if key in references or any(valid(row) and covered(row, [span])
                                    and (row['start'], row['end']) not in annotated
                                    for row in [item, *item.get('aliases', [])]):
            endpoints[key] = Endpoint(key, item.get('attributes', {}).get('kind'))
    return endpoints, unresolved


def date_in_quote(value, excerpt):
    if value not in excerpt:
        raise ValueError('请核对关系时间出处')
    match = re.fullmatch(r'(\d{4})年(\d{1,2})月(\d{1,2})日', value)
    if match:
        return date(*map(int, match.groups()))
    return date.fromisoformat(value) if re.fullmatch(r'\d{4}-\d{2}-\d{2}', value) else None


def _period_dates(link, claim):
    """复用剧情区间校验，只有原文可核实的完整日期可用于按日查询。"""
    period = claim.period
    start = date_in_quote(period.when, claim.excerpt)
    # 结束依据可以另处合读，日期不能跨引文拼接。
    end = None
    if period.until:
        origin = next((item.excerpt for item in claim.joint_sources or [] if period.until in item.excerpt),
                      claim.excerpt)
        end = date_in_quote(period.until, origin)
    if period.until and period.change in ("ended", "denied"):
        raise ValueError("结束或否定不能附加持续期限")
    Period(link, period.change, StoryTime(start), StoryTime(end) if start and end else None)
    return dict(on_date=start.isoformat() if start else None, until_date=end.isoformat() if end else None)


def _review_reason(link, claim):
    """类型和逐字限定只能筛查结构，称呼或未说明依据不能确认亲属。"""
    if link.status != 'confirmed':
        return link.status
    if claim.scope.strip() in {'待定', '待查', '不明', '未知'}:
        return 'pending'
    if relations()[link.code].category == 'kinship':
        if claim.basis != 'story':
            return 'pending'
    if any(value not in claim.excerpt for key, value in link.qualifiers
           if key in ('term', 'kinship_type', 'position')
           or (key == 'condition' and link.code in ('located', 'adjacent'))):
        return 'unsupported_detail'
    return None


def _coarse_duplicate(row, other):
    """只折叠同一出处和范围的无附加信息概述，不吞掉新证据或待核对项。"""
    if row['code'] != 'unspecified_kin' or row['qualifiers'] or other['code'] == row['code']:
        return False
    if row.get('pending_review') or other.get('pending_review') or other.get('needs_review'):
        return False
    definition = relations().get(other['code'])
    return (definition and definition.category == 'kinship'
            and {row['source'], row['target']} == {other['source'], other['target']}
            and row.get('period') == other.get('period')
            and all(row[key] == other.get(key) for key in ('start', 'excerpt', 'scope', 'restriction')))


class EndpointMismatch(DirectingOutputError):
    """以事件、关联对象和实际端点标识被退回的组合，不依赖诊断文案或候选顺序。"""

    def __init__(self, message, claim, ref):
        super().__init__(message)
        self.span = ref.start, ref.start + len(ref.excerpt)
        self.relation = claim.code, claim.source, claim.target
        self.positions = ref.source_start, ref.target_start


def _event_links(claim, link, events):
    """按事件位置和动作唯一定位，交换读法时同时交换实际端点。"""
    result = []
    for ref in claim.event_links:
        matches = [event for event in events if not event.get('needs_review')
                   and (event['start'], event['excerpt'], event['action']) == (ref.start, ref.excerpt, ref.action)]
        if len(matches) != 1:
            raise DirectingOutputError('请核对关系关联的事件及 source、target 两端')
        issues = []
        for side, start, identity in [('source', ref.source_start, claim.source),
                                      ('target', ref.target_start, claim.target)]:
            people = [p for p in matches[0]['participants'] if p.get('start') == start]
            if len(people) != 1 or people[0].get('identity_id') != identity or people[0].get('needs_review'):
                reason = '参与者无法唯一定位'
                if len(people) == 1:
                    reason = '参与者待核' if people[0].get('needs_review') else '参与者身份不匹配'
                issues.append(f'请核对事件 [{ref.start}] 的关系端点 {side} [{start}]，{reason}，要求身份 {identity}。')
        if issues:
            raise EndpointMismatch(''.join(issues) + '只修正本事件中上述端点的引用，须指向同一身份的已核实参与者。', claim, ref)
        item = ref.model_dump()
        if claim.source != link.source:
            item.update(source_start=ref.target_start, target_start=ref.source_start)
        if item not in result:
            result.append(item)
    return sorted(result, key=lambda item: tuple(item.values()))


def _same_period(left, right):
    """明确日期按左闭右开区间核对。未标日期时仅保留同一出处的同范围核对。"""
    if any(left.get(k) != right.get(k) for k in ('scope', 'restriction')):
        return False
    if not left.get('on_date') or not right.get('on_date'):
        return all(left.get(k) == right.get(k) for k in ('period', 'start', 'end', 'excerpt'))
    early, late = sorted((left, right), key=lambda row: row['on_date'])
    return early['on_date'] == late['on_date'] or (early.get('until_date') or '') > late['on_date']


def mark_ownership_conflicts(rows):
    """同一时段内，否定同一归属或其他人同时独占才构成冲突。"""
    owners = [row for row in rows if row['code'] == 'owns' and row.get('review_reason') in (None, 'exclusive')
              and row.get('on_date') and row['period']['change'] != 'ended']
    for owner in owners:
        if owner['period']['change'] == 'denied':
            continue
        exclusive = owner['qualifiers'].get('share') in ('100%', '100％', '全部', '独有', '独占', '十成')
        for other in owners:
            if owner['target'] != other['target']:
                continue
            same = owner['source'] == other['source']
            if other['period']['change'] == 'denied':
                if not same:
                    continue
            elif same or not exclusive:
                continue
            if _same_period(owner, other):
                owner['review_reason'] = other['review_reason'] = 'exclusive'


def mistaken_ownership(events):
    """仅从已核实的判断内容提取被排除的两端，不以认知者或交接角色猜测。"""
    for event in events:
        view = event.get('cognition')
        if (not view or view['stance'] != '误认' or view['truth'] is not False
                or not event.get('is_fact') or event.get('needs_review')):
            continue
        roles = {'认知中的物主': [], '认知中的物件': []}
        for person in event['participants']:
            if person.get('needs_review') or not covered(person, [(view['start'], view['end'])]):
                continue
            for role in (person['role'], *person.get('additional_roles', [])):
                if role in roles:
                    roles[role].append(person['identity_id'])
        if all(len(ids) == 1 for ids in roles.values()):
            yield event, roles['认知中的物主'][0], roles['认知中的物件'][0]


def review_ownership(rows, events):
    """只比对同范围且明确覆盖该日的归属，结束日不含。认知本身可以独立保留。"""
    excluded = list(mistaken_ownership(events))
    for row in rows:
        if row['code'] != 'owns' or row.get('needs_review'):
            continue
        if row.get('review_reason') == 'mistaken_ownership':
            del row['review_reason']
        row.pop('conflicting_views', None)
        period = row.get('period', {})
        if period.get('change') in ('ended', 'denied') or row.get('review_reason') not in (None, 'exclusive'):
            continue
        for event, owner, item in excluded:
            view = event['cognition']
            if (row['source'], row['target'], row['scope']) != (owner, item, view['scope']):
                continue
            if (event.get('restriction') or '') != row['restriction'] or not row.get('on_date'):
                continue
            when = view.get('when')
            try:
                day = date_in_quote(when, when) if when else None
            except ValueError:
                # 不可能的日期不能成为反证，也不能使另一批独立的归属判断交付失败。
                continue
            if not day or not (row['on_date'] == day.isoformat()
                               or row['on_date'] < day.isoformat() < (row.get('until_date') or '')):
                continue
            row.setdefault('review_reason', 'mistaken_ownership')
            row['pending_review'] = True
            span = {key: view[key] for key in ('start', 'end', 'excerpt')}
            if span not in row.setdefault('conflicting_views', []):
                row['conflicting_views'].append(span)


def same_relation_evidence(row, candidate):
    """同一判断和整组出处只计一次。亲属必须明示剧情依据。"""
    fields = ('code', 'source', 'target', 'scope', 'restriction', 'qualifiers', 'period',
              'start', 'end', 'excerpt', 'joint_sources', 'event_links')
    if any(row.get(key) != candidate.get(key) for key in fields):
        return False
    default = None if relations()[candidate['code']].category == 'kinship' else 'story'
    return row.get('basis', default) == candidate.get('basis', default)


def read_relations(body, inputs, waits=None, *, events=()):
    """按共用定义统一方向，保留不同出处与适用范围。"""
    rows = []
    if not isinstance(body.get('relations', []), list):
        raise ValueError('对象关系须逐条提交')
    for raw in body.get('relations', []):
        claim = RelationClaim.model_validate(raw)
        target = inputs.fact_target
        if target and target.span:
            # 主句、合读依据和关联事件作为一组更新，不能借只读背景扩大替换范围。
            sources = [claim, *(claim.joint_sources or []), *(claim.event_links or [])]
            if any(ref.start < target.span.start or ref.start + len(ref.excerpt) > target.span.end for ref in sources):
                raise ValueError('关系依据超出事实目标')
        end = claim.start + len(claim.excerpt)
        quote = dict(start=claim.start, end=end)
        if not fact_source(inputs, quote) or inputs.raw_text[claim.start:end] != claim.excerpt:
            raise ValueError('请核对关系的原文及分类')
        if claim.joint_sources:
            # 每处单独核对，不把两处之间的内容算入可读范围。
            unique = {}
            for source in claim.joint_sources:
                stop = source.start + len(source.excerpt)
                if (not fact_source(inputs, dict(start=source.start, end=stop))
                        or inputs.raw_text[source.start:stop] != source.excerpt):
                    raise ValueError('请核对关系合读出处')
                if (source.start, stop) != (claim.start, end):
                    unique[source.start, stop] = source
            claim.joint_sources = [unique[key] for key in sorted(unique)] or None
        endpoints, unresolved = _endpoints(inputs, (claim.start, end))
        missing = {claim.source, claim.target} - endpoints.keys()
        if missing and waits is not None and missing <= unresolved.keys():
            # 同处多位备选只留下一个待辨位置，不存入猜测的关系或方向。
            for key in sorted(missing):
                for use in unresolved[key]:
                    wait = wait_for(dict(quote, excerpt=claim.excerpt), '关系', use)
                    if wait not in waits:
                        waits.append(wait)
            continue
        if missing and claim.event_links:
            sides = '、'.join(side for side in ('source', 'target') if getattr(claim, side) in missing)
            raise DirectingOutputError(f'请核对关系 [{claim.start},{end}) 的 {sides} 身份及逐处所指')
        if missing:
            raise ValueError('请核对关系两端的故事身份与逐处所指')
        link = chapter_relation(claim.code, endpoints[claim.source], endpoints[claim.target],
                                basis=claim.basis or "story", reverse=claim.reverse, qualifiers=claim.qualifiers)
        if link.status == 'outside_story':
            continue
        if link.code == "owns" and "share" in claim.qualifiers:
            share = claim.qualifiers["share"]
            if not share.strip() or share not in claim.excerpt:
                raise ValueError("请核对拥有份额的原文依据")
        if link.status == 'unknown_relation' or (link.code == 'owns' and link.status == 'review'):
            raise ValueError('请核对关系含义、方向及身份类型')
        row = dict(claim.model_dump(exclude_none=True, exclude={'reverse'}), source=link.source, target=link.target,
                   end=end, forward=link.read(link.source)[0], backward=link.read(link.target)[0],
                   forward_en=link.read(link.source, 'en')[0], backward_en=link.read(link.target, 'en')[0])
        if claim.event_links:
            row['event_links'] = _event_links(claim, link, events)
        if claim.period:
            row.update(_period_dates(link, claim))
        # 两端与引文核实不等于拥有，待后续独立语义复核，不能从动作直接认定所有权。
        if reason := _review_reason(link, claim):
            row['review_reason'] = reason
        if link.code == "owns" or reason:
            row["pending_review"] = True
        if not any(same_relation_evidence(old, row) for old in rows):
            rows.append(row)
    # 本批补回的物主也要核对已有独占依据。用副本保护此前已采用的决定。
    prior = [dict(row) for row in inputs.prior.get('relations', [])
             if not row.get('pending_review') and not row.get('needs_review')]
    mark_ownership_conflicts([*rows, *prior])
    review_ownership(rows, [*inputs.prior.get("events", []), *events])
    # 同批互相矛盾时两项均待核对。既有待核对项不能反过来污染已成立的原判。
    known = [old for old in inputs.prior.get('relations', [])
             if not old.get('needs_review') and not old.get('pending_review')]
    known.extend(row for row in rows if not row.get('pending_review'))
    mentors = [row for row in known if row['code'] == 'mentor'
               and row.get('period', {}).get('change') not in ('ended', 'denied')]
    for row in rows:
        if row in mentors and any(
                other['source'] == row['target'] and other['target'] == row['source']
                and _same_period(row, other) for other in mentors):
            row.update(pending_review=True, review_reason='direction')
    return [row for row in rows if not any(_coarse_duplicate(row, other) for other in rows)]


def review_relations(data, text):
    """在来源、分类或身份改变后保留原判断，失效的两端不得凭同名自动替换。"""
    from app.core.contracts.source_analysis import AnalysisInput

    people = {item['id']: item for item in (data.get('identity_reading') or {}).get('identities', [])}
    people.update({item['id']: item for item in data.get('identities', [])})
    inputs = AnalysisInput(raw_text=text, decisions=[], explanations=[], authorized=[[0, len(text)]],
                           identities=list(people.values()), classifications=data.get('classifications', []),
                           prior={key: data.get(key, []) for key in ('references', 'source_mentions')})
    for row in data['relations']:
        if row.get('needs_review'):
            yield row
            continue
        claim = RelationClaim.model_validate(row, extra='ignore')
        try:
            checked, = read_relations(dict(relations=[claim]), inputs, events=data.get('events', []))
        except ValueError:
            yield dict(row, needs_review=True)
        else:
            if checked.get('review_reason') not in (None, 'mistaken_ownership', row.get('review_reason')):
                yield dict(row, needs_review=True)
            else:
                yield row
