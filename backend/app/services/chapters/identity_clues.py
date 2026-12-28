"""章内优先的辨识查证。项目只读，同名命中始终是候选。"""
import asyncio
import re
from hashlib import sha256
from typing import Annotated
import json
from typing import Literal

from fastapi import HTTPException
from langchain_core.messages import ToolMessage
from langchain_core.tools import tool
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import load_only

from app.core.permissions import PermissionUnavailable
from app.models.studio import Chapter
from app.schemas.studio.story_evidence import EvidenceQuery
from app.schemas.studio.story_relations import Year
from app.schemas.studio.story_search import CandidateQuery, StorySearchBatch
from app.schemas.studio.story_identities import StoryIdentity
from app.services.chapters.analysis_scope import covered
from app.services.chapters.clue_references import ClueReferences
from app.services.chapters.relation_clues import relation_clues
from app.services.studio.project_access import allows_chapter, allows_story
from app.services.studio.story_evidence import active_exclusion
from app.services.studio.story_identities import ProjectStoryGraph


class Question(BaseModel):
    """项目查证必须由本章获准的原词或候选限定。"""
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=128)
    project: bool = False
    keyword: bool = False
    candidate_id: str | None = Field(None, min_length=1, max_length=64)
    relation: Literal["direct", "common", "paths"] | None = None
    peer_id: str | None = Field(None, min_length=1, max_length=64)
    simultaneous: bool = False
    year_from: Year | None = None
    year_to: Year | None = None
    offset: int = Field(0, ge=0)
    source_id: str | None = Field(None, min_length=1, max_length=64)
    chapter_indices: list[Annotated[int, Field(ge=1, le=2147483647)]] | None = Field(None, min_length=1, max_length=5)
    event: int | None = Field(None, ge=1)
    page_size: int | None = Field(None, ge=1, le=10)
    full_text: bool = False
    item_evidence: bool = False
    outline: bool = False
    summary_index: int | None = Field(None, ge=1, le=2147483647)
    summary_line: int | None = Field(None, ge=1)
    cursor: str | None = Field(None, max_length=80)


class Batch(BaseModel):
    """一次最多查十组不连续位置。"""
    model_config = ConfigDict(extra='forbid')
    queries: list[Question] = Field(min_length=1, max_length=10)


def cited_source(facts, decisions, key):
    """仅可沿命中事实的依据组查看指定决定，类别和出处须同时匹配。"""
    sources = {(('identity' if isinstance(row, StoryIdentity) else 'relation'), str(row.request_id)): row
               for row in decisions}
    for fact in facts:
        for group in fact['groups']:
            for ref in group['sources']:
                decision = sources.get((ref['kind'], key))
                if ref['request_id'] == key and decision:
                    name = decision.attributes['display_name'] if ref['kind'] == 'identity' else decision.semantic
                    return dict(**ref, name=name, stance=group['stance'], fact_id=fact['id'])
    return None


async def summary_clue(db, project_id, query, *, lock=False):
    """多行摘要压缩到一个命中和下一行引用。补取必须重新核对项目与命中范围。"""
    stmt = select(Chapter).options(load_only(Chapter.project_id, Chapter.summary)).where(
        Chapter.project_id == project_id, Chapter.index == query.summary_index)
    chapter = await db.scalar(stmt.with_for_update() if lock else stmt)
    if chapter is None:
        return dict(status='引用失效')
    if chapter.project_id != project_id or not await allows_chapter(db, chapter, "read"):
        return dict(status='读取受限')
    return _summary_line(chapter.summary, query)


def _summary_line(summary, query):
    """旧摘要的续读位置必须仍命中原词。"""
    if not summary.strip():
        return dict(status='资料未建立')
    lines = summary.splitlines()
    if query.summary_line:
        if query.summary_line > len(lines):
            return dict(status='引用失效')
        if query.name not in lines[query.summary_line - 1]:
            return dict(status='无权访问')
    hits = (i for i in range(query.summary_line or 1, len(lines) + 1) if query.name in lines[i - 1])
    if not (number := next(hits, None)):
        return dict(status='范围内无匹配')
    more = next(hits, None)
    return dict(status='仍有剩余' if more else '完整', index=query.summary_index,
                line=number, next_line=more, summary=lines[number - 1])


