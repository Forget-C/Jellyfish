"""章节智能任务的额度由 Worker 分配，模型仅能读取剩余量。"""

import asyncio
import json
from contextlib import asynccontextmanager, contextmanager, nullcontext
from contextvars import ContextVar
from copy import deepcopy
from hashlib import sha256
from threading import RLock
from time import monotonic

from httpx import HTTPStatusError, TransportError
from langchain.agents.middleware import ModelResponse, wrap_model_call
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.utils.function_calling import convert_to_openai_tool

from app.agent_execution.budget import effective_capacity
from app.core.contracts.model_provider import ProviderStreamStatusError
from app.services.chat.execution_budget import ExecutionBudget
from app.services.execution_limits import OPERATION_LIMITS
from app.services.directing.errors import DirectingOutputError


# Worker 的终态、暂停和中断均在同一异步上下文提交。
active_budget = ContextVar('chapter_budget', default=None)


FACT_REQUEST_LIMIT = 8
TOOL_LIMIT = 16
CORRECTION_LIMIT = 2
INPUT_LIMIT = 1_048_576
OUTPUT_LIMIT = 65_536

# 同一场次的所有内部批次共用该任务的请求数和执行秒数。
LIMITS = {
    'shooting_direction': (2, 120),
    'chapter_analysis': (3, 180),
    'local_repair': (8, 180),
    'directing_storyboard': (30, 600),
    'directing_object_organize': (12, 300),
    'directing_divide': (6, 180),
    'directing_chapter_clues': (6, 180),
    'directing_note_extract': (5, 120),
    'directing_shooting_check': (6, 180),
    'directing_object_extract': (5, 120),
}


# 已存分镜独立检查及复查继承拍摄检查的单任务上限。
LIMITS['directing_storyboard_check'] = LIMITS['directing_shooting_check']


def direction_request_limit(inputs):
    """受理时按专业协作或分镜授权固定单任务请求上限，接管时不再叠加。"""
    requests = LIMITS['shooting_direction'][0]
    storyboard = inputs.get('storyboard') or {}
    if storyboard.get('arrange'):
        return LIMITS['directing_storyboard'][0]
    if storyboard.get('review'):
        # 独立复查一次，明确的单镜补漏重试另含查阅、补漏和复查。
        retry = (storyboard.get('inspection') or {}).get('retry')
        return requests + 1 + (3 if retry else 0)
    return requests * len(inputs['parts']) if inputs.get('split') else requests


def _unique_limits(pairs):
    # 默认 JSON 后值覆盖前值，可能丢失更严的层级或资源。
    entries = dict(pairs)
    if len(entries) != len(pairs):
        raise ValueError('额度声明重复')
    return entries


def source_limits(raw='{}', *, facts_only=False):
    """只受理能收紧现行硬上限的服务端约束，固定在任务快照中。"""
    requests = FACT_REQUEST_LIMIT if facts_only else LIMITS['chapter_analysis'][0]
    defaults = dict(requests=requests, seconds=LIMITS['chapter_analysis'][1],
                    tools=TOOL_LIMIT, corrections=CORRECTION_LIMIT, input=INPUT_LIMIT, output=OUTPUT_LIMIT)
    result = {'task': defaults, 'operation': OPERATION_LIMITS.copy()}
    settings = json.loads(raw, object_pairs_hook=_unique_limits)
    if not isinstance(settings, dict):
        raise ValueError('额度声明须为对象')
    for scope, entries in settings.items():
        if scope not in result or not isinstance(entries, dict):
            raise ValueError('额度层级或声明无效')
        for key, value in entries.items():
            if key not in result[scope]:
                raise ValueError('未知额度资源')
            if not isinstance(value, int) or isinstance(value, bool) or value < 0:
                raise ValueError('额度须为非负整数')
            result[scope][key] = min(result[scope][key], value)
    return result


def grants(decision):
    """单项旧决定仍按提问中的层级和资源生效。"""
    item = decision['item']
    return decision.get('increments') or [dict(scope=item['scope'], resource=item['resource'],
                                              amount=decision['amount'])]


def remaining_gaps(record, report):
    """一个待交付结果的所有必要条件满足前只更新余额，不发起工作。"""
    gaps = record['item'].get('increments', [])
    if not gaps:
        if record.get('increments'):
            raise ValueError('没有多项申请')
        return []
    limits = source_limits('{}')
    left = {(g['scope'], g['resource']): g['amount'] for g in gaps}
    seen = set()
    for grant in grants(record):
        scope, key, amount = grant['scope'], grant['resource'], grant['amount']
        pair = scope, key
        if pair in seen or amount > min(left.get(pair, 0), limits[scope][key]):
            raise ValueError('额度超出申请')
        seen.add(pair)
        left[pair] -= amount
        view = report[scope]
        if scope == 'operation' and view['limits'][key] + amount > OPERATION_LIMITS[key]:
            raise ValueError('超过操作硬上限')
        view['limits'][key] += amount
        view.update(effective_capacity(view['limits'], view['settled'], view['reserved'],
                                       dict.fromkeys(view['limits'], 1)))
    return [dict(scope=s, resource=k, amount=n) for (s, k), n in left.items() if n]


class SourceQuestion(Exception):
    """在模型请求结算后将必要决定交还创作者。"""


class BudgetExceeded(DirectingOutputError):
    """只有明确标注范围和种类的额度错误允许申请追加。"""

    def __init__(self, reason, scope=None, resource=None):
        super().__init__(reason)
        self.scope = scope
        self.resource = resource


