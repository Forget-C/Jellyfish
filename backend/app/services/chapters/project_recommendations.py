"""只对已有项目身份提出建议。正式关联仍由创作者逐项或批量确认。"""
from collections import Counter

from fastapi import HTTPException

from app.schemas.studio.story_evidence import EvidenceQuery
from app.schemas.studio.story_identities import StoryDetails
from app.schemas.studio.story_search import CandidateQuery, StorySearchBatch
from app.services.studio.story_splits import history as split_history
from app.services.studio.story_evidence import active_exclusion
from app.services.studio.story_identities import ProjectStoryGraph


def local_people(state):
    return {row['id']: row for group in (state, state.get('identity_reading') or {})
            for row in group.get('identities', [])}


def shared_basis(local, person):
    """只绑定实际一致的辨识依据，称谓、顺序和无关设定改变不影响关联。"""
    attrs = local.get('attributes') or {}
    fields = ('identification', 'experiences', 'identifying_traits', 'occupations')
    return sorted([fact.field, fact.value] for fact in person.facts
                  if fact.field in fields and fact.statement == 'affirmed' and fact.value
                  and fact.value in (attrs.get(fact.field) if isinstance(attrs.get(fact.field), list)
                                     else [attrs.get(fact.field)]))


async def review_match(graph, local, person, match):
    """仅复核本次所用的证据和身份级决定。"""
    if match.get('needs_review') or local.get('needs_review'):
        return '章内依据有变化，请核对'
    attrs = local.get('attributes') or {}
    if attrs.get('kind') and attrs['kind'] != person.attributes.get('kind'):
        return '身份类型冲突，请核对'
    version = match.get('project_revision', person.revision)
    if person.revision != version and any(
            split.plan.original.id == person.id and split.plan.original.revision >= version
            for split in await split_history(graph, person.id)):
        return '项目身份已拆分，请核对原句所指'
    basis = shared_basis(local, person)
    if any(row not in basis for row in match.get('match_basis', [])):
        return '辨识依据改变，请核对'
    report = await graph.evidence(EvidenceQuery(kind='identity', subject_id=person.id))
    return _review_decisions(report, local, basis)


def _review_decisions(report, local, basis):
    for fact in report.items:
        if (fact.field == 'identity' or [fact.field, fact.value] in basis
                or (fact.field in ('display_name', 'aliases') and fact.value == local['name'])):
            if decision := active_exclusion(fact):
                return '人工排除，请核对：' + decision.reason
            if fact.pending or fact.blocked:
                return '辨识依据存在反证，请核对'
    return ''


async def _suggest(graph, option, local, page, occupied):
    if page.status == 'no_match':
        return
    if page.status != 'complete' or len(page.items) != 1:
        option['project_review'] = '称谓多解或尚未查完，请逐项核对'
        return
    person, = page.items
    reason = await review_match(graph, local, person, {})
    attrs = local.get('attributes') or {}
    basis = shared_basis(local, person)
    if (person.id in occupied or any(f.get('conflict') for f in option.get('fields', []))
            or any(fact.statement != 'affirmed' for fact in person.facts)
            or any(hit.condition for hit in page.hits[0])
            or any(attrs.get(key) and attrs[key] != value for key, value in person.attributes.items()
                   if key in ('kind', 'identification') and value)):
        reason = reason or '已有对应、称谓条件或反证，请逐项核对'
    if reason or not basis:
        option['project_review'] = reason or '只有称谓相符，缺少独立辨识依据'
        return
    option['recommendation'] = dict(id=person.id, revision=person.revision,
                                    name=person.attributes['display_name'],
                                    basis='、'.join(value for _, value in basis))


async def recommend(db, chapter, impact):
    """只在获准预览确认清单时限量查找，不把检索结果写入章节。"""
    graph = ProjectStoryGraph(db, chapter.project_id)
    state = impact['understanding']
    people = local_people(state)
    linked = {row['owner']: row for row in state.get('project_matches', [])}
    occupied = {row['project_identity_id'] for row in linked.values()}
    candidates = []
    for option in impact['evidence']:
        if option['kind'] != 'identity':
            continue
        owner = option['owner']
        if owner in linked:
            match = linked[owner]
            try:
                person, = (await graph.details(StoryDetails(ids=(match['project_identity_id'],)))).items
                reason = await review_match(graph, people[owner], person, match)
            except HTTPException as error:
                if error.status_code != 404:
                    raise
                reason = '目标已失效，请核对'
            if reason:
                option['project_review'] = reason
        elif option['effective'] and not option['retained'] and len(option['name']) <= 255:
            candidates.append(option)
    if not candidates:
        return
    for option in candidates[10:]:
        option['project_review'] = '超出本次十项推荐范围，可单独查找'
    queries = [CandidateQuery(name=row['name'], exact=True) for row in candidates[:10]]
    result = await graph.search(StorySearchBatch(queries=queries))
    for option, page in zip(candidates, result.pages):
        await _suggest(graph, option, people[option['owner']], page, occupied)
    counts = Counter(row['recommendation']['id'] for row in candidates if 'recommendation' in row)
    for option in candidates:
        if 'recommendation' in option and counts[option['recommendation']['id']] > 1:
            del option['recommendation']
            option['project_review'] = '本章多人对应同一目标，请先核对是否需要合并'
