"""剧情事实只使用已经成立的本章身份和当前逐处所指。"""
import json
import re
from collections import Counter
from copy import deepcopy

from langchain_core.tools import tool
from pydantic import BaseModel, ConfigDict, Field

from app import agent_execution as ae
from app.core.contracts.source_analysis import AnalysisResult, ContextFeature, LocatedEvent, StateEvidence
from app.core.story_relations import Endpoint, relations as relation_catalog
from app.models.task import Task
from app.services.chapters.candidate_json import parse_candidate
from app.services.chapters.analysis_scope import covered
from app.services.chapters.event_causes import check_causes, locate_causes
from app.services.chapters.identity_reading import can_recheck, reading_agent
from app.services.chapters.independent_relations import EndpointMismatch, read_relations, review_ownership, same_relation_evidence
from app.services.chapters.ownership_evidence import ownership_gaps, review_missing_transfer_participant, restore_owner, supplement_review
from app.services.chapters.reference_reading import previous_references, reading_identities
from app.services.chapters.fact_coverage import fact_stage, source_units
from app.services.chapters.fact_references import (
    Anchor, check_reference, declared_wait, defer_identity_clues, fact_chapter, fact_source, in_scope, merge_waits, receipt_start, resolved_waits, wait_for,
)
from app.services.directing.errors import DirectingOutputError
from app.services.directing.task_budget import BudgetExceeded
from app.services.story_facts.events import Event
from app.services.story_facts.handover import handover
from app.services.story_facts.information import Judgment, Listener
from app.services.story_facts.periods import StoryTime


def fact_basis(data, *, outline=False):
    """已有事实参与迟到核对，不能被另一批结果覆盖。"""
    prior = previous_references(data)
    if outline and data.get('outline'):
        prior['outline_basis'] = [data['outline']]
    if features := data.get('features'):
        prior['features'] = features
    if checks := (data.get('identity_reading') or {}).get('project_checks'):
        prior['project_checks'] = checks
    return dict(prior, fact_waits=data.get('fact_waits', []),
                events=data.get('events', []), relations=data.get('relations', []))


def draft_fact_basis(previous, chapter, raw_text, *, outline):
    """改稿专项未携带大纲时，按当前原文和新事实核对正式稿的人工措辞。"""
    if outline and not previous.get('outline') and chapter and (chapter.understanding or {}).get('outline'):
        from .revision import check_outline, relocate
        # 旧指代可能已失效，只迁移引用坐标，再与本稿实际核实的完整事件和关系比较。
        sources = dict(chapter.understanding)
        if previous.get('references'):
            sources.pop('references', None)
        moved = relocate(sources, chapter.raw_text, raw_text)
        previous = dict(previous, outline=check_outline(dict(previous, outline=moved['outline'])))
    return fact_basis(previous, outline=outline)