def check_reservation(usage, key, shortage):
    """只有核实未决占用可能满足当前需求时，才提示先核实而不申请追加。"""
    if usage.get('pending_' + key, 0) >= shortage:
        raise BudgetExceeded('在途模型请求用量待核实，请先核对原请求')


def account_operation(root, row, budget, pending):
    """共享行锁下先占用输入估算和最大输出，已返回的请求再按回执差额结算。"""
    state = root.execution_state or {}
    track_pending = budget.tracks_pending
    if pending and state.get('batch_outage'):
        raise BudgetExceeded('批次服务异常，已停止新增请求')
    used = dict(state.get('operation_usage', {}))
    previous = (row.execution_state or {}).get('budget_usage', {})
    for key in ('requests', 'input', 'output', 'corrections', 'tools'):
        used[key] = used.get(key, 0) + budget.usage[key] - previous.get(key, 0)
    # 同一原文分析的身份回溯另有硬上限，不随追加额度、换任务或专项改变。
    if budget.usage.get('identity_rounds') and 'chapter_batch' not in row.input_snapshot:
        used['identity_rounds'] = (used.get('identity_rounds', 0)
                                   + budget.usage['identity_rounds'] - previous.get('identity_rounds', 0))
        if used['identity_rounds'] > 2:
            raise BudgetExceeded('身份阶段已达两轮修正上限', 'operation', 'corrections')
    if used['tools'] > budget.operation_limits['tools']:
        raise BudgetExceeded('操作总预算：工具次数已达上限', 'operation', 'tools')
    if pending:
        if 'plan_storyboard_limits' in row.input_snapshot:
            # 在操作根锁内替换本任务的预留。复查到达时释放本份，其他场不能借用。
            holds = dict(state.get('storyboard_holds', {}))
            holds[row.id] = budget.storyboard_followups
            if (used['requests'] + sum(holds.values()) > budget.operation_limits['requests']
                    or budget.usage['requests'] + budget.storyboard_followups > budget.requests):
                raise BudgetExceeded('分镜预算不足，须保留提交和必要复查额度', 'operation', 'requests')
            state = dict(state, storyboard_holds=holds)
        if used['requests'] > budget.operation_limits['requests']:
            raise BudgetExceeded('操作总预算：模型请求次数已达上限', 'operation', 'requests')
        if used['corrections'] > budget.operation_limits['corrections']:
            raise BudgetExceeded('操作总预算：自主修正轮次已达上限', 'operation', 'corrections')
        if used['input'] > budget.operation_limits['input']:
            check_reservation(used, 'input', used['input'] - budget.operation_limits['input'])
            raise BudgetExceeded('操作总预算：输入 Token 额度不足', 'operation', 'input')
        remaining = budget.operation_limits['output'] - used['output']
        if remaining <= 0:
            check_reservation(used, 'output', 1 - remaining)
            raise BudgetExceeded('操作总预算：输出 Token 额度已用尽', 'operation', 'output')
        budget.options[budget.output_key] = min(remaining, budget.options[budget.output_key])
        reserved = budget.options[budget.output_key]
        used['output'] += reserved
        if track_pending:
            budget.usage['pending_output'] = previous.get('pending_output', 0) + reserved
    elif pending is False:
        reserved = budget.options[budget.output_key]
        if track_pending:
            # 仅结算本次请求，先前仍未核实的预留随累计用量继续保留。
            if (row.execution_state or {}).get('request_state') != 'pending':
                raise BudgetExceeded('原请求已结算')
            if not budget.output_unreported:
                budget.usage['pending_output'] = previous['pending_output'] - reserved
        if not budget.output_unreported:
            used['output'] -= reserved
    if track_pending and (pending or pending is False and previous.get('pending_requests')):
        # requests 已含在途，单列其中未结算部分供必要计划试算。
        change = 1 if pending else -1
        budget.usage['pending_requests'] = previous.get('pending_requests', 0) + change
        used['pending_requests'] = used.get('pending_requests', 0) + change
    if track_pending and pending is not None:
        # 账面 used 沿用含占用的口径。另存两层占用，重试只结算本次增量。
        for side in ('input', 'output'):
            key = 'pending_' + side
            if side == 'input':
                budget.usage[key] = previous.get(key, 0) + (budget.estimate if pending else -budget.estimate)
            used[key] = used.get(key, previous.get(key, 0)) + budget.usage[key] - previous.get(key, 0)
            if not pending and not (side == 'output' and budget.output_unreported):
                release = 'released_' + side
                hold = budget.estimate if side == 'input' else reserved
                consumed = budget.usage[side] - previous[side] + (budget.estimate if side == 'input' else 0)
                unused = max(0, hold - consumed)
                budget.usage[release] = previous.get(release, 0) + unused
                used[release] = used.get(release, 0) + unused
    budget.operation_used.update(used)
    root.execution_state = {**state, 'operation_usage': used}


def workbench_chapter_text(task):
    """工作台划分、整章检查、场次提取和非交互分镜使用提交的快照，无需章节补查工具。"""
    from app.services.chapters.source_execution import workbench_extraction
    if task.kind in ('directing_storyboard', 'directing_storyboard_check') and task.target_type == 'directing_sequence':
        snapshot = task.input_snapshot
        return bool(snapshot.get('storyboard_limits') and not snapshot['storyboard_request'].get('interactive'))
    if workbench_extraction(task):
        return True
    return task.kind in ('directing_divide', 'directing_shooting_check') and task.target_type == 'directing_chapter'


