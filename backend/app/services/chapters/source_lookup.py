"""身份摘要只保存原始记录的索引，改稿后不沿用旧推断。"""
import json
from typing import Literal

from langchain_core.messages import ToolMessage
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.services.directing.errors import DirectingOutputError
from app.services.directing.task_budget import BudgetExceeded


def check_segment_lookup(budget, required):
    """查证需另一次请求接收结果，不能挤占后续各段首读及跨段核对。"""
    if budget.recovering or budget.replay_searches:
        return
    view = budget.report()
    for layer in ('task', 'operation'):
        left = view[layer]['remaining']
        if left['requests'] <= required or any(not left[key] for key in ('input', 'output', 'seconds')):
            raise DirectingOutputError('跨段核对预留或查证结果读取额度不足，请核对未完成范围')


def summarize(data, text):
    """按本章有效身份和自动提及重建查证入口。"""
    if not data:
        return data
    summaries = {}
    anchors = {}

    def anchor(row, key):
        anchors.setdefault((row['start'], row['end']), set()).add(key)

    for person in data.get('identities', []):
        if person.get('needs_review') or text[person['start']:person['end']] != person['excerpt']:
            continue
        anchor(person, person['id'])
        names = [person['name'], person['excerpt']]
        for alias in person.get('aliases', []):
            if not alias.get('needs_review') and text[alias['start']:alias['end']] == alias['excerpt']:
                anchor(alias, person['id'])
                names.append(alias['excerpt'])
        summaries[person['id']] = dict(names=list(dict.fromkeys(names)), mentions=[], conflicts=[])
    for index, row in enumerate(data.get('mentions', [])):
        if row.get('needs_review'):
            continue
        key = row['identity_id']
        if key not in summaries and row.get('target') == key:
            continue
        entry = summaries.setdefault(key, dict(names=[row['name']], mentions=[], conflicts=[]))
        entry['mentions'].append(index)
        anchor(row, key)
        if row['excerpt'] not in entry['names']:
            entry['names'].append(row['excerpt'])
        target = row.get('target')
        if target in summaries and (target != key or any(
                c['kind'] not in ('直接', '间接', '弱相关') for c in row.get('clues', []))):
            summaries[target]['conflicts'].append(index)
    for index, feature in enumerate(data.get('features', [])):
        if not feature.get('needs_review'):
            for key in anchors.get((feature['start'], feature['end']), ()):
                summaries[key].setdefault('features', {}).setdefault(feature['detail'], []).append(index)
    owners = {}
    for key, entry in summaries.items():
        for name in entry['names']:
            owners.setdefault(name, set()).add(key)
    for index, event in enumerate(data.get('events', [])):
        if not event.get('needs_review'):
            for key in {key for person in event['participants'] for key in owners.get(person['name'], ())}:
                summaries[key].setdefault('events', []).append(index)
    result = dict(data)
    if data.get("relations"):
        from app.services.chapters.independent_relations import review_relations, review_ownership
        result["relations"] = [dict(row) for row in review_relations(data, text)]
        # 只刷新既有冲突的出处，不能在重读时撤回已采用的归属。
        review_ownership([row for row in result["relations"] if row.get("conflicting_views")],
                         data.get("events", []))
    if result.get('outline'):
        from app.services.chapters.revision import check_outline
        result['outline'] = check_outline(result)
    if summaries:
        result['summaries'] = summaries
    else:
        result.pop('summaries', None)
    return result or None


class SourceQuery(BaseModel):
    """仅按本任务分配的身份编号取数，不接受外部资源定位符。"""
    model_config = ConfigDict(extra='forbid')
    ref: str
    max_bytes: int | None = Field(default=None, gt=0, strict=True)
    sections: list[Literal['aliases', 'references', 'source', 'mentions', 'features', 'events', 'conflicts']] = Field(min_length=1)


LOOKUP = dict(type='function', function=dict(name='lookup_source', description='查阅称谓、指代、原文、提及、特征、事件、反证。容量不足时保留待核对。',
                                             parameters=SourceQuery.model_json_schema()))


