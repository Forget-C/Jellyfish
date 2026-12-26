"""只在一次执行内还原逐字查证的短引用。"""
from dataclasses import replace
from hashlib import sha256
import json
from threading import Lock
from secrets import token_urlsafe

from langchain_core.messages import ToolMessage

from app import agent_execution as ae
from app.services.directing.errors import DirectingOutputError


def material_digest(result):
    """工具原文与提供方请求用同一摘要格式，对象键顺序和空白不影响核对。"""
    return sha256(json.dumps(result, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def compact_search(result):
    """正文随请求发送，查证只省略重复上下文，保留逐字出处及其位置。"""
    return dict(result, matches=[{k: v for k, v in row.items() if k != "context"}
                                 for row in result["matches"]]) if "matches" in result else result


def delivery_plan(messages, records):
    """仅用末轮实际工具消息匹配待送达材料。历史重复引用、模型自述不能代替工具回执。"""
    pending = {i: record for i, record in enumerate(records)
               if record["received"] is None and not record.get("retained_only")}
    plan = []
    for message in reversed(messages):
        if message.get("role") != "tool" or not pending:
            break
        try:
            value = json.loads(message["content"])
        except (TypeError, ValueError):
            continue
        if not isinstance(value, dict):
            continue
        origin = "agent"
        if "material" in value:
            value = value["material"]["result"]
            origin = "program"
        digest = material_digest(value)
        for index, record in pending.items():
            if record.get("call_id") and record["call_id"] != message.get("tool_call_id"):
                continue
            if record["origin"] == origin and digest in (record["original"], record["compact"]):
                plan.append((index, digest))
                del pending[index]
                break
    if pending:
        raise DirectingOutputError("查证必要出处尚未送达，请核对本次输入")
    return plan


class Evidence:
    """按授权片段分别搜索，任何上下文都不跨越片段边界。"""

    def __init__(self, inputs, *, questions=None):
        self.questions = questions
        self.credited = set()
        self.text = inputs.raw_text
        self.spans = tuple((a, b) for a, b in (inputs.authorized or [(0, len(self.text))]))
        self.references = {}
        self.positions = {}
        self.lock = Lock()

    @staticmethod
    def obtained(result, origin):
        """只保存查证与允许截取的摘要，回包前不确认送达。"""
        return dict(origin=origin, original=material_digest(result), compact=material_digest(compact_search(result)),
                    received=None)

    def received(self, request, usage):
        """仅在模型回包后核对本轮实发文字。新增范围不代表已解决语义疑问。"""
        replies = []
        for message in reversed(request):
            if not isinstance(message, ToolMessage):
                break
            if message.name == 'search_source':
                replies.append(('agent', json.loads(message.content)))
            elif message.name == 'submit_events' and (material := json.loads(message.content).get('material')):
                replies.append(('program', material['result']))
        if not replies:
            return
        payload = json.loads(request[1].content)
        base = payload.get('segment_start', 0)
        visible = payload.get('raw_text', '')
        reading = usage.setdefault('reading', [])
        seen = {i for item in reading for a, b in item['new_text'] for i in range(a, b)}
        if 'raw_text' not in payload:
            seen.update(self._excerpt_positions(payload))
        for origin, result in reversed(replies):
            positions, fresh = [], []
            for row in result.get('matches', []):
                start, end = row['start'], row['end']
                positions.append([start, end])
                if not row.get('context'):
                    continue
                left = next(a for a, b in self.spans if a <= start < end <= b)
                first = max(left, start - 32)
                for i, char in enumerate(row['context'], first):
                    if i in seen or (0 <= i - base < len(visible) and visible[i - base] == char):
                        continue
                    seen.add(i)
                    if fresh and fresh[-1][1] == i:
                        fresh[-1][1] += 1
                    else:
                        fresh.append([i, i + 1])
            reading.append(dict(origin=origin, request=usage['requests'], status=result.get('status'),
                                positions=positions, new_text=fresh))

    def _excerpt_positions(self, value):
        """大纲复用的事件、疑问及嵌套依据已随请求发出，不把原句重复计入新增正文。"""
        if isinstance(value, dict):
            start = value.get('passage_start', value.get('start'))
            excerpt = value.get('excerpt')
            if isinstance(start, int) and isinstance(excerpt, str) and self.text.startswith(excerpt, start):
                yield from range(start, start + len(excerpt))
            value = list(value.values())
        if isinstance(value, list):
            for item in value:
                yield from self._excerpt_positions(item)

    def restore(self, result):
        """同一授权输入的已核实查证结果恢复原引用，供后续回读。"""
        with self.lock:
            for row in result.get('matches', []):
                start, end = row['start'], row['end']
                if not any(a <= start < end <= b and self.text[start:end] == row['excerpt']
                           and self.text[max(a, start - 32):min(b, end + 32)] == row['context']
                           for a, b in self.spans):
                    raise DirectingOutputError('无法还原授权原文，请重新查证')
            for gain in result.get('gains', []):
                self.credited.add((*gain['problem'], *gain.get('range', ())))
            for row in result.get('matches', []):
                key = row['reference']
                self.references[key] = row
                self.positions[row['start'], row['end']] = key

    def permits(self, query, reference, offset):
        """只允许已发引用或授权片段内的起点。零游标表示从首个授权片段开始。"""
        if reference:
            return not query and not offset and reference in self.references
        return bool(query.strip()) and (offset == 0 or any(a <= offset < b for a, b in self.spans))

    def query(self, query='', reference='', offset=0):
        """按字面查找，或回读本次执行已经发出的短引用。"""
        with self.lock:
            result = self._query(query, reference, offset)
            if self.questions and (questions := self.questions()):
                result['gains'] = self._gains(questions, result, query)
            return result

    def _gains(self, questions, result, query):
        """必要字面条件由业务指定。只有查遍授权材料才能据此排除。"""
        gains = []
        for key, literal, reason in questions:
            if key in self.credited:
                continue
            if reason == '排除候选':
                if result['status'] == '范围内无匹配' and query == literal:
                    self.credited.add(key)
                    gains.append(dict(problem=key, reason=reason, checked=[list(span) for span in self.spans]))
                continue
            left, right = key[:2]
            for row in result.get('matches', []):
                start = self.text.find(literal, max(left, row['start']), min(right, row['end']))
                if start >= 0:
                    span = [start, start + len(literal)]
                    credit = (*key, *span)
                    if credit not in self.credited:
                        self.credited.add(credit)
                        gains.append(dict(problem=key, reason=reason, range=span, reference=row['reference']))
        return gains

    def _query(self, query, reference, offset):
        if reference and not query and offset == 0:
            row = self.references.get(reference)
            return dict(status='完整', matches=[row]) if row else dict(status='引用无效')
        if reference or not query.strip() or offset < 0:
            return dict(status='查询无效')
        if offset > len(self.text):
            return dict(status='查询失败')
        if offset and not any(a <= offset < b for a, b in self.spans):
            return dict(status='无权访问')
        return self._page(query, offset)

    def _page(self, query, offset):
        matches, reused = [], []
        for a, b in self.spans:
            start = self.text.find(query, max(offset, a), b)
            while start >= 0:
                if len(matches) + len(reused) == 20:
                    return dict(status='仍有剩余' if matches else '已提供',
                                matches=matches, references=reused, next_offset=start)
                end = start + len(query)
                if key := self.positions.get((start, end)):
                    reused.append(key)
                else:
                    key = token_urlsafe(9)
                    row = dict(start=start, end=end, excerpt=query, reference=key,
                               context=self.text[max(a, start - 32):min(b, end + 32)])
                    self.positions[start, end] = key
                    self.references[key] = row
                    matches.append(row)
                start = self.text.find(query, start + 1, b)
        if reused:
            return dict(status='完整' if matches else '已提供', matches=matches, references=reused)
        if not matches and offset:
            # 这次调用未核对游标之前的授权原文，不能据此排除整个目标。
            unchecked = [[a, min(b, offset)] for a, b in self.spans if a < offset]
            if unchecked:
                return dict(status='后续范围无匹配', matches=[], unchecked=unchecked)
        return dict(status='完整' if matches else '范围内无匹配', matches=matches)


class Exploration:
    """按业务缺口累计空转。无指向的工具只消耗首个仍可推进的缺口。"""

    def __init__(self, basis='current', saved=None):
        self.basis = basis
        self.state = ae.Exploration()
        self.denied = set()
        self.rounds = []
        if saved:
            if saved['basis'] != basis:
                raise DirectingOutputError('查证依据已变更')
            for row in saved['rounds']:
                self.observe([tuple(key) for key in row['keys']], 'search_source', row['result'],
                             alternative=row['alternative'], within_limits=row['within_limits'])

    def snapshot(self):
        """写入候选时仅留轮次所需的位置和事实，不留工具引用及正文。"""
        return dict(basis=self.basis, rounds=list(self.rounds))

    def _problem(self, key):
        return ae.Problem('章节分析', json.dumps(key[2:]), str(key[:2]), '原文查证', self.basis)

    def observe(self, problems, tool, result, *, reread=False, alternative=True, within_limits=True, terminal=False):
        """工具返回的 gains 已经由 Evidence 按授权原文核对，引用编号不参与事实去重。"""
        scopes = {key: self._problem(key) for key in problems}
        if terminal:
            return '已终结'
        if not reread:
            gains = [{k: v for k, v in gain.items() if k in ('problem', 'reason', 'range', 'checked')}
                     for gain in result.get('gains', [])]
            self.rounds.append(dict(keys=problems, result=dict(status=result.get('status'), gains=gains),
                                    alternative=alternative, within_limits=within_limits))
        queries = []
        for gain in result.get('gains', []):
            problem = scopes.get(tuple(gain['problem']))
            if problem is None:
                continue
            kind = {'反证': 'counterevidence', '人工依据': 'effective_decision',
                    '补足出处': 'obtained', '新增事实': 'obtained', '排除候选': 'exclusion'}.get(gain['reason'])
            if kind:
                meaning = json.dumps(gain.get('range') or gain.get('checked') or gain['problem'])
                queries.append(ae.Query(problem, (ae.Finding(problem, kind, meaning),)))
        focus = next((p for p in scopes.values() if p not in self.state.stopped and p not in self.denied), None)
        if focus and not queries and not (tool == 'search_source' and reread):
            status = result.get('status')
            if status == '无权访问':
                self.denied.add(focus)
            elif status not in ('引用无效', '查询无效', '查询失败', '无权访问或参数无效'):
                queries.append(ae.Query(focus))
        if queries:
            self.state = self.state.observe('章节查证', tuple(queries))
            for query in queries:
                for finding in query.findings:
                    if finding.problem in self.state.stopped:
                        self.state = self.state.reassess(
                            finding, authorized=finding.problem not in self.denied,
                            within_limits=within_limits, terminal=terminal)
            if not alternative:
                stopped = {q.problem: 'no_progress' for q in queries if self.state.stop_reason(q.problem)}
                self.state = replace(self.state, stopped=stopped | self.state.stopped)
        if scopes and all(p in self.denied or p in self.state.stopped for p in scopes.values()):
            return '无权访问' if next(iter(scopes.values())) in self.denied else '无进展'
        return None