class ChapterBudget(ExecutionBudget):
    """一次任务独占一个计数器，跨同步模型步骤复用。"""

    @staticmethod
    def applies(task):
        if workbench_chapter_text(task) or (task.kind == 'directing_storyboard' and task.input_snapshot.get('storyboard_limits')):
            return True
        return task.kind in ('chapter_analysis', 'shooting_direction') or (
            task.kind in LIMITS and (task.target_type or '').startswith('storyboard_'))

    @classmethod
    def for_task(cls, task, worker_seconds):
        """整场重做仍按完整生成计量，带已有候选的定向修改按局部修复计量。"""
        if not cls.applies(task):
            return None
        kind = 'local_repair' if task.input_snapshot.get('chapter_candidate') else task.kind
        budget = cls(kind, worker_seconds, task.execution_state or {})
        budget.task_id = task.id
        if kind == "directing_divide" and task.target_type == "storyboard_division":
            budget.division_input = task.input_snapshot.get("agent_input")
        budget.project_id = task.project_id
        snapshot = task.input_snapshot
        if limits := (snapshot.get('note_limits') or snapshot.get('division_limits') or
                      snapshot.get('organization_limits') or snapshot.get('clue_limits') or
                      snapshot.get('extraction_limits') or snapshot.get('storyboard_limits')):
            budget.requests = min(budget.requests, limits['requests'])
            budget.limit_seconds = min(budget.limit_seconds, limits['seconds'])
        if kind == 'shooting_direction':
            # 拆分授权只在受理时按缺项分配。同一任务重新领取不再乘以份数。
            limits = snapshot.get('direction_limits')
            if not limits or not snapshot.get('operation_root') or not (task.execution_progress or {}).get('direction_basis'):
                raise DirectingOutputError('专业任务执行依据不完整，请重新核对')
            budget.requests = limits['requests']
            budget.limit_seconds = min(budget.limit_seconds, limits['seconds'])
        budget.shooting_limits = bool(snapshot.get('storyboard_limits') or snapshot.get('division_limits')
                                      or snapshot.get('direction_limits') or snapshot.get('note_limits'))
        budget.source_basis = (task.execution_progress or {}).get('source_basis')
        budget.objects_basis = (task.execution_progress or {}).get("objects_basis")
        # 草稿首次分析可带入同文上游，需要按短编号核对已有提及与反证。
        budget.first_reading = bool(
            (snapshot.get('first_basis_version') and len(snapshot['agent_input']['identities']) < 2)
            or (budget.source_basis and task.target_type == 'chapter_draft_analysis'
                and snapshot.get('agent_request', {}).get('scope', 'first') == 'first')
        )
        if budget.source_basis:
            budget.interactive = (task.target_type == 'chapter_analysis'
                                  and snapshot.get('agent_request', {}).get('interactive', False))
            budget.decisions = [*snapshot.get('prior_decisions', []),
                                *(task.execution_state or {}).get('source_decisions', [])]
            # 公开受理依据只列安全参数，不披露实际路由、请求头或原文。
            basis = snapshot['model_execution_basis']
            inputs = snapshot['agent_input']
            params = basis.get('model_params', {})
            budget.accepted = dict(
                project_id=task.project_id, target_type=task.target_type, target_id=task.target_id,
                ranges=inputs.get('authorized') or [[0, len(inputs['raw_text'])]],
                interactive=budget.interactive, limits=snapshot['source_limits'],
                model_name=basis['model_name'], model_id=basis['model_id'], provider_id=basis['provider_id'],
                parameters={key: params[key] for key in ('temperature', 'top_p', 'seed') if key in params})
            if snapshot.get('source_plan'):
                budget.accepted['source_plan'] = snapshot['source_plan']
            policy = deepcopy(snapshot['source_limits'])
            for decision in budget.decisions:
                if decision['action'] == 'extend':
                    for grant in grants(decision):
                        policy[grant['scope']][grant['resource']] += grant['amount']
                    budget.base_stage = 'additional'
            budget.task_limits = policy['task'].copy()
            budget.requests = budget.task_limits['requests']
            budget.limit_seconds = min(worker_seconds, budget.task_limits['seconds'])
            budget.operation_limits = policy['operation'].copy()
        budget.operation_root = snapshot.get('operation_root')
        if 'plan_storyboard_limits' in snapshot:
            budget.operation_limits = snapshot['plan_storyboard_limits'].copy()
        budget.is_chapter_batch = 'chapter_batch' in snapshot
        budget.plan_id = (snapshot.get('task_public_metadata') or {}).get('draft_id') or task.target_id
        # 同稿可独立重提。对象回执按原操作归并，不能将历史线索和新提取再次加总。
        if snapshot.get("storyboard_limits") or (
                task.target_type != 'directing_sequence' and (task.execution_progress or {}).get('objects_basis')):
            budget.plan_id = budget.operation_root
        budget.is_draft = bool((snapshot.get('task_public_metadata') or {}).get('draft_id'))
        if task.retry_of_task_id or snapshot.get('review_retry_from') or (snapshot.get('chapter_request') or {}).get('retry_task_id'):
            budget.base_stage = 'retry'
        elif snapshot.get('chapter_revision_from') or (task.execution_state or {}).get('resume'):
            budget.base_stage = 'additional'
        return budget

    def __init__(self, kind, worker_seconds, state):
        self.requests, seconds = LIMITS[kind]
        super().__init__(min(worker_seconds, seconds), used_seconds=state.get('used_seconds', 0))
        self.kind = kind
        self.by_issue = kind == 'directing_storyboard'
        self.worker_id = None
        self.task_id = self.provider = self.model = ''
        self.division_input = None
        self.previous_task_seconds = state.get('previous_task_seconds', 0)
        self.project_id = None
        self.verified_events = []
        self.source_delivery = None
        self.questions = []
        self.decisions = []
        self.interactive = self.is_draft = False
        self.accepted = None
        self.source_spans = ()
        self.verified_batch = None
        self.task_limits = dict(tools=TOOL_LIMIT, corrections=CORRECTION_LIMIT, input=INPUT_LIMIT, output=OUTPUT_LIMIT)
        self.operation_used = {}
        self.context_window = None
        self.operation_root = None
        self.storyboard_followups = 0
        self.is_chapter_batch = False
        self.provider_unavailable = False
        self.operation_limits = OPERATION_LIMITS.copy()
        self.time_error = '任务执行时间已达上限'
        self.plan_id = None
        self.base_stage = 'initial'
        self.correction = None
        self.verify = None
        self.persist = None
        self.stage = {}
        self.local = None
        self.progress = ''
        self.event_progress = state.get('event_progress')
        self.analysis = deepcopy(state.get('analysis'))
        self.usage = {'tools': 0, 'scopes': [], 'corrections': 0, 'requests': 0, 'input': 0, 'output': 0, **(state.get('budget_usage') or {})}
        self.tool_value = None
        self.source_basis = None
        self.objects_basis = None
        self.shooting_limits = False
        self.first_reading = False
        self.source_ref = None
        self.source_call = None
        self.source_usage = {}
        self.output_unreported = False
        self.estimate = 0
        self.options = {}
        self.output_key = 'max_tokens'
        self.review_message = None
        self.output_cap = OUTPUT_LIMIT
        self.input_cap = INPUT_LIMIT
        # 只保留当前未校验阶段的回包。恢复时逐个核对冻结输入，不向提供方重放。
        self.request_key = None
        self.fact_plan = None
        self.current_response = None
        self.responses = list(state.get('unvalidated_responses', []))
        self.recovering = self.responses.copy()
        self.replay_searches = []
        self.pending_searches = []

    @property
    def supports_late_usage(self) -> bool:
        """这些入口同时保留逐次调用和两层预占，可在原领取失效后核对迟报。"""
        return bool(self.source_basis or self.division_input or self.objects_basis
                    or (self.kind == "directing_storyboard" and self.shooting_limits and self.source_call))

    @property
    def tracks_pending(self) -> bool:
        """任务和操作共用预占。是否可在接管后补记迟报另按原入口判断。"""
        return self.supports_late_usage or self.shooting_limits

    def begin_script_batches(self, remaining, verified):
        """原任务接管直接复用回包。关联重试仅沿用同一冻结输入下的检查点，不复制旧阶段计量。"""
        if not self.responses and (saved := (self.analysis or {}).get('script_receipts')):
            self.responses = [dict(receipt, stage=None) for receipt in saved]
            self.recovering = self.responses.copy()
        self.analysis = dict(unprocessed=remaining, verified=dict(script_batches=verified),
                             script_receipts=self.responses)

    def recover(self, messages):
        """按顺序消费同一阶段的回包，输入变化时停止，避免误用或再次付费。"""
        if self.event_progress:
            # 最近一次已处理提交之前的对话不再参与恢复，只核对原输入、当前回执和后续查证。
            for index in range(len(messages) - 1, 1, -1):
                row = messages[index]
                if isinstance(row, ToolMessage) and row.tool_call_id == self.event_progress['call']['id']:
                    messages = [*messages[:2], *messages[index:]]
                    break
        self.request_key = sha256(repr([message.content for message in messages]).encode()).hexdigest()
        saved = self.recovering.pop(0) if self.recovering else None
        if not saved:
            return None
        if saved['key'] != self.request_key:
            raise BudgetExceeded('待校验结果的输入已变化，请核对后再继续')
        if stage := saved.get('stage'):
            self.stage = self.usage['stages'][stage]
        self.current_response = saved
        self.replay_searches = list(saved.get('searches', ()))
        pending = [item for item in self.replay_searches if 'origin' in item and 'result' not in item]
        if any(not item.get('call_id') for item in pending):
            raise BudgetExceeded(f"原文查证回执待核实，范围 {self.accepted['ranges']}")
        self.pending_searches = [item['call_id'] for item in pending]
        return AIMessage.model_validate(saved['response'])

    def remember(self, response):
        """仅保存校验需要的内容，排除提供方头信息等传输元数据。"""
        stage = next((key for key, value in self.usage['stages'].items() if value is self.stage), None)
        self.responses.append(dict(key=self.request_key, stage=stage, response={
            'content': response.content, 'tool_calls': getattr(response, 'tool_calls', []),
            'response_metadata': {'finish_reason': getattr(response, 'response_metadata', {}).get('finish_reason')},
            'invalid_tool_calls': getattr(response, 'invalid_tool_calls', [])}))
        self.current_response = self.responses[-1]
        if self.source_basis and getattr(response, 'tool_calls', None):
            # 回放不保留提供方元数据，但下一轮判断是否压缩查证上下文仍需原消息大小。
            self.current_response['response']['response_metadata']['original_message_size'] = len(str(response).encode())
        self.replay_searches = []

    def configure_output(self, params, capability):
        """保留提供方和模型的更小输出限制，不同时发送多个同义参数。"""
        for key in ('max_completion_tokens', 'max_output_tokens', 'max_tokens'):
            if params.get(key):
                self.output_key = key
                break
        self.context_window = getattr(capability, 'context_window', None)
        self.input_cap = capability.max_input_tokens or INPUT_LIMIT
        self.output_cap = min(capability.max_output_tokens or OUTPUT_LIMIT, params.get(self.output_key) or OUTPUT_LIMIT)

    def report(self, reason=None):
        """给决策和终态回执提供同一份预算视图。无实报的阶段只展示估算。"""
        def view(limits, usage, seconds):
            used = {key: usage.get(key, 0) for key in limits}
            used['seconds'] = round(seconds, 3)
            if self.source_basis:
                reserved = {key: usage.get('pending_' + key, 0) for key in ('input', 'output')}
                released = {key: usage.get('released_' + key, 0) for key in reserved}
                settled = {key: amount - reserved.get(key, 0) for key, amount in used.items()}
                capacity = effective_capacity(limits, settled, reserved, dict.fromkeys(limits, 1))
                return dict(limits=limits, used=used, settled=settled, reserved=reserved,
                            released=released, unknown=reserved.copy(), **capacity)
            return dict(limits=limits, used=used,
                        remaining={key: max(0, value - used[key]) for key, value in limits.items()})

        limits = dict(self.task_limits, requests=self.requests, seconds=self.limit_seconds)
        stages = deepcopy(self.usage.get('stages', {}))
        for stage in stages.values():
            for side in ('input', 'output'):
                if not stage.get(side + '_reported'):
                    stage[side + '_tokens'] = None
        elapsed = self.used_seconds
        total = self.operation_used.get('seconds', 0) + elapsed - self.previous_task_seconds
        pending = self.usage.get('pending_output', 0)
        task_usage = dict(self.usage, output=self.usage['output'] + pending)
        progress = {}
        if self.source_basis:
            progress['accepted'] = self.accepted
            if self.pending_searches:
                progress['pending_searches'] = list(self.pending_searches)
            progress['search_results'] = list(self.usage.get('search_results', ()))
            if self.usage.get('delivery'):
                progress['delivery'] = deepcopy(self.usage['delivery'])
            if self.usage.get('reading'):
                progress['reading'] = deepcopy(self.usage['reading'])
            if reason and self.usage.get('search_ranges'):
                progress['search_ranges'] = deepcopy(self.usage['search_ranges'])
        # 外发在途时接管者只能读取发送事务中的回执，须保留已核验分段或修正前初判。
        identity_progress = self.usage.get('identity_rounds') or (self.analysis or {}).get('identity_batch')
        if (reason or pending) and 'script_batches' in (self.analysis or {}).get('verified', {}):
            progress.update(unprocessed=self.analysis['unprocessed'], verified=self.analysis['verified'])
            if correction := self.analysis.get('script_correction'):
                progress['script_correction'] = correction
        if self.source_spans and (reason or (pending and identity_progress)):
            progress['unprocessed'] = self.source_spans
            if self.analysis and 'unprocessed' in self.analysis:
                progress['unprocessed'] = self.analysis['unprocessed']
                progress['verified'] = self.analysis['verified']
            if self.verified_batch is not None:
                cut, verified = self.verified_batch
                progress["verified"] = verified.model_dump(mode="json")
                progress['verified_ranges'] = [[a, min(b, cut)] for a, b in self.source_spans if a < cut]
                progress['unprocessed'] = [[max(a, cut), b] for a, b in self.source_spans if b > cut]
        return dict(task=view(limits, task_usage, elapsed), pending_output=pending,
                    operation=view(self.operation_limits, self.operation_used, total),
                    context_window=self.context_window, max_input=self.input_cap, max_output=self.output_cap,
                    stages=stages, stop_reason=reason, **progress)

    def model_middleware(self):
        @wrap_model_call
        async def account(request, handler):
            if saved := self.recover(request.messages):
                return ModelResponse(result=[saved])
            system = self.model_system_message(request.system_message)
            tools = [convert_to_openai_tool(tool) for tool in request.tools]
            if self.verify:
                await self.verify()
            previous = deepcopy(self.usage) if self.operation_root else None
            with self.request([system, *request.messages], tools, previous=previous) as (_, options):
                if self.persist:
                    try:
                        await self.persist(True)
                    except BudgetExceeded:
                        if previous:
                            self.usage = previous
                        raise
                response = await handler(request.override(system_message=system, model_settings={**request.model_settings, **options}))
            message = next(item for item in response.result if isinstance(item, AIMessage))
            # 发送前按最终报文重算了输入占用，结算时只能扣回这笔实际占用。
            self.finish_request(message, self.estimate)
            self.remember(message)
            if self.persist:
                await self.persist(False)
            return response
        return account

    def model_system_message(self, original):
        message = super().model_system_message(original)
        used = self.usage['requests']
        limit = '按问题分别限制' if self.by_issue else str(self.task_limits['corrections'])
        text = (f'任务预算：模型请求 {used}/{self.requests}，剩余 {self.requests - used} 次，'
                f'执行时间 {int(self.used_seconds)}/{self.limit_seconds} 秒。'
                f"工具 {self.usage['tools']}/{self.task_limits['tools']}。"
                f"自主修正 {self.usage['corrections']}/{limit}。"
                f"输入 Token {self.usage['input']}/{self.task_limits['input']}，输出 Token {self.usage['output']}/{self.task_limits['output']}。")
        if self.source_basis:
            view = self.report()
            view.pop('stages')
            view.pop('accepted')
            view.pop('delivery', None)
            view.pop('reading', None)  # 实收回执仅供核验，不重复外发或挤占后续判断额度。
            text += '按待核实工作量为复核和必要修正留出额度。' + json.dumps(view, ensure_ascii=False)
        text += self.progress
        if self.local:
            text += f'局部修复还可请求 {self.local.requests - self.local.usage["requests"]} 次、执行 {int(self.local.remaining_seconds)} 秒，受任务总剩余额度约束。'
        return message.model_copy(update={'content': f'{message.content}\n{text}'})

    def _check_supplement_request(self):
        """末次响应可独立保存分类，原文查询则至少需要一次后续推理。"""
        if self.division_input and self.source_spans:
            for scope, limit, used in (('task', self.requests, self.usage),
                                       ('operation', self.operation_limits['requests'], self.operation_used)):
                if used.get('requests', 0) >= limit:
                    raise BudgetExceeded(f'补分析范围 {self.source_spans} 请求次数已达上限',
                                         scope, 'requests')

    def tool(self):
        """工具调用与触发它的模型请求独立计数。"""
        self.check()
        self._check_supplement_request()
        if self.usage['tools'] >= self.task_limits['tools']:
            raise BudgetExceeded('任务工具次数已达上限', 'task', 'tools')
        self.usage['tools'] += 1
        self.stage['tools'] = self.stage.get('tools', 0) + 1

    @asynccontextmanager
    async def repair(self, scope):
        """同一问题只尝试一次，修复和复查不得超出两层预算。"""
        # 修正占用随首笔实际模型申请入账，避免修正前检查点提前写入用量。
        self.usage['scopes'].append(scope)
        self.local = ChapterBudget('local_repair', self.remaining_seconds, {})
        try:
            async with self.local.timeout():
                yield
        finally:
            self.local = None

    def correct(self, stage='structure'):
        """分镜由问题范围控制，其他任务所有批次共用修正轮次。"""
        if not self.by_issue and self.usage['corrections'] >= self.task_limits['corrections']:
            raise BudgetExceeded('任务自主修正轮次已达上限', 'task', 'corrections')
        self.usage['corrections'] += 1
        self.correction = stage

    def remaining_input(self, messages, tools):
        """按下一轮完整消息预留容量，避免查证结果挤掉已有上下文。"""
        request = [self.model_system_message(messages[0]), *messages[1:]]
        size = sum(len(str(message).encode()) for message in request) + len(str(tools).encode())
        return min(self.input_cap, INPUT_LIMIT - self.usage['input']) - size

    def start_request(self, messages, tools=()):
        """每次调用前扣减，包括格式纠错。"""
        self.check()
        self.output_unreported = False
        self.review_message = None
        if self.fact_plan:
            self.review_message = (getattr(messages[-1], 'tool_call_id', None), messages[-1].content)
        elif self.source_basis and isinstance(messages[-1], ToolMessage):
            self.review_message = (messages[-1].tool_call_id, messages[-1].content)
        if self.usage['requests'] >= self.requests:
            raise BudgetExceeded('任务模型请求次数已达上限', 'task', 'requests')
        self._check_supplement_request()
        # 不依赖特定模型的分词器。先按 UTF-8 字节预留，收到提供方用量后再结算。
        estimate = sum(len(str(message).encode()) for message in messages) + len(str(tools).encode())
        if self.usage['input'] + estimate > self.task_limits['input']:
            check_reservation(self.usage, 'input', self.usage['input'] + estimate - self.task_limits['input'])
            raise BudgetExceeded('任务输入 Token 额度不足', 'task', 'input')
        remaining = self.task_limits['output'] - self.usage['output'] - self.usage.get('pending_output', 0)
        if self.source_basis or self.kind == 'shooting_direction':
            if estimate > self.input_cap or self.context_window and estimate >= self.context_window:
                raise BudgetExceeded('模型上下文容量不足')
            if self.context_window:
                remaining = min(remaining, self.context_window - estimate)
        if remaining <= 0:
            check_reservation(self.usage, 'output', 1 - remaining)
            raise BudgetExceeded('任务输出 Token 额度已用尽', 'task', 'output')
        if self.local:
            if not self.local.usage['requests']:
                self.correct('semantic')
            self.local.start_request(messages, tools)
        stage = self.base_stage
        if self.local:
            stage = 'semantic'
        elif isinstance(messages[-1], ToolMessage) and not (self.source_basis and stage == 'additional'):
            stage = 'tool'
        self.stage = self.usage.setdefault('stages', {}).setdefault(self.correction or stage, {
            'requests': 0, 'estimated_input': 0, 'estimated_output': 0, 'input_tokens': 0,
            'output_tokens': 0, 'elapsed_ms': 0, 'unavailable': 0})
        if self.correction:
            self.stage['corrections'] = self.stage.get('corrections', 0) + 1
            self.correction = None
        self.stage['requests'] += 1
        self.stage['unavailable'] += 1
        self.usage['requests'] += 1
        self.estimate = estimate
        self.usage['input'] += estimate
        self.options = {self.output_key: min(remaining, self.output_cap)}
        return estimate, self.options

    @contextmanager
    def request(self, messages, tools=(), *, previous=None):
        """即使供应商中断或未返回消息，也保留本次请求的耗时。"""
        try:
            request = self.start_request(messages, tools)
        except BudgetExceeded:
            # 修正标记在组装提示前设置，准入失败时本轮尚未外发。
            if previous is not None:
                self.usage = previous
                self.correction = None
            raise
        started = monotonic()
        try:
            yield request
        finally:
            self.stage['elapsed_ms'] += round((monotonic() - started) * 1000)

    async def unsent(self):
        """发送前确认拦截，只释放这一笔预留，不冲销早先实收和未知请求。"""
        self.usage['input'] -= self.estimate
        self.usage['requests'] -= 1
        self.stage['requests'] -= 1
        self.stage['unavailable'] -= 1
        if self.persist:
            await self.persist(False)

    def finish_request(self, response, estimate):
        """流式接口未返回用量时沿用预留和输出估算。"""
        usage = getattr(response, 'usage_metadata', None) or {}
        # LangChain 将缺失分项填为零，结算与公开回执均优先使用原始分项。
        raw = getattr(response, 'response_metadata', {}).get('token_usage')
        output_details = None
        if isinstance(raw, dict):
            output_details = raw.get('completion_tokens_details') or raw.get('output_tokens_details')
            counts = dict(input=raw.get('prompt_tokens'), output=raw.get('completion_tokens'))
            details = raw.get('prompt_tokens_details', raw.get('input_tokens_details'))
            cached = details.get('cached_tokens') if isinstance(details, dict) else None
        else:
            counts = dict(input=usage.get('input_tokens'), output=usage.get('output_tokens'))
            cached = (usage.get('input_token_details') or {}).get('cache_read')
        if self.source_call:
            self.source_usage = counts
        self.stage['unavailable'] -= 1
        self.usage['input'] -= estimate
        for side in ('input', 'output'):
            key = side + '_tokens'
            count = counts[side]
            if not isinstance(count, int) or isinstance(count, bool) or count < 0:
                count = None
                counts[side] = None
            if count is None:
                # 已知有额外推理等输出时，可见正文无法估算总量。保留原输出预占，仍核验已收答复。
                if (side == 'output' and output_details and (self.shooting_limits or self.objects_basis)
                        and self.usage.get('pending_output')):
                    self.output_unreported = True
                    self.stage['unavailable'] += 1
                    continue
                key = 'estimated_' + side
                count = estimate if side == 'input' else len(str(response.content).encode()) + len(str(getattr(response, 'tool_calls', '')).encode())
            elif self.source_basis:
                self.stage[side + '_reported'] = self.stage.get(side + '_reported', 0) + 1
            self.stage[key] += count
            self.usage[side] += count
        if (isinstance(cached, int) and not isinstance(cached, bool)
                and counts['input'] is not None and 0 <= cached <= counts['input']):
            self.stage['cached_tokens'] = self.stage.get('cached_tokens', 0) + cached
        if self.local:
            self.local.finish_request(response, estimate)
        self.check()