class Participant(BaseModel):
    """提供方只提交身份和本次出现位置，姓名从有效身份回填。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    identity_id: str
    role: str = Field(pattern=r'\S')
    additional_roles: list[str] = []
    features: list[ContextFeature] = []
    states: list[StateEvidence] = []
    start: int = Field(ge=0)
    excerpt: str = Field(pattern=r'\S')


def _participant(chapter, item, span, waits):
    candidate = Participant.model_validate(item)
    roles = [candidate.role, *candidate.additional_roles]
    if (any(not role or role != role.strip() or role in ('所有者', '物主', '所有权人') for role in roles)
            or len(set(roles)) != len(roles)
            or len(roles) > 1 and {'仅关联', '仅被谈论'} & set(roles)):
        raise ValueError('须区分动作职责、仅关联及独立所有权')
    row = dict(candidate.model_dump(), end=candidate.start + len(candidate.excerpt))
    if not covered(row, [span]) or chapter['raw_text'][row['start']:row['end']] != row['excerpt']:
        raise ValueError('参与者出处不符')
    for state in row['states']:
        state['end'] = state['start'] + len(state['excerpt'])
        if not covered(state, [span]) or chapter['raw_text'][state['start']:state['end']] != state['excerpt']:
            raise ValueError('状态须引用本次事件内的原文')
    identities = chapter['source_identities']
    use, targets = check_reference(chapter, row, '行动')
    if len(targets) != 1:
        source = dict(start=span[0], end=span[1], excerpt=chapter['raw_text'][slice(*span)])
        wait = wait_for(source, '行动', use)
        if wait not in waits:
            waits.append(wait)
        return None
    if targets != {candidate.identity_id}:
        raise DirectingOutputError(f"事件 [{span[0]},{span[1]}) 的参与者 [{row['start']},{row['end']}) 与此处所指不符")
    person = next(p for p in identities if p['id'] == candidate.identity_id)
    # 只采用本次指代明确支持的故事角色，不从作用或身份名称推测阶段。
    if not use.concealed and person.get('roles'):
        stage, _ = check_reference(chapter, row, '具体阶段')
        if stage.role_id:
            row['role_id'] = stage.role_id
    return dict(row, name=row['excerpt'] if use.concealed else person['name'])


def _details(inputs, item, span):
    """动作与结果须出自本次事件。另处叙述独立核对分类、授权及所选范围。"""
    def local(value):
        quote = Anchor.model_validate(value).locate(inputs.raw_text)
        if not covered(quote, [span]):
            raise ValueError('动作或结果越出本次事件')
        return quote

    details = {}
    if 'cognition' in item:
        view = item['cognition']
        if not isinstance(view, dict) or view.keys() - {'when'} != {'start', 'excerpt', 'basis', 'scope', 'stance'}:
            raise ValueError('认知字段不符')
        content = local(dict(start=view['start'], excerpt=view['excerpt']))
        basis = local(view['basis'])
        if covered(basis, [(content['start'], content['end'])]):
            raise ValueError('认知须有独立依据')
        if 'when' in view and (not isinstance(view['when'], str) or view['when'] not in item['excerpt']):
            raise ValueError('判断时间须引用认知事件内的原词')
        details['cognition'] = dict(view, **content, basis=basis)
    if 'reception' in item:
        heard = item['reception']
        if not isinstance(heard, dict) or 'end' in heard:
            raise ValueError('接收字段不符')
        receipt = dict(heard, **local(dict(start=heard['start'], excerpt=heard['excerpt'])),
                       basis=local(heard['basis']))
        if 'understanding' in heard:
            receipt['understanding'] = local(heard['understanding'])
        details['reception'] = receipt
    if 'statement' in item:
        words = item['statement']
        if not isinstance(words, dict) or 'end' in words:
            raise ValueError('陈述字段不符')
        statement = dict(words, **local(dict(start=words['start'], excerpt=words['excerpt'])))
        if 'intent_basis' in words:
            basis = local(words['intent_basis'])
            if covered(basis, [(statement['start'], statement['end'])]):
                raise ValueError('话语性质须有独立依据')
            statement['intent_basis'] = basis
        details['statement'] = statement
    if 'steps' in item:
        if not isinstance(item['steps'], list):
            raise ValueError('关键动作须为列表')
        details['steps'] = [local(value) for value in item['steps']]
    if 'outcome' in item:
        details['outcome'] = local(item['outcome'])
    details['causes'] = locate_causes(inputs, item.get('causes', []))
    links = item.get('time_links', [])
    if not isinstance(links, list):
        raise ValueError('时间参照须为列表')
    details['time_links'] = []
    for link in links:
        if not isinstance(link, dict) or set(link) != {'start', 'excerpt', 'action', 'relation'}:
            raise ValueError('时间参照字段不符')
        quote = Anchor(start=link['start'], excerpt=link['excerpt']).locate(inputs.raw_text)
        details['time_links'].append(dict(link, **quote))
    accounts = item.get('accounts', [])
    if not isinstance(accounts, list):
        raise ValueError('事件叙述须为列表')
    details['accounts'] = []
    for account in accounts:
        if not isinstance(account, dict) or set(account) - {'told_at'} != {'start', 'excerpt', 'viewpoint'}:
            raise ValueError('事件叙述字段不符')
        quote = Anchor(start=account['start'], excerpt=account['excerpt']).locate(inputs.raw_text)
        target = inputs.fact_target
        if target and target.span and not covered(quote, [(target.span.start, target.span.end)]):
            raise ValueError('事件叙述超出事实目标')
        if account['viewpoint'] not in quote['excerpt'] or not fact_source(inputs, quote, ('剧情正文',), item['action']):
            raise ValueError('叙述视点、范围或分类不符')
        if 'told_at' in account and account['told_at'] not in quote['excerpt']:
            raise ValueError('讲述时间出处不符')
        details['accounts'].append(dict(account, **quote))
    return details


def _check_reception(item, participants):
    """每次只核对一位听者，观众听清不能替人物作出判断。"""
    heard = item['reception']
    audience = heard['channel'] == '观众'
    listeners = [p for p in participants if '听者' in (p['role'], *p['additional_roles'])]
    if len(listeners) != (0 if audience else 1) or 'cognition' in item:
        raise ValueError('人物接收、观众视点与认知须分别举证')
    excluded = [(q['start'], q['end']) for q in [heard, *participants]]
    if covered(heard['basis'], excluded):
        raise ValueError('听见须有独立依据')
    if proof := heard.get('understanding'):
        if audience or covered(proof, [*excluded, (heard['basis']['start'], heard['basis']['end'])]):
            raise ValueError('人物理解须有独立依据')
    Listener(actor='观众' if audience else listeners[0]['identity_id'], channel=heard['channel'],
             time=item['story_time'], basis=heard['basis']['excerpt'], understood=True if proof else None)


def _cognition(item, participants):
    """只对本次认知者和所指判断核对误认，不反推其他人的认知或真实物主。"""
    view = item['cognition']
    actors = [p for p in participants if '认知者' in (p['role'], *p['additional_roles'])]
    if len(actors) != 1:
        raise ValueError('须逐人提供认知')
    if covered(view['basis'], [(p['start'], p['end']) for p in participants]):
        raise ValueError('仅凭人物称谓不能判断认知')
    record = dict(actor=actors[0]['identity_id'], time=item['story_time'],
                  stance=view['stance'], basis=view['basis']['excerpt'])
    claim = Judgment(content=view['excerpt'], scope=view['scope'], records=[record])
    real = item['nature'] == '实际发生' and item['layer'] == '现实'
    return dict(view, truth=claim.truth if real else None)


def _check_delivery(start, end, action, participants):
    """只核对明确列出去向的交接。未知接收方的递出仍可独立成立。"""
    people = {f"{p['start']}:{p['end']}": dict(roles=[p['role'], *p['additional_roles']])
              for p in participants}
    roles = {role for person in people.values() for role in person['roles']}
    if {'被递交物', '接收方'} <= roles:
        event = Event(event_id=f'{start}:{end}', action=action, participants=people)
        try:
            event.delivery_targets()
        except ValueError as error:
            raise DirectingOutputError(f'事件 [{start},{end}) {error}') from error


def _handover_result(item, participants, chapter):
    """结果须落在本接收方的谓语上。直接交付只认完整陈述，不能截去后续结果。"""
    points = {p['start']: p for p in participants}
    claim = item['transfer']
    recipient = points[claim['recipient']]
    outcome = item['outcome']
    # 从此处接收方读到谓语，不能从“未接住”中间起读。其他分句不改变肯定性。
    text = chapter['raw_text']
    start = receipt_start(chapter, recipient, outcome)
    if start is None:
        return False
    received = re.match(r'(?:(?:稳稳|牢牢|轻轻)地?|一把|伸手|顺手)?(接住|接过|收下|收到|签收)',
                        text[start:item['start'] + len(item['excerpt'])])
    if received and outcome['start'] <= start + received.start(1) and start + received.end(1) <= outcome['end']:
        return True

    # “把物件递给某人”本身可以构成完整交付。后续仍有结果分句时，必须另有接收证据。
    obj = points[claim['item']]
    giver = points[claim['giver']]
    if (start != recipient['end'] or outcome['end'] != start or outcome['start'] != obj['end']
            or text[obj['end']:recipient['start']] not in ('递给', '交给', '交还')
            or not re.fullmatch(r'(?:替[^，。；]+)?[把将](?:[^，。；]+的)?', text[giver['end']:obj['start']])):
        return False
    # 逗号后若是另一件把字交接，单独核对，不把后件结果算到前件。
    return bool(re.match(r'(?:$|[。！；\n]|[，,][^，。！？；\n把将]+[把将][^，。！？；\n]+(?:交给|递给|交还))',
                         text[start:]))


def _transfer(item, participants, chapter):
    """只接收有结果的实际交接，按原文位置绑定本次行动中的三方。"""
    claim = item['transfer']
    roles = {'giver': '递交者', 'recipient': '接收方', 'item': '被递交物'}
    if (not isinstance(claim, dict) or claim.keys() != roles.keys() or not item.get('outcome')
            or item['nature'] != '实际发生' or item['layer'] != '现实'):
        raise ValueError('持有转移须有完整的交接和接收依据')
    kinds = {row['id']: row.get('attributes', {}).get('kind') for row in chapter['source_identities']}
    endpoints = {}
    for key, role in roles.items():
        pos = claim[key]
        matches = [p for p in item['participants'] if p['start'] == pos
                   and role in (p['role'], *p.get('additional_roles', []))]
        if not isinstance(pos, int) or isinstance(pos, bool) or len(matches) != 1:
            raise ValueError('请核对持有转移的递交者、接收方和物件')
        if key == 'item' and not any(p['start'] == pos and p['excerpt'] == matches[0]['excerpt'] for p in participants):
            # 已核对三方位置，但不能按候选身份生成两端持有变化。
            return None
        identity = matches[0]['identity_id']
        endpoints[key] = Endpoint(identity, kinds[identity])
    if len(set(endpoints.values())) != 3:
        raise ValueError('持有转移须区分三方')
    if not _handover_result(item, participants, chapter):
        return None
    old, new = handover('交接完成', StoryTime(None), **endpoints).periods
    if any(period.relation.status != 'confirmed' for period in (old, new)):
        raise ValueError('持有转移的参与者类型待核对')
    return dict(ended=old.relation.source, started=new.relation.source, item=new.relation.target)


def _event(inputs, item, waits):
    if not isinstance(item, dict) or set(item) - {
            'features', 'reception', 'cognition', 'statement', 'transfer', 'steps', 'outcome', 'accounts', 'causes', 'time_links', 'action', 'start', 'excerpt', 'nature', 'story_time', 'layer', 'audience', 'participants', 'restriction'}:
        raise ValueError('行动字段不符')
    start, excerpt = item['start'], item['excerpt']
    if not isinstance(start, int) or isinstance(start, bool) or start < 0 or not isinstance(excerpt, str) or not excerpt.strip():
        raise ValueError('行动出处不符')
    end = start + len(excerpt)
    if (inputs.raw_text[start:end] != excerpt or item['action'] not in excerpt
            or not fact_source(inputs, dict(start=start, end=end), ('剧情正文',))):
        raise ValueError('行动分类或原文不符')
    if not isinstance(item['participants'], list):
        raise ValueError('参与者须为列表')
    item = dict(item, **_details(inputs, item, (start, end)))
    chapter = fact_chapter(inputs)
    participants = [_participant(chapter, row, (start, end), waits) for row in item['participants']]
    if len({(p['start'], p['excerpt']) for p in item['participants']}) != len(participants):
        raise ValueError('同处参与者的多种作用须合并提交')
    if None in participants:
        # 两方已明确的递交仍可独立成立。不能按候选身份生成物件或其持有变化。
        missing = [row for row, person in zip(item['participants'], participants) if person is None]
        participants = [person for person in participants if person is not None]
        roles = {role for person in participants for role in (person['role'], *person['additional_roles'])}
        if not {'递交者', '接收方'} <= roles or any(
                row['role'] not in ('仅关联', '被递交物') or row.get('additional_roles') for row in missing):
            return None
    if 'cognition' in item:
        item['cognition'] = _cognition(item, participants)
    if 'reception' in item:
        _check_reception(item, participants)
    timed = {'cognition', 'reception', 'transfer'}.intersection(item) or any(p['states'] for p in participants)
    if (timed and item['story_time'] != '待定'
            and item['story_time'] not in excerpt):
        raise ValueError('状态时间须引用本次事件内的原文，未知填待定')
    _check_delivery(start, end, item['action'], participants)
    if 'transfer' in item:
        item['transfer'] = _transfer(item, participants, chapter)
    event = LocatedEvent.model_validate(dict(item, participants=participants, end=end,
        is_fact=item['nature'] == '实际发生' and item['layer'] == '现实'))

    # 特征只在同一事件的出处内成立。用途和分类不能替代原词。
    for owner in [event, *event.participants]:
        for feature in owner.features:
            if any(value and value not in excerpt for value in (feature.detail, feature.condition, feature.exception)):
                raise ValueError('特征、条件及例外须引用本次事件原文')
    return event


def _check_time_links(events):
    """只认本批通过核对的唯一事件。不能自指，或借用范围外、待辨的事件。"""
    counts = Counter((row.start, row.excerpt, row.action) for row in events)
    for row in events:
        for link in row.time_links:
            target = (link.start, link.excerpt, link.action)
            if target == (row.start, row.excerpt, row.action) or counts[target] != 1:
                raise ValueError('时间参照须指向另一件可辨事件')


class _FactsReady(Exception):
    """候选已核验，结束当前收集阶段，后续仍须检查独立复核。"""


def read_facts(llm, inputs):
    """与上游共用查证工具、预算和停止规则，不启动身份重读。"""
    inputs.identities = reading_identities(inputs)
    batches = FactBatches(inputs)
    _, _, ask = reading_agent(llm, inputs, 'story-facts', submissions=batches)
    resolved = list(resolved_waits(inputs))
    payload = dict(raw_text=inputs.raw_text, classifications=inputs.classifications,
                   identities=inputs.identities, references=inputs.prior.get('references', []),
                   source_mentions=inputs.prior.get('source_mentions', []), explanations=inputs.explanations,
                   fact_target=inputs.fact_target.model_dump() if inputs.fact_target else None,
                   resolved_waits=resolved, suggestion=inputs.suggestion)
    try:
        reply = ask(payload)
        result = batches.submit(reply)
        if feedback := batches.unseen_gaps(llm.budget):
            result = batches.submit(ask(dict(payload, **feedback)))
    except _FactsReady:
        result = batches.result
    except DirectingOutputError as error:
        if isinstance(error, BudgetExceeded) or not batches.result:
            raise
        return batches.partial(str(error))
    batches.preflight(result, llm.budget)
    risks = [row for row in result.relations if row['code'] == 'owns' and not row.get('review_reason')]
    if risks:
        llm.budget.verified_batch = (0, result)
        if not llm.budget.recovering and not can_recheck(llm.budget.report(), []):
            result.stages[0]['review_stop'] = '复核额度不足，尚缺客观归属依据'
            return result
        _, _, reread = reading_agent(llm, inputs, 'story-facts', ownership_review=True)
        evidence = {k: v for k, v in payload.items() if k not in ('suggestion', 'resolved_waits')}
        # 只提供物件及原文起止坐标，不提示首判人选、方向、置信度或纠正意见。
        spans = {(ref['start'], ref['start'] + len(ref['excerpt']))
                 for row in risks for ref in (row, *row.get('joint_sources', []), *row.get('event_links', []))}
        evidence.update(review_objects=sorted({row['target'] for row in risks}), review_spans=sorted(spans))
        review = reread(evidence)
        if len(risks) == 1 and (partial := review_missing_transfer_participant(result, risks[0], review)):
            if llm.budget.recovering or can_recheck(llm.budget.report(), []):
                extra = reread(dict(evidence, review_gap='补查交接经手者'))
                review = supplement_review(partial, extra)
        result = restore_owner(batches, review)
        batches.preflight(result, llm.budget)
    return result


def _returned_needs(inputs, batch):
    """只定位获准的退回项，不把失败候选当作事实或采用依据。"""
    catalog = relation_catalog()
    known = {identity['id'] for identity in inputs.identities}
    target = inputs.fact_target
    for group in ('events', 'relations'):
        for row in batch.get(group, []):
            if not isinstance(row, dict):
                continue
            try:
                anchor = Anchor(start=row.get('start'), excerpt=row.get('excerpt'))
                span = anchor.locate(inputs.raw_text)
            except ValueError:
                continue
            if not fact_source(inputs, span):
                continue
            if target and target.span and not covered(span, [(target.span.start, target.span.end)]):
                continue
            if group == 'events':
                if target and target.identity_id:
                    actors = row.get('participants')
                    if not isinstance(actors, list) or not any(
                            isinstance(p, dict) and p.get('identity_id') == target.identity_id for p in actors):
                        continue
                if 'transfer' in row:
                    yield (anchor.start, anchor.excerpt, 'transfer', None), '核对退回的交接结果'
            elif isinstance(code := row.get('code'), str) and code in catalog:
                if target and target.identity_id and target.identity_id not in (row.get('source'), row.get('target')):
                    continue
                item = row.get('source' if row.get('reverse') else 'target')
                if not isinstance(item, str) or item not in known or catalog[code].symmetric:
                    item = None
                yield (anchor.start, anchor.excerpt, code, item), f'核对退回的{catalog[code].forward}关系'


class FactStructureError(DirectingOutputError):
    """候选尚不能按剧情事实格式读取。"""


class FactBatches:
    """每次按同一份原文重新核对累计候选。未完成的批次不得改写此前进度。"""
    correcting = None

    def __init__(self, inputs):
        self.inputs = inputs
        self.body = {}
        self.first_gap = {}
        self.watch = ae.Exploration()
        self.endpoint = None
        self.returned = {}
        self.result = None
        self.rejected = None

    def as_tool(self, llm):
        """按已保存的响应计量，恢复重放只重建候选。"""
        @tool
        def submit_facts(body: str) -> dict:
            """提交一批剧情事实 JSON 字符串，返回累计核验进度，尚未采用。"""
            response = llm.budget.current_response
            if not response.get('facts_metered'):
                response['facts_metered'] = True
                llm.tool(value="candidate")
            previous = self.body
            try:
                result = self.submit(body)
            except DirectingOutputError as error:
                # 重放工具时按原顺序重建诊断，重复退回同一问题沿用原轮次。
                kind = 'structure' if isinstance(error, FactStructureError) else 'semantic'
                self.correcting = kind if self.rejected != str(error) else None
                self.rejected = str(error)
                if isinstance(error, EndpointMismatch):
                    problem = ae.Problem('剧情事实', json.dumps(error.relation), str(error.span), '关系端点',
                                         llm.budget.source_basis or 'current', frozenset({'参与者'}))
                    self.endpoint = error.span, problem
                    judgment = ae.Judgment(str(error.positions), '关系端点不匹配', '改正端点')
                    query = ae.Query(problem, (ae.Finding(problem, 'diagnosis'),))
                    # 首次重复仍可查证原句，第二次重复或回到被否定的组合即停。
                    self.watch = self.watch.observe('改正端点', (query,), judgments={problem: judgment},
                                                    alternatives=frozenset({problem}))
                return dict(issue=self.rejected)
            if previous and previous == self.body:
                focus = next((p for p in self._problems(llm.budget).values() if p not in self.watch.stopped), None)
                if focus:
                    self.watch = self.watch.observe('补交事实', (ae.Query(focus),))
            self.correcting = self.endpoint = None
            llm.budget.verified_batch = (0, result)
            self.preflight(result, llm.budget)
            stage = result.stages[0]
            # 重放须还原当时的预算和动作，避免以当前余额改变下一笔已存请求的输入。
            for key in ('coverage_gaps', 'ownership_gaps'):
                if gaps := stage.get(key):
                    stage[key] = json.loads(response.setdefault(key, json.dumps(gaps, ensure_ascii=False)))
                    for gap in stage[key]:
                        anchor = (gap['start'], gap['item']) if key == 'ownership_gaps' else gap['start']
                        self.first_gap[anchor] = gap['first_request']
            return stage
        return submit_facts

    def unseen_gaps(self, budget):
        """直接交稿或改端后，首次可处理的覆盖缺口仍须送达。工具已反馈的方向不重复催交。"""
        self.endpoint = None
        previous = set(self.first_gap)
        self.preflight(self.result, budget)
        stage = self.result.stages[0]
        response = budget.current_response
        if any(gap['actions'] and gap['start'] not in previous for gap in stage.get('coverage_gaps', ())):
            response.setdefault('collection_feedback', {key: stage.get(key, [])
                                                        for key in ('coverage_gaps', 'ownership_gaps')})
        # 接管时使用原回包固定的合法动作和当时余额，避免重算改变已发请求。
        if feedback := response.get('collection_feedback'):
            budget.verified_batch = (0, self.result)
            for gap in feedback['coverage_gaps']:
                self.first_gap[gap['start']] = gap['first_request']
            for gap in feedback['ownership_gaps']:
                self.first_gap[gap['start'], gap['item']] = gap['first_request']
            return feedback
        return None

    def preflight(self, result, budget):
        """按已有误认疑问记录复核方向，并在隔离副本演算逐句覆盖。"""
        ownership_gaps(result, budget, self.first_gap)
        stage = result.stages[0]
        missing = [q for q in stage['questions'] if q['need'] == '核实有无新增']
        if not missing or not self.inputs.authorized:
            return
        snapshot = self.inputs.model_dump(mode='json')
        preview = result.model_dump(mode='json')
        merge_facts(deepcopy(self.inputs.prior), preview, snapshot.get('decisions', []), snapshot=snapshot)
        coverage = preview['coverage']
        view = budget.report()
        remaining = {key: view[key]['remaining'] for key in ('task', 'operation')}
        reserve = int(bool(stage['pending_review']))
        available = can_recheck(view, []) and all(
            row['requests'] > reserve and all(row[key] > 0 for key in ('input', 'output', 'seconds'))
            for row in remaining.values())
        gaps = []
        for question in missing:
            start = question['start']
            end = start + len(question['excerpt'])
            if not covered(dict(start=start, end=end), coverage['scope']):
                continue
            first = self.first_gap.setdefault(start, view['task']['used']['requests'])
            problem = self._problem(budget, start, end, question['need'])
            stalled = problem in self.watch.stopped
            gaps.append(dict(question, span=[start, end], first_request=first,
                             checked=coverage['body']['checked'], scope=coverage['scope'],
                             dependencies=['剧情正文'], reserved_reviews=reserve,
                             stalled=stalled, remaining=remaining,
                             actions=['submit_facts', 'no_additions'] if available and not stalled else []))
        if gaps:
            stage['coverage_gaps'] = gaps

    @staticmethod
    def _problem(budget, start, end, need):
        return ae.Problem('剧情事实', need, f'{start}:{end}', '查证',
                          budget.source_basis or 'current', frozenset({'剧情正文'}))

    def _problems(self, budget):
        """独立复核不受前置收集的空查影响。"""
        if self.endpoint:
            span, problem = self.endpoint
            return {(*span, '关系端点'): problem}
        questions = self.result.stages[0]['questions'] if self.result else []
        spans = [(q['start'], q['start'] + len(q['excerpt']), q['need'])
                 for q in questions if q['need'] != '核实真实归属']
        if not spans:
            spans = [(0, len(self.inputs.raw_text), '提交剧情事实')]
        return {span: self._problem(budget, *span) for span in spans}

    def _observe_searches(self, budget):
        """从本轮已保存回执重建进展，接管重放同样的轮次。未指明的问题只归首个待查位置。"""
        rows = (budget.current_response or {}).get('searches', [])
        problems = self._problems(budget)
        focus = next((p for p in problems.values() if p not in self.watch.stopped), None)
        checks = []
        for row in rows:
            if 'result' not in row:
                continue
            hits = json.loads(row['result']).get('matches', [])
            found = [ae.Query(problem, (ae.Finding(problem, 'obtained', f"{hit['start']}:{hit['end']}"),))
                     for hit in hits for (a, b, _), problem in problems.items()
                     if a <= hit['start'] < hit['end'] <= b and not row['args'][1]]
            checks.extend(found or ([ae.Query(focus)] if focus else []))
        if checks:
            self.watch = self.watch.observe('剧情事实', tuple(checks))
            for finding in self.watch.progress.gains:
                if finding.problem in self.watch.stopped:
                    view = budget.report()
                    self.watch = self.watch.reassess(finding, authorized=True, terminal=False,
                                                     within_limits=can_recheck(view, []))
        return all(p in self.watch.stopped for p in problems.values())

    def plan_collection(self, budget):
        """重放沿用原分流。每次候选或查证后，先保护已知必要的物主复核。"""
        stalled = self._observe_searches(budget)
        if self.endpoint and (reason := self.watch.stopped.get(self.endpoint[1])):
            raise DirectingOutputError('判断往返' if reason == 'judgment_cycle' else '无进展')
        if not self.result:
            if stalled:
                raise DirectingOutputError('提交剧情事实前补查无进展')
            return False
        if stalled:
            self.result.correction_stop = '无进展'
        response = budget.current_response
        if response.get('collection_done'):
            raise _FactsReady
        stage = self.result.stages[0]
        reserve = bool(stage['pending_review'])
        if not budget.recovering:
            view = budget.report()
            # 仅剩已交给独立复核的疑问时，收集者没有新的可执行方向。
            reviewing = {(gap['start'], gap['excerpt'], gap['need']) for gap in stage.get('ownership_gaps', ())
                         if 'ownership_review' in gap['actions']}
            review_only = reserve and all((q['start'], q['excerpt'], q['need']) in reviewing
                                          for q in stage['questions'])
            if (stalled or stage['complete'] or review_only
                    or any(view[scope]['remaining']['requests'] <= int(reserve) for scope in ('task', 'operation'))):
                # 首判的查证材料不能泄入盲审。保留出处及未送达状态，不计为复核输入。
                for receipt in budget.usage.get('delivery', ()):
                    if receipt['received'] is None:
                        receipt['retained_only'] = True
                response['collection_done'] = True
                raise _FactsReady
        return reserve

    def submit(self, reply):
        """只在完整校验通过后替换进度。"""
        try:
            batch = parse_candidate(reply)
        except ValueError as error:
            raise FactStructureError('剧情事实无法解析') from error
        if not isinstance(batch, dict) or any(not isinstance(rows, list) for rows in batch.values()):
            raise FactStructureError('剧情事实须按类别提交列表')
        if self.rejected and not any(batch.values()):
            raise DirectingOutputError(self.rejected)
        combined = {key: list(rows) for key, rows in self.body.items()}
        for key, rows in batch.items():
            if key == 'readings' and combined.get(key):
                # 补问时重述已核过的同一阅读记录不增加证据。新批内重复和状态冲突仍交原校验拒绝。
                prior = {json.dumps(row, sort_keys=True) for row in combined[key]}
                rows = [row for row in rows if json.dumps(row, sort_keys=True) not in prior]
            combined[key] = [*combined.get(key, []), *rows]
            if key in ('events', 'relations'):
                # 原文位置参与比对。保留同一句在别处的再次发生，重放不重复计证。
                combined[key] = list({json.dumps(row, sort_keys=True): row for row in combined[key]}.values())
        # 取原文次序，不能让先交哪一段改变同一目标的核验及写入顺序。
        for rows in combined.values():
            if all(isinstance(row, dict) and isinstance(row.get('start'), int) for row in rows):
                rows.sort(key=lambda row: row['start'])
        try:
            result = self._check(combined)
        except DirectingOutputError as error:
            for key, need in _returned_needs(self.inputs, batch):
                self.returned[key] = need, str(error)
            raise
        self.body, self.result = combined, result
        self.rejected = None
        return result

    def _check(self, body):
        """保留独立成果，不能通过退回后只报普通行动消除交接或关系疑问。"""
        result = _verify(self.inputs, body)
        stage = result.stages[0]
        delivered = {(event.start, event.excerpt, 'transfer', None) for event in result.events if event.transfer}
        delivered.update((row['start'], row['excerpt'], row['code'], target)
                         for row in result.relations for target in (None, row['target']))
        for key, (need, reason) in self.returned.items():
            if key not in delivered:
                start, excerpt, _, _ = key
                stage['questions'].append(dict(start=start, excerpt=excerpt, need=need))
                stage['complete'] = False
                result.correction_stop = reason
        return result

    def verify_replacement(self, events, relations):
        """先核对完整修订，失败保留工具已确认的原批次。"""
        return self._check(dict(self.body, events=events, relations=relations))

    def partial(self, reason):
        """末批失败时只接纳与完整原句一致且无其他依赖的现场动作。"""
        result = self.result.model_copy(deep=True)
        stage = result.stages[0]
        if self.endpoint:
            span, problem = self.endpoint
            stage['endpoint_regression'] = dict(span=list(span), issue=self.rejected,
                                                attempts=[j.candidate for j in self.watch.history[problem]])
        stage.update(complete=False, deferred_events=[], deferred_relations=len(result.relations),
                     deferred_reason='末批未通过，仍需核对依赖和反证',
                     verified=self.result.model_dump(mode='json', include={'events', 'relations', 'fact_waits'}))
        result.relations = []
        result.settled_waits = []
        result.events = []
        units = {(r['start'], r['excerpt'].rstrip('。！？')) for r in source_units(self.inputs)}
        for event in self.result.events:
            if ((event.start, event.action) in units and event.is_fact and event.story_time == '待定'
                    and not any((event.participants, event.features, event.accounts, event.causes, event.steps,
                                 event.outcome, event.time_links, event.restriction, event.cognition, event.reception,
                                 event.statement, event.transfer))):
                result.events.append(event)
            else:
                stage['deferred_events'].append([event.start, event.end])
        result.correction_stop = reason
        return result


def _verify(inputs, body):
    resolved = list(resolved_waits(inputs))
    units = source_units(inputs)
    try:
        if not isinstance(body, dict) or set(body) - {'events', 'relations', 'waits', 'no_additions', 'readings'}:
            raise ValueError('返回格式错误')
        waits = []
        events = []
        missing_transfers = []
        for item in body.get('events', []):
            if event := _event(inputs, item, waits):
                events.append(event)
                if 'transfer' in item and not event.transfer:
                    outcome = event.outcome
                    unresolved = dict(start=outcome.start, excerpt=outcome.excerpt, need='核对交接结果')
                    if unresolved not in missing_transfers:
                        missing_transfers.append(unresolved)
        for item in body.get('waits', []):
            wait = declared_wait(inputs, item)
            if wait not in waits:
                waits.append(wait)
        relations = read_relations(body, inputs, waits, events=[event.model_dump() for event in events])
        defer_identity_clues(inputs, resolved, waits, events, relations)
        _check_time_links(events)
        empty = body.get('no_additions', [])
        if not events and not relations and not waits and not empty:
            raise ValueError('未提供剧情事实')
        if any(not in_scope(inputs, row) for row in waits):
            raise ValueError('待辨项超出事实目标')
        target = inputs.fact_target
        if target and target.identity_id:
            if (any(target.identity_id not in {p.get('identity_id') for p in event.model_dump()['participants']}
                    for event in events)
                    or any(target.identity_id not in (row['source'], row['target']) for row in relations)):
                raise ValueError('超出对象范围')
        if target and target.span:
            spans = [(target.span.start, target.span.end)]
            if any(not covered(row, spans) for row in [*(event.model_dump() for event in events), *relations]):
                raise ValueError('超出事实目标')
        settled = []
        for row in resolved:
            if row['need'] != '关系':
                continue
            _, targets = check_reference(fact_chapter(inputs), row['anchor'], row['need'])
            if any(link['start'] == row['start'] and link['end'] == row['end']
                   and targets.intersection((link['source'], link['target'])) for link in relations):
                settled.append(row)
            else:
                waits.append(dict(row, status='待核对', reason='所指已明确，仍需独立关系依据'))
        deferred = check_causes(events, inputs.prior.get('events', []))
        from .review_coverage import reading_progress, retained_units
        retained = retained_units(inputs, units)
        stage = fact_stage(inputs, units, events, relations, waits, empty, retained=retained)
        if retained:
            stage['retained_units'] = retained
        if body.get('readings'):
            stage['readings'] = reading_progress(units, body['readings'], empty)
        # 记录本批候选规模及结构核验范围。实际新增由交付时的合并结果决定。
        submitted = body.get('events', [])
        stage.update(candidates=dict(events=len(submitted), relations=len(body.get('relations', [])),
                                     transfers=sum('transfer' in row for row in submitted)),
                     validated_transfers=[event.start for event in events if event.transfer],
                     semantic_checked=False)
        deferred.extend(missing_transfers)
        if deferred:
            stage['questions'].extend(deferred)
            stage['complete'] = False
        return AnalysisResult(classifications=[], events=events, relations=relations, fact_target=target,
                              fact_waits=waits, settled_waits=settled,
                              stages=[stage])
    except DirectingOutputError:
        raise
    except (KeyError, TypeError, ValueError) as error:
        raise DirectingOutputError('请核对剧情事实的分类、出处和逐处所指') from error


def _includes_participants(previous, proposed):
    """补交可改变顺序，不可撤掉已有参与者的作用、特征或状态。"""
    def identity(person):
        return {k: v for k, v in person.items() if k not in ('features', 'states')}

    def includes(old, new):
        return identity(old) == identity(new) and all(
            value in new.get(field, []) for field in ('states', 'features') for value in old.get(field, []))

    return all(any(includes(old, new) for new in proposed) for old in previous)


def _merge_event(events, candidate):
    """只允许同一行动补全有据参与者、叙述或因果，不撤回或改写已有作用。"""
    def occurrence(event):
        return {k: value for k, value in event.items() if k not in ('accounts', 'causes', 'participants', 'transfer', 'judgments')}

    key = occurrence(candidate)
    for index, event in enumerate(events):
        if occurrence(event) != key:
            continue
        if event.get('transfer') and candidate.get('transfer') and event['transfer'] != candidate['transfer']:
            continue
        old, new = event['participants'], candidate['participants']
        adopted = not _includes_participants(new, old)
        if adopted and not _includes_participants(old, new):
            continue
        combined = dict(event)
        if adopted:
            combined['participants'] = new
        if candidate.get('transfer') and not event.get('transfer'):
            combined['transfer'] = candidate['transfer']
        for field in ('accounts', 'causes'):
            entries = list(event.get(field, []))
            for entry in candidate.get(field, []):
                if entry not in entries:
                    entries.append(entry)
            if entries:
                combined[field] = entries
        events[index] = combined
        return combined != event
    return None


def _merge_relation(items, candidate, removed, update):
    """人工决定优先。复核可补齐缺少的依据，不能覆盖已知矛盾或失效出处。"""
    if any(same_relation_evidence(old, candidate) for old in removed):
        return 'protected'
    for index, row in enumerate(items):
        if not same_relation_evidence(row, candidate):
            continue
        if row.get('decision'):
            return 'protected'
        if row.get('needs_review'):
            if not update or not row.get('support_basis') or candidate.get('pending_review'):
                return 'unchanged'
        elif row.get('review_reason') or not row.get('pending_review') or (
                candidate.get('pending_review') and not candidate.get('review_reason')):
            return 'unchanged'
        items[index] = candidate
        return 'adopted'
    items.append(candidate)
    return 'adopted'


def merge_facts(current, result, decisions=(), *, snapshot=None):
    """按变化更新可重核失效依据。遗漏不撤回，重复提交不重复写入。"""
    result['adopted_events'] = []
    changes = {}
    merge_waits(current, result)
    # 只保护本章人工核实已不存在的原判。不同出处、时段或身份须另行判断。
    removed = [row for choice in decisions
               if choice.get('kind') == 'chapter_relation' and choice.get('action') == '核实不存在并移除'
               for row in choice['evidence']]
    for key in ('events', 'relations'):
        items = list(current.get(key, []))
        for index, row in enumerate(result.get(key, [])):
            if key == 'events' and (added := _merge_event(items, row)) is not None:
                if added:
                    result['adopted_events'].append([row['start'], row['end']])
                continue
            if key == 'relations':
                status = _merge_relation(items, row, removed, (result.get('fact_target') or {}).get('mode') == 'update')
                changes.setdefault(status + '_relations', []).append(index)
                continue
            if row not in items:
                items.append(row)
                if key == 'events':
                    result['adopted_events'].append([row['start'], row['end']])
        if items:
            # 重查补齐早先漏掉的关系时，章节与本轮回执都按原文顺序展示。
            if key == 'relations':
                # 新增认知可能只交付事件。复核人工原判的用途，不能更改决定或撤销前的快照。
                items = [dict(row) if row.get('decision') else row for row in items]
                review_ownership([row for row in items if row.get('decision')], current.get('events', []))
                items.sort(key=lambda item: item['start'])
            current[key] = items
    if result.get('stages'):
        result['goal'] = dict(complete=all(stage['complete'] for stage in result['stages']),
                              adopted_events=result['adopted_events'], **changes)
        if snapshot:
            from .review_coverage import record_coverage
            record_coverage(snapshot, current, result)


async def deliver_draft_facts(db, task, inputs, result):
    """同稿接续已核实的实际成果，保留其对应的任务归属。"""
    kept = dict(inputs.get('prior', {}))
    if previous_id := task.input_snapshot.get('agent_request', {}).get('previous_task_id'):
        previous = await db.get(Task, previous_id)
        kept = dict(previous.result)
        for key in ('identity_reading', 'classification_progress', 'reference_progress', 'mention_issues',
                    'source_mentions', 'references', 'mentions', 'features'):
            if key in kept:
                result[key] = kept[key]
    else:
        result['references'] = kept.get('references', [])
        result['source_mentions'] = kept.get('source_mentions', [])
    if not inputs.get('outline_only'):
        merge_facts(kept, result, inputs.get('decisions', []), snapshot=inputs)
        if kept.get('outline'):
            from .revision import check_outline
            result['outline'] = check_outline(kept)
    result['classifications'] = inputs['classifications']
    result['events'] = kept.get('events', [])
    if 'fact_waits' in kept:
        result['fact_waits'] = kept['fact_waits']
    result['relations'] = kept.get('relations', [])