async def project_matches(budget, project_id, query):
    """仅取命中的称谓条件及其正反证据，不返回整份项目档案。"""
    if project_id != budget.project_id or not budget.verify:
        return dict(status='无权访问')

    async def read(db):
        if not await allows_story(db, project_id, "read"):
            return dict(status='无权访问')
        return await lookup_project(db, project_id, query)

    return await budget.verify(read)


async def lookup_project(db, project_id, query, *, lock=False):
    """查证和采用共用同一资料投影，采用时在写事务中重读。"""
    timed = query.simultaneous or query.year_from is not None or query.year_to is not None
    if (timed and query.relation not in ('common', 'paths')) or (query.peer_id and not query.relation):
        return dict(status="查询失败")
    candidate_options = query.relation or query.source_id or query.keyword or query.candidate_id
    if any((query.chapter_indices, query.event, query.full_text, query.item_evidence, query.outline)):
        if candidate_options or query.summary_index or query.summary_line:
            return dict(status='查询失败')
        from app.services.chapters.fact_use import search_saved
        return await search_saved(db, project_id, query, lock=lock)
    invalid_page = query.page_size and (query.page_size > 5 or query.relation or query.summary_index)
    mixed_summary = query.summary_index and (candidate_options or query.cursor)
    if invalid_page or mixed_summary or (query.summary_line and not query.summary_index):
        return dict(status='查询失败')
    if query.summary_index:
        return await summary_clue(db, project_id, query, lock=lock)
    return await graph_clue(db, project_id, query, lock=lock)


async def graph_clue(db, project_id, query, *, lock=False):
    """投影按原词检索到的项目设定及其对应依据。"""
    graph = ProjectStoryGraph(db, project_id)
    if lock:
        await graph.project(lock=True)
    if query.relation:
        return await relation_clues(graph, query)
    return await candidate_clues(graph, query)


async def candidate_clues(graph, query):
    """按原词或片段查找候选，展开时只返回同一页可见的依据。"""
    search = (CandidateQuery(keyword=query.name, cursor=query.cursor) if query.keyword
              else CandidateQuery(name=query.name, exact=True, cursor=query.cursor))
    results = await graph.search(StorySearchBatch(queries=[search], limit=query.page_size or 5))
    if results.empty:
        return dict(status='资料未建立')
    page, = results.pages
    visible = {item.id for item in page.items}
    items = []
    for item, hits in zip(page.items, page.hits):
        if query.candidate_id and item.id != query.candidate_id:
            continue
        evidence = await graph.evidence(EvidenceQuery(kind='identity', subject_id=item.id))
        keys = {hit.id for hit in hits}
        if query.candidate_id:
            fields = {'kind', 'identification', 'occupations', 'experiences', 'identifying_traits'}
            keys.update(fact.id for fact in evidence.items if fact.field in fields)
        facts = [fact.model_dump(mode='json', exclude_none=True) for fact in evidence.items if fact.id in keys]
        if query.source_id:
            if source := cited_source(facts, evidence.decisions, query.source_id):
                return dict(status='完整', source=source)
            continue
        candidate = dict(id=item.id, name=item.attributes['display_name'], facts=facts)
        if query.candidate_id:
            # 阶段特征只随角色返回，不追加为身份的长期特征。
            candidate['roles'] = [role.model_dump(exclude_none=True, exclude={'notes'}) for role in item.roles]
        # 身份级决定随身份跨称谓生效。只列同页可见的另一端，不借此暴露无关人物。
        identity = next((fact for fact in evidence.items if fact.field == 'identity'), None)
        if identity and (decision := active_exclusion(identity)):
            candidate['exclusion'] = decision.model_dump(mode='json', include={'request_id', 'scope', 'reason'})
        peers = {str(key) for review in evidence.distinctions for key in (review.subject_id, review.peer_id)
                 if str(key) != item.id and str(key) in visible}
        if peers:
            candidate['distinct_from'] = sorted(peers)
        items.append(candidate)
    if (query.candidate_id and not items) or (query.source_id and page.status not in ('more', 'limited')):
        return dict(status='引用失效')
    status = {'complete': '完整', 'no_match': '范围内无匹配', 'more': '仍有剩余', 'limited': '触限'}
    return dict(status=status[page.status], items=items, next_cursor=page.next_cursor)


def fingerprint(matches):
    return sha256(json.dumps(matches, sort_keys=True).encode()).hexdigest()