class BudgetedModel:
    """同步章节任务在有界线程内调用。"""

    def __init__(self, model, budget):
        self.model = model
        self.budget = budget
        self.loop = asyncio.get_running_loop()
        self.tool_lock = RLock()

    def verify_execution(self):
        """在原 Worker 事件循环重验执行资格和实际依据，已计费的缓存命中也不能跳过。"""
        if self.budget.verify:
            asyncio.run_coroutine_threadsafe(self.budget.verify(), self.loop).result()

    def tool(self, *, event_progress=None, value="inference"):
        """同轮并行工具逐次申请额度，避免在前一次落库前改变共享计数。"""
        with self.tool_lock:
            self.verify_execution()
            self.budget.tool()
            if event_progress:
                # 工具用量与已处理提交同时落库，接管时只消费之后的新回包。
                self.budget.event_progress = event_progress
                self.budget.responses.clear()
            if self.budget.operation_root:
                self.budget.tool_value = "candidate" if event_progress else value
                try:
                    asyncio.run_coroutine_threadsafe(self.budget.persist(None), self.loop).result()
                except Exception:
                    self.budget.usage['tools'] -= 1
                    self.budget.stage['tools'] -= 1
                    raise
                finally:
                    self.budget.tool_value = None

    def read_method(self, method, read):
        """只复用同一回包已落库的方法读取。新的主动重读仍逐次扣费。"""
        with self.tool_lock:
            args = dict(method=method)
            saved = next((row for row in self.budget.replay_searches if row['args'] == args), None)
            if saved:
                self.verify_execution()
                self.budget.replay_searches.remove(saved)
                if read(method) != saved['result']:
                    raise DirectingOutputError('章节方法已变化，请重新核对')
                return saved['result']
            entry = dict(args=args, origin='agent')
            self.budget.current_response.setdefault('searches', []).append(entry)
            self.tool(value='evidence')
            entry['result'] = read(method)
            if self.budget.persist:
                asyncio.run_coroutine_threadsafe(self.budget.persist(None), self.loop).result()
            return entry['result']

    def identity_clues(self, queries, lookup):
        """接管时按当前授权重核资料，仅复用同一回包中已结算的同参查证。"""
        with self.tool_lock:
            args = dict(identity_clues=[query.model_dump() for query in queries])
            saved = next((row for row in self.budget.replay_searches if row['args'] == args), None)
            if saved:
                self.verify_execution()
            else:
                self.tool()
            result = dict(results=lookup(queries))
            digest = sha256(json.dumps(result, sort_keys=True).encode()).hexdigest()
            if saved:
                self.budget.replay_searches.remove(saved)
                if digest != saved['digest']:
                    raise DirectingOutputError('身份查证依据已变化，请核对后再继续')
            elif self.budget.persist:
                self.budget.current_response.setdefault('searches', []).append(dict(args=args, digest=digest))
                asyncio.run_coroutine_threadsafe(self.budget.persist(None), self.loop).result()
            return result

    def search(self, evidence, query, reference, offset, *, origin="agent", call_id=None, parallel=False):
        """已核对原请求输入后，每个已完成的同参查证只回放一次，重建本轮引用。"""
        with nullcontext() if parallel else self.tool_lock:
            return self._search(evidence, query, reference, offset, origin, call_id)

    def _search(self, evidence, query, reference, offset, origin, call_id):
        with self.tool_lock:
            check_delivery = self.budget.source_basis or self.budget.division_input
            if check_delivery and not evidence.permits(query, reference, offset):
                return dict(status='无权访问或参数无效')
            response = self.budget.current_response
            searches = response.setdefault('searches', [])
            args = [query, reference, offset]
            for entry in self.budget.replay_searches:
                if entry['args'] == args and entry.get('origin', 'agent') == origin:
                    if entry.get('call_id') and entry['call_id'] != call_id:
                        continue
                    self.verify_execution()
                    if 'result' not in entry:
                        return dict(status='回执待核实')
                    self.budget.replay_searches.remove(entry)
                    result = json.loads(entry['result'])
                    evidence.restore(result)
                    return result
            # 同轮另一个编号的同一查询也不能重做。不同游标可能覆盖原未决范围。
            if any('result' not in row and row.get('call_id') and row['args'][:2] == args[:2]
                   for row in self.budget.replay_searches):
                return dict(status='回执待核实')
            entry = dict(args=args, origin=origin)
            if call_id and check_delivery:
                entry['call_id'] = call_id
            searches.append(entry)
            try:
                # 占用和未决范围同事务。中断不能把已执行、未存回执的动作当成未运行。
                self.tool(value="evidence")
            except Exception:
                searches.remove(entry)
                raise
        result = evidence.query(query, reference, offset)
        with self.tool_lock:
            # MySQL JSON 会重排对象键。保存原次序，确保下一轮工具消息与已核实输入一致。
            entry['result'] = json.dumps(result, ensure_ascii=False)
            if check_delivery:
                receipt = dict(evidence.obtained(result, origin), call_id=call_id)
                self.budget.usage.setdefault('delivery', []).append(receipt)
            # 触限后无法再外发工具结果，回执只列新增和复用位置，不公开原文或执行引用。
            reused = [evidence.references[key] for key in result.get('references', [])]
            matches = result.get('matches', [])
            if reference:
                reused, matches = matches, []
            self.budget.usage.setdefault('search_ranges', []).append(dict(
                matches=[[row['start'], row['end']] for row in matches],
                reused=[[row['start'], row['end']] for row in reused]))
            self.budget.usage.setdefault('search_results', []).append(result['status'])
            asyncio.run_coroutine_threadsafe(self.budget.persist(None), self.loop).result()
            return result

    def plan_facts(self, message, kind, protect):
        """在预占前单独提交当前必要步骤，绑定本轮实际读取的材料。"""
        from app.services.chapters.source_reviews import review_key

        call_id = getattr(message, 'tool_call_id', None)
        self.budget.fact_plan = dict(key=review_key(call_id, message.content), kind=kind,
                                     role='tool' if call_id else 'user', protect_owner=protect)
        asyncio.run_coroutine_threadsafe(self.budget.persist(None), self.loop).result()

    def checkpoint_division(self, understanding):
        """先保存已核验的原文理解，再发起划分，接管时复用。"""
        self.budget.analysis = dict(completed=understanding)
        self.budget.responses.clear()
        asyncio.run_coroutine_threadsafe(self.budget.persist(None), self.loop).result()

    def checkpoint_analysis(self, result):
        """核验成功才推进范围。恢复时只重放最后一个未验证的请求。"""
        self.budget.analysis['verified'] = result.model_dump(mode='json')
        self.budget.analysis['unprocessed'].pop(0)
        self.budget.event_progress = None
        self.budget.responses.clear()
        asyncio.run_coroutine_threadsafe(self.budget.persist(None), self.loop).result()

    def invoke(self, messages, *, tools=(), semantic=False, structure=False, identity_round=False, evidence=None):
        """保留原始消息，纠错时重新报告实际余量。"""
        self.verify_execution()
        if saved := self.budget.recover(messages):
            return saved
        previous = deepcopy(self.budget.usage) if self.budget.operation_root else None
        if identity_round:
            self.budget.correct('semantic')
            self.budget.usage['identity_rounds'] = self.budget.usage.get('identity_rounds', 0) + 1
        elif semantic:
            self.budget.correct('semantic')
            if self.budget.event_progress:
                # 与请求占用一起落库，关联重试读取原诊断时仍在同一轮。
                self.budget.event_progress['correction_started'] = True
        elif structure or (not tools and any(isinstance(message, AIMessage) for message in messages)):
            self.budget.correct()
        system = self.budget.model_system_message(messages[0])
        request = [system, *messages[1:]]
        with self.budget.request(request, tools, previous=previous) as (_, options):
            if self.budget.persist:
                try:
                    asyncio.run_coroutine_threadsafe(self.budget.persist(True), self.loop).result()
                except BudgetExceeded:
                    if previous:
                        self.budget.usage = previous
                    raise
            self.budget.check()
            model = self.model.bind_tools(tools) if tools else self.model
            try:
                response = model.invoke(request, **options)
            except (ConnectionError, TransportError):
                self.budget.provider_unavailable = True
                raise
            except (HTTPStatusError, ProviderStreamStatusError) as error:
                status = error.response.status_code if isinstance(error, HTTPStatusError) else error.status_code
                self.budget.provider_unavailable = status in (401, 403, 429) or status >= 500
                # 明确拒绝未生成输出，只释放输出预留。服务端故障和超时仍按提交未知处理。
                if self.budget.persist and 400 <= status < 500 and status != 408:
                    asyncio.run_coroutine_threadsafe(self.budget.persist(False), self.loop).result()
                raise
        self.budget.finish_request(response, self.budget.estimate)
        self.budget.remember(response)
        if evidence is not None:
            evidence.received(request, self.budget.usage)
        if self.budget.persist:
            asyncio.run_coroutine_threadsafe(self.budget.persist(False), self.loop).result()
        return response
