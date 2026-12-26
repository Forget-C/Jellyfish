"""受控事件专项。仅使用原文业务能力，沿用 Worker 的同步计量模型。"""
import json
from contextvars import ContextVar
from math import ceil
from pathlib import Path

from httpx import HTTPStatusError
from langchain.agents.middleware import ModelResponse, wrap_model_call, wrap_tool_call
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import tool
from langchain_core.utils.function_calling import convert_to_openai_tool
from pydantic import BaseModel, ConfigDict, ValidationError

from app.services.chapters.event_review import EventReview
from app.services.chapters.event_tools import EventTools, diagnostic_query, enhanced_variant
from app.services.chapters.source_evidence import Evidence, Exploration, compact_search
from app.services.chapters.source_lookup import LOOKUP, SourceLookup, SourceQuery, check_segment_lookup
from app.services.chat.harness import build_chat_agent
from app.services.directing.task_budget import BudgetExceeded, SourceQuestion
from app.services.execution_limits import OPERATION_LIMITS
from app.services.directing.errors import DirectingOutputError
from app.services.product_skills import BundledSkill
from app.services.structured_script.declared import ReuseRule, TableReview, TableRule, has_repeated_table, table_feedback


class SearchArgs(BaseModel):
    """禁止通过额外定位参数切换项目或扩展范围。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    query: str = ''
    reference: str = ''
    offset: int = 0


def _replayable(variant, name):
    return name == 'submit_events' or (variant == 'C' and name == 'edit_event')


def review_plan(left, prompt, delivery, edit, correcting):
    """下一次请求可同时读取反馈和提交修改，本地复核免费。优先保全当前直接交付。"""
    followup = prompt + delivery + edit
    if not edit or left['requests'] < 2 or not left['tools']:
        return {}
    if (not (correcting or left['corrections'])
            or left['input'] < prompt + followup or left['output'] < delivery + edit):
        return {}
    return dict(requests=1, tools=1, input=followup, output=edit)


def _available(budget, system, rows, schemas, limit=None):
    """按实际工具定义、系统指令和模型窗口计算本次输入余量。"""
    request = [budget.model_system_message(system), *rows]

    def size_hint(message):
        if isinstance(message, AIMessage) and 'original_message_size' in message.response_metadata:
            return message.response_metadata['original_message_size']
        return len(str(message).encode())

    size = sum(map(size_hint, request)) + len(str(schemas).encode())
    return min(budget.input_cap if limit is None else limit, budget.input_cap,
               (budget.context_window or budget.input_cap + 1) - 1) - size


def _fit(budget, system, history, schemas):
    """原文、授权、人工决定和身份始终完整发送。仅压缩原文中能定位的副本。"""
    view = budget.report()
    limit = min(view[scope]['remaining']['input'] for scope in ('task', 'operation'))

    def fits():
        return _available(budget, system, rows, schemas, limit) >= 0

    rows = list(history)
    if not fits():
        for i, message in enumerate(rows):
            if isinstance(message, ToolMessage) and message.name == 'search_source':
                result = json.loads(message.content)
                result = compact_search(result)
                if not budget.source_basis:
                    for row in result.get('matches', []):
                        row.pop('excerpt', None)
                content = json.dumps(result, ensure_ascii=False, separators=(',', ':'))
                rows[i] = message.model_copy(update={'content': content})
    if not fits():
        # 将旧提交的冗长参数换成原始业务回执。查证保留查询与引用的对应关系。
        # 再超限交给请求准入拦截，不能丢弃诊断或反证继续判断。
        last = max((i for i, m in enumerate(rows) if getattr(m, 'tool_calls', None)), default=1)
        compact = [rows[0]]
        for message in rows[1:last]:
            previous = compact[-1]
            if (isinstance(message, ToolMessage) and message.name == 'submit_events'
                    and isinstance(previous, AIMessage) and len(previous.tool_calls) == 1
                    and previous.tool_calls[0]['id'] == message.tool_call_id):
                compact[-1] = HumanMessage(content=json.dumps(
                    {'历史提交回执（仅作资料）': json.loads(message.content)},
                    ensure_ascii=False, separators=(',', ':')))
            else:
                compact.append(message)
        rows = [*compact, *rows[last:]]
    return [system, *rows]


def _split_output(invoke, llm, system, message, inputs, left, right):
    """首次响应截断时只沿句界拆一次。两份分别核实，最终仍须通过全范围校验。"""
    view = llm.budget.report()
    text = inputs.raw_text
    cuts = [i for i in range(left + 1, right) if text[i - 1] in '。！？!?\n']
    if not cuts or any(view[k]['remaining']['requests'] + len(llm.budget.recovering) < 2 for k in ('task', 'operation')):
        raise DirectingOutputError('原文分析输出被截断，无法继续分批核对')
    middle = min(cuts, key=lambda i: abs(2 * i - left - right))
    enhanced = enhanced_variant(llm.budget.variant)
    rows = []
    for start, end in ((left, middle), (middle, right)):
        part = system.model_copy(update={'content': system.content +
            f'\n前次输出截断。本轮只提交 [{start},{end}) 的完整分类 JSON，坐标从全章起点算，其他原文只作依据。'})
        response = invoke([part, message])
        finish = response.response_metadata.get('finish_reason')
        report = EventReview.from_response(inputs, response.text, finish, window=(start, end))
        # 增强候选允许把已定位的缺端关系交由全章候选簿暂缓，仍拒绝残片和覆盖错误。
        reviewable = enhanced and report.verified is not None and not report.blocked and report.issues
        if response.tool_calls or response.invalid_tool_calls or not (report.complete or reviewable):
            reason = f'：{report.feedback()}' if enhanced and not report.complete else ''
            raise DirectingOutputError(f'分批核对未通过 [{start},{end}){reason}')
        rows.extend(json.loads(response.text)['classifications'])
        # 两份到齐后回到全范围核验，局部核验不授予采用权。
        llm.budget.verified_batch = (middle, report.verified) if end == middle and report.complete else None
    return response.model_copy(update={'content': json.dumps(dict(classifications=rows), ensure_ascii=False)})


def _read_method(method):
    try:
        skill = BundledSkill.inspect(Path(__file__).with_name('skills') / method / 'SKILL.md')
        if body := skill.instructions():
            return f'{skill.id}@{skill.version}\n{body}'
    except (OSError, ValueError) as exc:
        raise DirectingOutputError(f'章节方法 {method} 不可用') from exc
    raise DirectingOutputError(f'章节方法 {method} 为空')


def run_source_agent(llm, messages, inputs, left, right, *, measure=False):
    """共享图负责工具回合。每次发送都通过原有模型的准入、计量和恢复。"""
    method = 'content-classification' if inputs.classification_only else 'event-reading'
    instructions = _read_method(method)
    loaded = {method: instructions}
    previous = (llm.budget.event_progress or {}).get('methods', {})
    if previous:
        if previous.get(method) != instructions or previous.keys() - {method, 'counter-evidence'}:
            raise DirectingOutputError('章节方法已变化，请重新核对')
        loaded.update(previous)

    def verify_methods():
        if any(_read_method(key) != body for key, body in loaded.items()):
            raise DirectingOutputError('章节方法已变化，请重新核对')

    def invoke(*args, **kwargs):
        verify_methods()
        response = llm.invoke(*args, **kwargs)
        verify_methods()
        return response

    @tool(description='多种解读冲突时读取反证比较方法与示例。')
    def load_source_method() -> str:
        with llm.tool_lock:
            body = llm.read_method('counter-evidence', _read_method)
            if loaded.setdefault('counter-evidence', body) != body:
                raise DirectingOutputError('章节方法已变化，请重新核对')
            return body

    events = EventTools(llm, inputs, left, right)
    evidence = Evidence(inputs, questions=lambda: events.book.questions(events.owner))
    if any(not left <= a < b <= right for a, b in evidence.spans):
        raise DirectingOutputError('查证范围无效')

    parallel_search = False
    search_id = ContextVar("search_id", default=None)

    @tool(args_schema=SearchArgs, description='offset 从 next_offset 续查。按 query 在授权原文逐字查证，返回全章起止位置（右端不含）与上下文，或仅给 reference 回读本次依据。')
    def search_source(query: str = '', reference: str = '', offset: int = 0) -> dict:
        return llm.search(evidence, query, reference, offset, call_id=search_id.get(), parallel=parallel_search)

    def denied(_error):
        if not llm.budget.source_basis:
            llm.tool()
        return '{"status":"无权访问或参数无效"}'

    search_source.handle_validation_error = denied

    tools = [search_source] if inputs.classification_only else [load_source_method, search_source, *events.tools()]
    lookup = SourceLookup(inputs) if llm.budget.first_reading and inputs.identities else None
    lookup_results = {}
    if lookup:
        @tool(args_schema=SourceQuery, description='按本次身份短编号查阅称谓、指代和原文。')
        def lookup_source(**args) -> dict:
            return lookup_results[search_id.get()]

        tools = [lookup_source]
    if has_repeated_table(inputs.raw_text, evidence.spans, include_known=True):
        review = TableReview()

        @tool
        def split_script_table(rule: TableRule | ReuseRule | None = None, repair: int | None = None) -> dict:
            """只读核对表格。省略 rule 按已有列名和场头取字。陌生重复表格可声明 rule。start/end 为获准整行半开区间，title、note 为场头和附注前缀，columns 从原表头映射到字段。
            后续回合可仅用 reuse 指向已核实样本起点并指定 start/end。局部重拆传完整新规则与 repair 原批起点，只限未归属整行。"""
            llm.tool()
            return table_feedback(inputs.raw_text, rule, allowed=evidence.spans, review=review, repair=repair)

        def invalid_rule(error):
            llm.tool()
            locations = [e['loc'] for e in error.errors()]
            if any('TableRule' in loc for loc in locations):
                locations = [tuple(key for key in loc if key != 'TableRule')
                             for loc in locations if 'ReuseRule' not in loc]
            return json.dumps(dict(issue='invalid_rule', locations=locations))

        split_script_table.handle_validation_error = invalid_rule
        tools.append(split_script_table)
    if llm.budget.interactive and not inputs.classification_only:
        @tool
        def ask_creator(excerpt: str, question: str, dependency: str) -> dict:
            """仅无法确定必要参与者时单独提问，dependency 为 participant，普通疑问填 optional。"""
            item = dict(excerpt=excerpt, question=question.strip(), dependency=dependency)
            if not excerpt.strip() or not item['question'] or len(question) > 500 or not any(
                    excerpt in inputs.raw_text[a:b] for a, b in evidence.spans):
                llm.tool()
                return {'blocked': '缺少有效原文出处或问题'}
            if dependency == 'participant' and events.book.read(events.owner):
                progress = events.book.eligible(events.owner)
                item['events'] = [event['index'] for event in progress.pending_events
                                  if any(r.startswith(excerpt + '：') for r in event['reasons'])]
                if not item['events']:
                    resolved = events.book.resolved_participant(events.owner, excerpt)
                    if resolved:
                        llm.tool()
                        return resolved
            for decision in llm.budget.decisions:
                if decision['item'] == item:
                    meaning = {'answer': '明确答复', 'deny': '否定', 'unknown': '无法确认',
                               'refuse': '拒答', 'defer': '暂缓'}
                    return dict(action=decision['action'], answer=decision['answer'],
                                meaning=meaning[decision['action']], events=item['events'])
            # 没有下一轮时，工具准入会提前拒绝读取。先保留独立核验的事件。
            view = llm.budget.report()
            if item.get('events') and any(not view[layer]['remaining']['requests'] for layer in ('task', 'operation')):
                raise StopCorrection('无剩余请求读取人工答复')
            llm.tool()
            if not item.get('events'):
                if item not in llm.budget.questions:
                    llm.budget.questions.append(item)
                return {'pending': item, 'continue': True}
            view = llm.budget.report()
            if any(not view[layer]['remaining'][key] for layer in ('task', 'operation')
                   for key in ('requests', 'input', 'output', 'tools', 'seconds', 'corrections')):
                raise StopCorrection('无剩余修正机会')
            raise SourceQuestion(item)

        tools.append(ask_creator)
    schemas = [convert_to_openai_tool(t) for t in tools]
    system = SystemMessage(content=messages[0].content + '\n' + instructions)

    direct = not inputs.classification_only and llm.budget.variant in ('E', 'F')
    if direct:
        system = system.model_copy(update={"content": system.content +
            "\n事件工具也可按引用提交。此时全部参与者另填事件内唯一 ref 和 kind（如 person、object），"
            "仅有关联时 role 填仅被谈论。关系两端改用 ref，kind 用 owns（拥有者指向物）或 holds（持有者指向物）。"})
        for schema in schemas:
            function = schema['function']
            if function['name'] in ('submit_events', 'edit_event'):
                function['parameters']['properties']['final'] = {'type': 'boolean'}
        system = system.model_copy(update={'content': system.content +
            '\n提交或修改可附 final。阶段提交填 false，必要语义判断已做完填 true。省略时仅独立可证的目标可直接结束。'})

    elif llm.budget.source_basis and not inputs.classification_only:
        # 允许在最后一次请求内交付局部修正。业务仍须验证已覆盖全部事件及关系。
        for schema in schemas:
            function = schema['function']
            if function['name'] == 'edit_event':
                function['parameters']['properties']['final'] = {'type': 'boolean', 'description': '已完成判断时填 true'}

    if measure:
        return _available(llm.budget, system, messages[1:], schemas)

    enhanced = events.enhanced and not inputs.classification_only
    track_progress = (enhanced or llm.budget.source_basis) and not inputs.classification_only
    if track_progress and not hasattr(llm.budget, "exploration"):
        llm.budget.exploration = Exploration(
            llm.budget.source_basis or 'current', (llm.budget.event_progress or {}).get('exploration'))

    allowed = {t.name: set(t.args) for t in tools}

    withheld = set()
    # 仅保留提供新出处的查证请求及引用，恢复时从已存证据重建工具反馈。
    lookups = []
    partial_misses = set()
    candidate_args = {t.name: t.get_input_schema() for t in tools if t.name in ('submit_events', 'edit_event')}

    def blocked(call, extras, writing):
        name, args = call['name'], call['args']
        if lookup and (name not in allowed or name == 'lookup_source' and call['id'] not in lookup_results):
            return '{"error":"无权操作"}'
        if llm.budget.source_basis:
            if extras:
                reason = events.correction_error(call, extras) if writing and events.book.read(events.owner) else None
                return json.dumps({'stop': reason}, ensure_ascii=False) if reason else denied(None)
            if writing:
                try:
                    valid = candidate_args[name].model_validate(args, strict=True)
                except ValidationError:
                    valid = None
                if valid is None or not args['request'].strip():
                    return denied(None)
                if name == 'edit_event':
                    receipt = events.book.read(events.owner)
                    if not receipt or args['ref'] not in receipt.refs:
                        return '{"blocked":"候选引用不可用"}'
        elif name != 'search_source' and extras and not (writing and events.book.read(events.owner)):
            llm.tool()
            return '{"blocked":"候选不可用"}'
        return None

    @wrap_tool_call
    def authorize(request, handler):
        # LangChain 默认可能静默丢弃额外字段。拒绝携带任务选择等未声明参数的调用。
        original = call = request.tool_call
        if call['id'] in withheld:
            return ToolMessage(content='{"blocked":"预留必要修正额度或无后续读取机会"}',
                               name=call['name'], tool_call_id=call['id'])
        writing = call['name'] in ('submit_events', 'edit_event')
        may_finish = direct or (llm.budget.source_basis and call['name'] == 'edit_event')
        if may_finish and writing and isinstance(call['args'].get('final'), bool):
            clean = dict(call['args'])
            clean.pop('final')
            request = request.override(tool_call=dict(call, args=clean))
            call = request.tool_call
        extras = set(call['args']) - allowed.get(call['name'], set())
        if rejection := blocked(call, extras, writing):
            return ToolMessage(content=rejection, name=call['name'], tool_call_id=call['id'])
        if call['name'] in ('search_source', 'lookup_source'):
            token = search_id.set(call['id'])
            try:
                result = handler(request)
            finally:
                search_id.reset(token)
            payload = json.loads(result.content)
            if payload.get('unchecked'):
                partial_misses.add(call['args']['query'])
            if payload.get('matches') and not call['args'].get('reference'):
                refs = [row['reference'] for row in payload.pop('matches')]
                lookups.append(dict(call=call, refs=refs, summary=payload))
            return result
        if not writing:
            return handler(request)
        # 同轮重放在原提交与计量落库后才能读取回执。重放已有提交无需重新进入修正流程。
        with llm.tool_lock:
            if llm.budget.source_basis:
                llm.verify_execution()
            args = call['args']
            replay = (call['name'] == 'submit_events' and set(args) == {'request', 'body'}
                      and events.book.submitted(events.owner, **args))
            if call['name'] == 'edit_event' and not extras and (
                    llm.budget.source_basis or _replayable(llm.budget.variant, call['name'])):
                replay = {'request', 'ref'} <= args.keys() and events.book.edited(events.owner, **args)
            if replay:
                return handler(request)
            if reason := events.correction_error(call, extras):
                result = ToolMessage(content=json.dumps({'stop': reason}, ensure_ascii=False),
                                     name=call['name'], tool_call_id=call['id'])
            else:
                result = handler(request)
            if call['name'] == 'submit_events' and (llm.budget.variant == 'F' or llm.budget.source_basis):
                data = json.loads(result.content)
                query = diagnostic_query(data, inputs, evidence.spans)
                view = llm.budget.report()
                # 游标后无命中不能排除前文。仅为诊断指明的同一缺端补查，仍预留提交和修正。
                missing = query in partial_misses and not any(
                    row['excerpt'] == query for row in evidence.references.values())
                needed = query and (llm.budget.variant == 'F' or missing)
                if needed and all(view[k]['remaining']['tools'] >= 3 for k in ('task', 'operation')):
                    data['material'] = dict(scope=evidence.spans, result=llm.search(evidence, query, '', 0, origin='program'))
                    result = result.model_copy(update={'content': json.dumps(data, ensure_ascii=False)})
            progress = events.book.snapshot(events.owner)
            if track_progress:
                progress['exploration'] = llm.budget.exploration.snapshot()
            llm.tool(event_progress=dict(progress, methods=dict(loaded), call=original, feedback=result.content, lookups=list(lookups),
                                         evidence=list(evidence.references.values()),
                                         credited=sorted(evidence.credited)))
        return result

    class StopCorrection(Exception):
        """结束当前循环，交回独立可采用的范围。"""

    class GoalReached(Exception):
        """进入既有业务采用流程。"""

    # 首次处理实际诊断才占一轮。接管时同样从最近一次写入回执重建，
    # BudgetedModel 先回放已存响应，回放不会再次占额。
    diagnosis = None
    if (llm.budget.event_progress or {}).get('correction_started'):
        diagnosis = events.book.read(events.owner).report.issues

    @wrap_model_call
    def decide(request, _handler):
        nonlocal diagnosis, parallel_search
        if llm.budget.pending_searches:
            raise BudgetExceeded(f"原文查证回执待核实，范围 {evidence.spans}")
        # 不将 Deep Agents 默认文件、委派等能力或其系统说明交给原文任务。
        llm.budget.review_plan = {}
        # 以写入回执开启修正轮次，轮内查证和进度读取不重复计次。
        semantic = False
        last = request.messages[-1]
        if isinstance(last, ToolMessage) and last.name in ('submit_events', 'edit_event'):
            receipt = events.book.read(events.owner)
            if receipt and 'stage' in json.loads(last.content):
                intent = llm.budget.event_progress['call']['args'].get('final')
                if direct and receipt.can_finish(intent):
                    raise GoalReached
                if (llm.budget.source_basis and last.name == 'edit_event' and intent is True
                        and receipt.can_finish(None)):
                    raise GoalReached
                # 先核验末次交付，避免为宣布完成组装已无额度的下一轮。
                if llm.budget.source_basis and receipt.can_finish(intent):
                    view = llm.budget.report()
                    if any(not view[layer]['remaining'][key] for layer in ('task', 'operation')
                           for key in ('requests', 'input', 'output')):
                        raise GoalReached
        messages = _fit(llm.budget, system, request.messages, schemas)
        if track_progress and isinstance(last, ToolMessage):
            reason = _exploration_stop(llm.budget, request.messages, events)
            if reason:
                if not events.book.read(events.owner):
                    raise DirectingOutputError('尚未提交事件：' + reason)
                raise StopCorrection(reason)
        if isinstance(last, ToolMessage) and last.name in ('submit_events', 'edit_event'):
            receipt = events.book.read(events.owner)
            if receipt and receipt.report.issues:
                if reason := json.loads(last.content).get('stop') or events.book.repeated_problem(events.owner):
                    raise StopCorrection(reason)
                semantic = diagnosis != receipt.report.issues
                diagnosis = receipt.report.issues
                needed = ('requests', 'tools', 'corrections') if semantic else ('requests', 'tools')
                if llm.budget.source_basis:
                    needed += ('input', 'output')
                view = llm.budget.report()
                if not llm.budget.recovering and any(not view[scope]['remaining'][key] for scope in ('task', 'operation')
                       for key in needed):
                    if enhanced and llm.budget.interactive:
                        prompt = llm.budget.input_cap - _available(llm.budget, system, messages[1:], schemas)
                        links = [issue.link for issue in receipt.report.issues]
                        delivery = len(json.dumps(links, ensure_ascii=False).encode()) + 128
                        ask_extension(llm.budget, BudgetExceeded('剩余额度不足以复核'),
                                      request.messages, prompt, delivery, events, correction=True)
                    raise StopCorrection('剩余额度不足以复核')
        if llm.budget.interactive and events.book.read(events.owner):
            progress = events.book.eligible(events.owner)
            llm.budget.verified_events = [event.model_dump(mode='json') for event in progress.events]
        receipt = events.book.read(events.owner)
        view = llm.budget.report()
        left_now = {k: min(view[layer]['remaining'][k] for layer in ('task', 'operation'))
                    for k in ('tools', 'requests', 'input', 'output', 'corrections')}
        # 以一项局部关系修改的 JSON 及工具封装估算。已有候选只考虑仍缺依据的关系。
        if llm.budget.variant and not inputs.classification_only and (not receipt or receipt.report.issues):
            prompt = llm.budget.input_cap - _available(llm.budget, system, messages[1:], schemas)
            if receipt:
                links = [issue.link for issue in receipt.report.issues]
                edit = len(json.dumps(links, ensure_ascii=False).encode()) + 128
                delivery = edit
            else:
                edit = 256
                delivery = len(inputs.raw_text[left:right].encode()) + edit
            plan = review_plan(left_now, prompt, delivery, edit, bool(receipt))
            if plan and prompt + len(str(plan)) + 128 < min(llm.budget.input_cap, left_now['input']):
                llm.budget.review_plan = plan
        try:
            response = invoke(messages, tools=schemas, semantic=semantic, evidence=evidence)
        except BudgetExceeded as error:
            if enhanced and llm.budget.interactive and error.resource and (not receipt or receipt.report.issues):
                ask_extension(llm.budget, error, request.messages, prompt, delivery, events)
            raise
        finally:
            llm.budget.review_plan = {}
        finish_reason = response.response_metadata.get('finish_reason')
        missing = not response.tool_calls and not response.text.strip()
        # 已有未决提交时，空回复不能代替复核，也不能抹去独立成果。
        complete = receipt and (receipt.stage['complete'] if enhanced else receipt.report.complete)
        invalid_final = finish_reason not in ('tool_calls', 'stop') or missing
        missing_review = enhanced and not complete and finish_reason == 'stop' and missing
        if receipt and ((direct and invalid_final) or missing_review):
            raise StopCorrection('末次回复缺失或截断，尚未完成必要复核')
        if finish_reason in ('length', 'max_tokens', 'max_output_tokens'):
            if not receipt and len(request.messages) == 1:
                response = _split_output(invoke, llm, system, request.messages[0], inputs, left, right)
            elif complete:
                # 只需确认已核验的提交，丢弃截断回包并关闭所有写入能力。
                confirm = system.model_copy(update={'content': system.content +
                    '\n前次输出截断。已验证提交完整，仅确认是否结束，确认时只返回 {"done":true}。'})
                response = invoke(_fit(llm.budget, confirm, request.messages, ()))
                if response.tool_calls:
                    raise DirectingOutputError('确认阶段不可调用工具')
            if response.response_metadata.get('finish_reason') != 'stop':
                if enhanced and receipt:
                    raise StopCorrection('后续响应截断，请复核未决范围后重试')
                raise DirectingOutputError(f'原文分析输出被截断，未完成核对范围 {evidence.spans}')
        expected = 'tool_calls' if response.tool_calls else 'stop'
        if response.response_metadata.get('finish_reason') != expected:
            raise DirectingOutputError('原文分析输出完整性不明')
        parallel_write = len(response.tool_calls) > 1 and any(
            call['name'] in ('submit_events', 'edit_event', 'ask_creator') for call in response.tool_calls)
        if parallel_write:
            first = response.tool_calls[0]
            # 仅放行完全相同的提交。不同写入没有可靠的执行次序。
            replayable = _replayable(llm.budget.variant, first['name'])
            parallel_write = not replayable or any(
                call['name'] != first['name'] or json.dumps(call['args'], sort_keys=True)
                != json.dumps(first['args'], sort_keys=True) for call in response.tool_calls[1:])
        ids = [call['id'] for call in response.tool_calls]
        ambiguous = llm.budget.source_basis and (not all(ids) or len(set(ids)) != len(ids))
        if (ambiguous or parallel_write or response.invalid_tool_calls
                or (not lookup and any(call['name'] not in allowed for call in response.tool_calls))):
            raise DirectingOutputError('原文分析工具不可用')
        if (not inputs.classification_only and (llm.budget.analysis or {}).get('unprocessed')
                and any(c['name'] in ('lookup_source', 'search_source', 'load_source_method', 'event_progress')
                        for c in response.tool_calls)):
            # 未核段含当前段，当前段后的首读加一次全章复核恰好等于该数。
            check_segment_lookup(llm.budget, len(llm.budget.analysis['unprocessed']))
        if lookup:
            # 同一响应的别名与引用增量按声明顺序计算，不能由并行工具的到达次序决定。
            lookup_results.clear()
            available = llm.budget.remaining_input([*messages, response], [LOOKUP])
            for call in response.tool_calls:
                if call['name'] != 'lookup_source':
                    continue
                try:
                    SourceQuery.model_validate(call['args'])
                except ValidationError:
                    continue
                llm.tool()
                value = lookup.query(call, available)
                lookup_results[call['id']] = value
                available -= len(json.dumps(value, ensure_ascii=False).encode())
        # 引用和重复字面命中依赖此前查证，混合动作也保留原有串行锁。
        queries = [call['args'].get('query') for call in response.tool_calls
                   if call['name'] == 'search_source' and not call['args'].get('reference')]
        parallel_search = bool(llm.budget.source_basis and len(ids) > 1 and len(queries) == len(ids)
                               and all(isinstance(q, str) for q in queries) and len(set(queries)) == len(ids))
        withheld.clear()
        if llm.budget.variant and not llm.budget.replay_searches:
            view = llm.budget.report()
            remaining = [view[layer]['remaining'] for layer in ('task', 'operation')]
            can_read = all(row[k] for row in remaining for k in ('requests', 'input', 'output', 'seconds'))
            # 写操作前面已做整组一致性校验。独立读取优先保留能落库的查证。
            slots = min(row['tools'] for row in remaining) - int(bool(receipt and receipt.report.issues and can_read))
            for call in sorted(response.tool_calls, key=lambda c: c['name'] != 'search_source'):
                if call['name'] not in ('search_source', 'load_source_method', 'event_progress', 'split_script_table'):
                    continue
                if slots <= 0 or (not can_read and call['name'] != 'search_source'):
                    withheld.add(call['id'])
                else:
                    slots -= 1
        return ModelResponse(result=[response])

    agent = build_chat_agent(llm.model, tools=tools, middleware=[decide, authorize], system_prompt=system.content)
    history = messages[1:]
    if saved := llm.budget.event_progress:
        evidence.restore(dict(matches=saved['evidence'],
                              gains=[dict(problem=k) for k in saved.get('credited', [])]))
        for lookup in saved.get('lookups', []):
            call = lookup['call']
            matches = [evidence.references[key] for key in lookup['refs'] if key in evidence.references]
            if len(matches) != len(lookup['refs']):
                raise DirectingOutputError('查证引用无法还原，请重新查证')
            payload = dict(lookup['summary'], matches=matches)
            history.extend([AIMessage(content='', tool_calls=[call]),
                            ToolMessage(name='search_source', tool_call_id=call['id'],
                                        content=json.dumps(payload, ensure_ascii=False))])
            lookups.append(lookup)
        call = saved['call']
        history.extend([AIMessage(content='', tool_calls=[call]),
                        ToolMessage(name=call['name'], tool_call_id=call['id'], content=saved['feedback'])])
    try:
        try:
            final = agent.invoke({'messages': history})['messages'][-1]
        except (SourceQuestion, BudgetExceeded):
            # 只冻结通过完整窗口校验的独立成果，分段候选尚未完成跨段核对。
            if enhanced and llm.budget.interactive and not llm.budget.analysis and events.book.read(events.owner):
                eligible = events.book.eligible(events.owner)
                eligible.stages[-1]['complete'] = False
                llm.budget.source_delivery = eligible.model_dump(mode='json')
            raise
    except GoalReached:
        return events.book.eligible(events.owner)
    except (StopCorrection, BudgetExceeded, HTTPStatusError) as stop:
        if not enhanced and not isinstance(stop, StopCorrection):
            raise
        if isinstance(stop, HTTPStatusError):
            # 含末次确认在内，只处理明确拒绝。超时和服务端故障继续走提交未知保护。
            status = stop.response.status_code
            if not 400 <= status < 500 or status == 408 or not events.book.read(events.owner):
                raise
            reason = '提供方拒绝后续请求，请核对模型配置后重试'
        else:
            reason = str(stop)
        if isinstance(stop, BudgetExceeded):
            # 交互任务沿用等待路径。仅在明确触限且已有独立提交时结束后台分析。
            if (llm.budget.interactive or not stop.resource or not events.book.read(events.owner)
                    or llm.budget.usage.get('pending_output')):
                raise
        result = events.book.eligible(events.owner)
        if direct:
            result.stages[-1]['complete'] = False
        result.correction_stop = reason
        return result
    if llm.budget.first_reading and not events.book.read(events.owner):
        # 综合首读没有既定的跨身份绑定。直接交付仍按整段原文、角色和引用核验。
        # 已提交事件候选时必须沿原候选簿处理未决项，不能用最后的 JSON 覆盖。
        from app.services.chapters.analysis import validate_reading
        result = validate_reading(final, lookup or SourceLookup(inputs), inputs, left, right)
        result.stages = [dict(target=[[left, right]],
                              verified_ranges=[[row.start, row.end] for row in result.classifications],
                              verified_events=list(range(len(result.events))),
                              remaining=[[row.start, row.end] for row in result.classifications if row.question],
                              complete=not any(row.question for row in result.classifications))]
        return result
    if inputs.classification_only:
        from app.services.chapters.analysis import validate_reading
        return validate_reading(final, SourceLookup(inputs), inputs, left, right)
    return events.finish(final)


def _exploration_stop(budget, history, events):
    """同次并行查询合并核对，避免先完成的空结果遮蔽有效依据。"""
    replies = []
    for message in reversed(history):
        if not isinstance(message, ToolMessage):
            break
        replies.append(message)
    else:
        return None
    calls = getattr(message, 'tool_calls', [])
    if not calls or any(c['name'] not in ('event_progress', 'load_source_method', 'search_source')
                        for c in calls):
        return None
    keys = [key for key, _, _ in events.book.questions(events.owner)]
    if not keys:
        keys = [(*events.window, '确认' if events.book.read(events.owner) else '提交')]
    results = [json.loads(row.content) for row in replies if row.name == 'search_source']
    combined = dict(gains=[gain for result in results for gain in result.get('gains', [])])
    if results and all(row.get('status') == '无权访问' for row in results):
        combined['status'] = '无权访问'
    elif len(results) == 1:
        combined['status'] = results[0].get('status')
    receipt = events.book.read(events.owner)
    alternative = not receipt or receipt.report.complete or any(i.allowed for i in receipt.report.issues)
    view = budget.report()
    within_limits = all(view[layer]['remaining'][resource] > 0 for layer in ('task', 'operation')
                        for resource in ('requests', 'input', 'output', 'tools', 'seconds'))
    return budget.exploration.observe(
        keys, calls[0]['name'], combined, alternative=alternative, within_limits=within_limits,
        reread=all(c['args'].get('reference') for c in calls))


def extension_plan(report, need):
    """仅列出两层已结算缺口。额度无法解决模型单次容量或未知占用。"""
    if need.keys() - {'requests', 'input', 'output', 'tools', 'seconds', 'corrections'}:
        return []
    if any(need[k] > report['max_' + k] * need['requests'] for k in ('input', 'output')):
        return []
    if any(any(report[s]['reserved'].values()) for s in ('task', 'operation')):
        return []
    operation = report['operation']
    if any(operation['limits'][k] + ceil(n - operation['remaining'][k]) > OPERATION_LIMITS[k]
           for k, n in need.items() if n > operation['remaining'][k]):
        return []
    return [dict(scope=s, resource=k, amount=ceil(n - report[s]['remaining'][k]))
            for s in ('task', 'operation') for k, n in need.items()
            if n > report[s]['remaining'][k]]


def ask_extension(budget, error, history, prompt, delivery, events, *, correction=False):
    """仅为刚取得且可供下一请求使用的定位申请额度，修正轮内不重复收费。"""
    receipt = events.book.read(events.owner)
    positions = []
    for message in reversed(history):
        if not isinstance(message, ToolMessage):
            break
        if message.name == 'search_source':
            result = json.loads(message.content)
            if not receipt or result.get('gains'):
                positions.extend([row['start'], row['end']] for row in result.get('matches', []))
    if correction:
        positions = [list(issue.source) for issue in receipt.report.issues if issue.source]
    if any(d['action'] == 'extend' for d in budget.decisions):
        previous = [span for d in budget.decisions for span in d['item'].get('evidence', [])]
        if not any(span not in previous for span in positions):
            raise BudgetExceeded('追加后未取得新依据，停止重复申请') from error
    if not positions or budget.questions:
        return
    # 首次可直接交付。已提交的候选需要写入修正，旧协议另需一次结束确认。
    confirm = bool(receipt and budget.variant in ('C', 'D'))
    need = dict(requests=1 + int(confirm), input=prompt + (prompt + delivery if confirm else 0),
                output=delivery + (32 if confirm else 0), tools=int(bool(receipt)), seconds=1 + int(confirm))
    if correction:
        need['corrections'] = 1
    if budget.context_window and prompt + delivery > budget.context_window:
        return
    gaps = extension_plan(budget.report(), need)
    if not gaps or not correction and not any(g['scope'] == error.scope and g['resource'] == error.resource for g in gaps):
        return
    work = '读取补查依据、修正关系并本地复核' if receipt else '读取查证结果并直接提交事件'
    if confirm:
        work += '，再确认结束'
    unresolved = [issue.source for issue in receipt.report.issues if issue.source] if receipt else []
    first = gaps[0]
    raise SourceQuestion(dict(question=f'{error}。已取得原文定位，下一步{work}。费用未知，追加不保证完成，可拒绝。',
                              scope=first['scope'], resource=first['resource'], increments=gaps,
                              purpose=work, expected=need, cost=None, evidence=positions, unresolved=unresolved or [events.window],
                              verified_count=len(budget.verified_events))) from error