async def current_clues(db, project_id, checks, *, lock=False):
    """只核对工具实际引用的项目资料。无法重读时不得将旧回包视为有效。"""
    if checks and not project_id:
        return False
    if checks and not await allows_story(db, project_id, "read"):
        raise HTTPException(403, "无权读取故事资料")
    for check in checks:
        try:
            matches = await lookup_project(db, project_id, Question.model_validate(check['query']), lock=lock)
        except (HTTPException, ValidationError, TimeoutError):
            return False
        if fingerprint(matches) != check['digest']:
            return False
    return True


def previous_rows(inputs):
    """首轮与按名补查共用可读范围。整行传送前须同时核对角色、阶段疑问等所有嵌套出处。"""
    def valid(ref):
        return (not ref.get('needs_review') and covered(ref, inputs.authorized)
                and inputs.raw_text[ref['start']:ref['end']] == ref['excerpt'])

    return [row for row in inputs.prior.get('identity_reading', []) if valid(row)
            and all(valid(ref) for key in ('aliases', 'evidence', 'roles', 'role_questions')
                    for ref in row.get(key, []))]


class IdentityClues:
    """只有当前上下文仍包含同一项资料时才省略重发。"""

    def __init__(self, llm, inputs, spans):
        self.llm = llm
        self.inputs = inputs
        self.spans = spans
        self.refs = ClueReferences()
        self.visible = []
        self.delivered = set()
        self.cursors = set()
        self.prior = set()
        self.checks = []

    def current(self):
        """在下一次外发或修正前重读，复核不新增模型请求。"""
        async def read(db):
            try:
                return await current_clues(db, self.inputs.clue_project, self.checks)
            except HTTPException as exc:
                from app.services.llm.task_dispatch import DispatchDenied
                raise DispatchDenied() from exc

        return not self.checks or asyncio.run_coroutine_threadsafe(
            self.llm.budget.verify(read), self.llm.loop).result()

    def observe(self, messages):
        """压缩后按实际可见的工具消息重新计算。"""
        rows = [row for msg in messages
                if isinstance(msg, ToolMessage) and msg.name == 'identity_clues' and msg.status == 'success'
                for row in json.loads(msg.content).get('results', [])]
        self.delivered = {row['delivery'] for row in rows if 'delivery' in row}
        self.visible = [row['project'] for row in rows if 'project' in row]
        self.prior = {item['id'] for row in rows for item in row.get('prior', [])}

    def _positions(self, question):
        for unit, (left, right) in enumerate(self.spans, 1):
            start = self.inputs.raw_text.find(question.name, max(left, question.offset), right)
            while start >= 0:
                yield dict(unit=unit, start=start, end=start + len(question.name))
                start = self.inputs.raw_text.find(question.name, start + 1, right)

    def _lookup(self, question):
        """每页最多 20 个位置。无章内可读命中时拒绝项目查询，避免借工具遍历项目。
        prior 和 visible 只简写当前上下文已见的记录，消息压缩后由 observe 重建。
        """
        def matches_name(row):
            return (row['name'] == question.name
                    or any(alias['excerpt'] == question.name for alias in row.get('aliases', [])))

        local = [row['id'] for row in self.inputs.identities if matches_name(row)]
        prior = []
        for row in previous_rows(self.inputs):
            if not matches_name(row):
                continue
            if row['id'] in self.prior:
                local.append(row['id'])
            else:
                prior.append(row)
                self.prior.add(row['id'])
        positions = []
        result = dict(positions=positions, candidates=local, prior=prior)
        for position in self._positions(question):
            if len(positions) == 20:
                result.update(status='仍有剩余', next_offset=position['start'])
                break
            positions.append(position)
        else:
            result['status'] = '完整' if prior else '已提供' if positions or local else '范围内无匹配'
        if not question.project:
            self.refs.describe(result, {})
            return result
        question = self.refs.resolve(question)
        if self.inputs.batch_questions:
            # 此批只有预览中明确选中的问题获准，不回查执行期间变化的图谱或同批结果。
            items = [row for row in self.inputs.batch_questions if row['name'] == question.name]
            extra = question.model_dump(exclude_defaults=True, exclude={'name', 'project', 'offset'})
            if items and (positions or local or prior) and not extra:
                result['project'] = dict(status='批次已确认依据', review_questions=items)
            else:
                result['project'] = dict(status='超出批次范围')
        elif not self.inputs.clue_project or not (positions or local or prior):
            result['project'] = dict(status='无权访问')
        elif question.cursor and question.cursor not in self.cursors:
            valid = re.fullmatch(r'[0-9]{1,10}-[0-9a-f]{64}', question.cursor)
            result['project'] = dict(status='引用失效' if valid else '查询失败')
        if 'project' in result:
            return result
        if question.relation:
            seen = {item['id'] for page in self.visible if not page.get('relation')
                    for item in page.get('items', []) if 'id' in item}
            if question.candidate_id not in seen or (question.peer_id and question.peer_id not in seen):
                result['project'] = dict(status='无权访问')
                return result
        try:
            matches = asyncio.run_coroutine_threadsafe(
                project_matches(self.llm.budget, self.inputs.clue_project, question), self.llm.loop).result()
        except HTTPException as exc:
            matches = dict(status={403: '无权访问', 404: '引用失效', 409: '引用失效'}.get(exc.status_code, '查询失败'))
        except (SQLAlchemyError, ValidationError, TimeoutError, PermissionUnavailable):
            matches = dict(status='查询失败')
        self.refs.describe(result, matches)
        result['project'] = matches
        if cursor := matches.get('next_cursor'):
            self.cursors.add(cursor)
        if not any(matches.get(key) for key in ('items', 'summary', 'source', 'paths', 'uncertain_paths')):
            return result
        check = dict(query=question.model_dump(exclude_defaults=True), digest=fingerprint(matches))
        if check not in self.checks:
            self.checks.append(check)
        # 同一结果也可能来自不同查证条件。只省略当前上下文已有的完整同参回包。
        delivery = fingerprint(check)
        if delivery in self.delivered:
            result['project'] = dict(status='已提供', original_status=matches['status'])
            for key in ('next_cursor', 'next_line', 'index', 'line'):
                if matches.get(key):
                    result['project'][key] = matches[key]
        else:
            result['delivery'] = delivery
            self.delivered.add(delivery)
            self.visible.append(matches)
        return result

    def _batch(self, queries):
        """按工具实际 JSON 计量。各问独立限页，整次还需为其余问题的触限提示留位。"""
        def size(rows):
            return len(json.dumps(dict(results=rows), ensure_ascii=False).encode())

        blocked = dict(status='触限', project=dict(status='触限', reason='bytes'))
        rows = [blocked] * len(queries)
        for index, question in enumerate(queries):
            # 未送达的原句、引用和续页不能计为已提供，也不能成为后续采用的前提。
            before = (self.prior.copy(), self.refs.bindings.copy(), self.cursors.copy(),
                      self.delivered.copy(), len(self.visible), len(self.checks))
            row = rows[index] = self._lookup(question)
            limit = 32
            if question.project:
                if question.source_id or question.chapter_indices or question.summary_index:
                    limit = 24
                elif question.candidate_id or question.relation:
                    limit = 16
                else:
                    limit = 8
            if size([row]) > limit * 1024 or size(rows) > 32 * 1024:
                self.prior, self.refs.bindings, self.cursors, self.delivered, visible, checks = before
                del self.visible[visible:]
                del self.checks[checks:]
                rows[index] = blocked if question.project else dict(status='触限', reason='bytes')
        return rows

    def as_tool(self):
        """仅允许查证，不接受项目标识或修改范围。"""
        @tool(args_schema=Batch)
        def identity_clues(queries: list[Question]) -> dict:
            """先查章内原词 name 的位置和候选。必要时 project=true 查候选条件及反证，keyword=true 按原词片段查经历或特征，candidate_id 展开同一查询页的指定候选，relation 查已见候选的 direct 直接关系、common 共同邻居、paths 有界路径，peer_id 指另一候选，common 和 paths 默认查曾经关联，simultaneous=true 查同期，可加 year_from 和 year_to 限定剧情年份，cursor 续查，source_id 查所列出处，summary_index 查指定章摘要，summary_line 按 next_line 补取。chapter_indices 指定最多五章查正式事件，outline=true 按原词查正式大纲与事件号，page_size 限制候选数，item_evidence=true 按物件查独立交接与权属依据，单章加 event 直达原句，序号从 1 开始。未查到不撤销依据，项目候选不自动关联。"""
            from app.tool_tracing import project_lookup
            result = self.llm.identity_clues(queries, self._batch)
            project_lookup(queries, result["results"])
            return result

        identity_clues.handle_validation_error = lambda _: json.dumps(dict(status="查询失败"), ensure_ascii=False)
        return identity_clues
