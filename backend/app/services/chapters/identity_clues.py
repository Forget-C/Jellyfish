"""章内优先的辨识查证。项目只读，同名命中始终是候选。"""
import asyncio
import json
from threading import Lock

from fastapi import HTTPException
from langchain_core.messages import ToolMessage
from langchain_core.tools import tool
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.core.db import async_session_maker
from app.models.studio import Chapter
from app.schemas.studio.story_evidence import EvidenceQuery
from app.schemas.studio.story_search import CandidateQuery, StorySearchBatch
from app.services.studio.story_identities import ProjectStoryGraph


class Question(BaseModel):
    """项目查证必须由本章获准的原词或候选限定。"""
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=128)
    project: bool = False
    source_id: str | None = Field(None, min_length=1, max_length=64)
    summary_index: int | None = Field(None, ge=1)
    cursor: str | None = Field(None, max_length=80)


class Batch(BaseModel):
    """一次最多查十组不连续位置。"""
    model_config = ConfigDict(extra='forbid')
    queries: list[Question] = Field(min_length=1, max_length=10)


async def project_matches(project_id, query):
    """仅取命中的称谓条件及其正反证据，不返回整份项目档案。"""
    async with async_session_maker() as db:
        if query.summary_index and (query.source_id or query.cursor):
            return dict(status='查询失败')
        if query.summary_index:
            summary = await db.scalar(select(Chapter.summary).where(
                Chapter.project_id == project_id, Chapter.index == query.summary_index))
            if summary is None:
                return dict(status='引用失效')
            if not summary.strip():
                return dict(status='资料未建立')
            lines = [(i, line) for i, line in enumerate(summary.splitlines(), 1) if query.name in line]
            if not lines:
                return dict(status='范围内无匹配')
            number, line = lines[0]
            return dict(status='完整' if len(lines) == 1 else '仍有剩余',
                        index=query.summary_index, line=number, summary=line)
        graph = ProjectStoryGraph(db, project_id)
        search = CandidateQuery(name=query.name, exact=True, cursor=query.cursor)
        results = await graph.search(StorySearchBatch(queries=[search]))
        if results.empty:
            return dict(status='资料未建立')
        page, = results.pages
        items = []
        for item, hits in zip(page.items, page.hits):
            evidence = await graph.evidence(EvidenceQuery(kind='identity', subject_id=item.id))
            keys = {hit.id for hit in hits}
            facts = [fact.model_dump(mode='json', exclude_none=True) for fact in evidence.items if fact.id in keys]
            if query.source_id:
                for fact in facts:
                    for group in fact['groups']:
                        for ref in group['sources']:
                            if ref['request_id'] != query.source_id:
                                continue
                            for decision in evidence.decisions:
                                if str(decision.request_id) == query.source_id:
                                    name = (decision.attributes['display_name'] if ref['kind'] == 'identity'
                                            else decision.semantic)
                                    return dict(status='完整', source=dict(**ref, name=name, stance=group['stance'],
                                                                         fact_id=fact['id']))
                continue
            items.append(dict(id=item.id, name=item.attributes['display_name'], facts=facts))
        if query.source_id and page.status not in ('more', 'limited'):
            return dict(status='引用失效')
        status = {'complete': '完整', 'no_match': '范围内无匹配', 'more': '仍有剩余', 'limited': '仍有剩余'}
        return dict(status=status[page.status], items=items, next_cursor=page.next_cursor)


class IdentityClues:
    """只有当前上下文仍包含同一项资料时才省略重发。"""

    def __init__(self, llm, inputs, spans):
        self.llm = llm
        self.inputs = inputs
        self.spans = spans
        self.visible = []
        self.lock = Lock()

    def observe(self, messages):
        """压缩后按实际可见的工具消息重新计算。"""
        self.visible = [row['project'] for msg in messages
                        if isinstance(msg, ToolMessage) and msg.name == 'identity_clues' and msg.status == 'success'
                        for row in json.loads(msg.content).get('results', []) if 'project' in row]

    def _lookup(self, question):
        positions = []
        for unit, (left, right) in enumerate(self.spans, 1):
            start = self.inputs.raw_text.find(question.name, left, right)
            while start >= 0:
                positions.append(dict(unit=unit, start=start, end=start + len(question.name)))
                start = self.inputs.raw_text.find(question.name, start + 1, right)
        local = [row['id'] for row in self.inputs.identities if row['name'] == question.name
                 or any(alias['excerpt'] == question.name for alias in row.get('aliases', []))]
        result = dict(positions=positions, candidates=local, status='已提供' if positions or local else '范围内无匹配')
        if not question.project:
            return result
        if not self.inputs.clue_project or not (positions or local):
            result['project'] = dict(status='无权访问')
            return result
        try:
            matches = asyncio.run_coroutine_threadsafe(
                project_matches(self.inputs.clue_project, question), self.llm.loop).result()
        except HTTPException as exc:
            matches = dict(status={403: '无权访问', 404: '引用失效', 409: '引用失效'}.get(exc.status_code, '查询失败'))
        except (SQLAlchemyError, ValidationError, TimeoutError):
            matches = dict(status='查询失败')
        if matches.get('source') and matches in self.visible:
            result['project'] = dict(status='已提供', reference=question.source_id)
        elif matches.get('summary') and matches in self.visible:
            result['project'] = dict(status='已提供', index=matches['index'], line=matches['line'])
        elif matches.get('items') and matches in self.visible:
            result['project'] = dict(status='已提供', references=[item['id'] for item in matches['items']])
        else:
            self.visible.append(matches)
            result['project'] = matches
        return result

    def as_tool(self):
        """仅允许查证，不接受项目标识或修改范围。"""
        @tool(args_schema=Batch)
        def identity_clues(queries: list[Question]) -> dict:
            """按本章原词逐项查位置和候选。需要项目正反依据时设 project，可用 cursor 续查。"""
            with self.lock:
                self.llm.tool()
                return dict(results=[self._lookup(query) for query in queries])

        identity_clues.handle_validation_error = lambda _: json.dumps(dict(status="查询失败"), ensure_ascii=False)
        return identity_clues