class SourceLookup:
    """查询缓存和短编号的生命周期均为一个冻结的任务。"""

    def __init__(self, inputs):
        self.people = {}
        self.review_sources = {}
        self.sent = set()
        self.pending = set()
        ids = {row['id'] for row in inputs.identities}
        index = 0
        for person in inputs.identities:
            index += 1
            while f'i{index}' in ids:
                index += 1
            self.people[f'i{index}'] = person
        self.refs = {person['id']: ref for ref, person in self.people.items()}
        for ref, person in self.people.items():
            references = []
            for row in person.get('references', []):
                item = dict(row)
                for field in ('targets', 'excluded'):
                    if field in item:
                        item[field] = [self.refs[k] for k in item[field] if k in self.refs]
                references.append(item)
            self.people[ref] = dict(person, references=references)
        # 原文已屏蔽部分不通过历史摘录重新暴露。
        self.prior = {}
        for key, rows in inputs.prior.items():
            self.prior[key] = []
            for row in rows:
                start = row.get('passage_start', row['start'])
                if (inputs.raw_text[start:start + len(row['excerpt'])] == row['excerpt']
                        and all(inputs.raw_text[c['start']:c['end']] == c['quote'] for c in row.get('clues', []))
                        and (not row.get('evidence') or row['evidence'] in inputs.raw_text)):
                    self.prior[key].append(row)
        data = summarize(dict(self.prior, identities=inputs.identities), inputs.raw_text)
        self.summaries = (data or {}).get('summaries', {})
        payload = inputs.model_dump(exclude={'prior', 'authorized'})
        payload['identities'] = [dict(id=ref, name=row['name'], excerpt=row['excerpt'],
                                      aliases=self.summaries[row['id']]['names'],
                                      features=list(self.summaries[row['id']].get('features', {})),
                                      conflict_count=len(self.summaries[row['id']]['conflicts']),
                                      constraints=[{k: v for k, v in r.items() if k not in ('evidence', 'reason')}
                                                   for r in row.get('references', [])])
                                 for ref, row in self.people.items()]
        self.prompt = json.dumps(payload, ensure_ascii=False)

    def resolve(self, ref):
        """保留原文指称，短编号只在本任务中还原。"""
        return self.people[ref]['id'] if ref in self.people else ref

    def query(self, call, available):
        """只发送模型在本轮上下文中尚未见过的部分。"""
        try:
            query = SourceQuery.model_validate(call['args'])
            if query.ref in self.review_sources and query.sections == ['source']:
                person = self.review_sources[query.ref]
            else:
                person = self.people[query.ref]
        except (KeyError, ValidationError):
            return {'error': '无权操作'}
        if call['name'] != 'lookup_source':
            return {'error': '无权操作'}
        limit = min(available, query.max_bytes or available)
        delta = {}
        for section in query.sections:
            key = (query.ref, section)
            if key in self.sent:
                continue
            if section == 'source':
                delta[section] = {k: person[k] for k in ('start', 'end', 'excerpt')}
            elif section in ('mentions', 'conflicts', 'features', 'events'):
                summary = self.summaries[person['id']]
                indices = summary.get(section, [])
                if section == 'features':
                    indices = sorted(i for values in summary.get('features', {}).values() for i in values)
                records = 'mentions' if section == 'conflicts' else section
                delta[section] = []
                for index in indices:
                    item = dict(self.prior[records][index])
                    if records == 'mentions':
                        for field in ('target', 'identity_id'):
                            item[field] = self.refs.get(item.get(field))
                        if item.get('clues'):
                            item['clues'] = [dict(c, against=self.refs.get(c.get('against'), c.get('against')))
                                             for c in item['clues']]
                    delta[section].append(item)
            else:
                delta[section] = person.get(section, [])
            if len(json.dumps(delta, ensure_ascii=False).encode()) > limit:
                delta.pop(section)
                delta.setdefault('pending', []).append(section)
                self.pending.add(key)
            else:
                self.pending.discard(key)
                self.sent.add(key)
        return delta

    def run(self, llm, messages):
        """工具和模型请求共享 Worker 额度，无写操作或媒体入口。"""
        tools = [LOOKUP] if self.people or self.review_sources else []
        while True:
            if llm.budget.remaining_input(messages, tools) < 0:
                raise BudgetExceeded('原文分析超过模型可用输入容量')
            response = llm.invoke(messages, tools=tools)
            if response.response_metadata.get('finish_reason') in ('length', 'max_tokens', 'max_output_tokens'):
                raise DirectingOutputError('原文分析输出被截断，未能完成核对')
            if not tools or not response.tool_calls:
                return response
            messages.append(response)
            available = llm.budget.remaining_input(messages, [LOOKUP])
            for call in response.tool_calls:
                llm.tool()
                result = self.query(call, available)
                message = ToolMessage(content=json.dumps(result, ensure_ascii=False), tool_call_id=call['id'])
                messages.append(message)
                available -= len(str(message).encode())
