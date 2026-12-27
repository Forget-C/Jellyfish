"""Run storyboard model decisions through the shared assistant harness."""

import asyncio
import json
import logging
from contextlib import nullcontext
from typing import Annotated
from uuid import uuid4

from langchain.agents.middleware import before_model, wrap_model_call
from langchain_core.messages import HumanMessage
from langchain_core.tools import StructuredTool, ToolException
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.errors import GraphRecursionError
from langgraph.types import interrupt
from openai import APIStatusError, APITimeoutError
from pydantic import Field, ValidationError

from app.core.contracts.directing.scene_storyboard import SceneStoryboard, StoryboardOrganization, StoryboardReviewReport
from app.core.contracts.model_provider import UnsupportedModelInput
from app.core.contracts.directing.storyboard_interaction import StoryboardQuestion
from app.services.chat.execution_budget import ExecutionBudget
from app.services.chat.harness import build_chat_agent
from app.services.directing.errors import DirectingOutputError
from app.services.directing.task_budget import BudgetExceeded, ChapterBudget
from app.services.directing.storyboard_assembly import organize_design_fields, storyboard_design_inputs, validate_storyboard
from app.services.directing.storyboard_replan import StoryboardChangeProposal, approved_draft_revision, storyboard_run_args
from app.services.directing.storyboard_review import invoke_storyboard_json
from app.services.directing.storyboard_review_basis import evidence_digest
from app.services.directing.storyboard_scope import organization_inputs, validate_organization
from app.services.directing.storyboard_structure import retain_malformed_draft, retained_structure, validate_structure_repair
from app.services.directing.storyboard_tool_results import StoryboardReadReference, present_storyboard_result, read_storyboard_fragment
from app.services.generation_canvas.assistant_skills import load_skill, skill_catalog


logger = logging.getLogger(__name__)
_STALE_READ = '分镜依据的引用不匹配当前任务、草案或问题，请重新读取当前问题'


@wrap_model_call
async def _draft_only(request, handler):
    """The storyboard scene delegates validation and writes to the Worker."""
    return await handler(request.override(tools=[]))


class StoryboardHarness:
    """Adapt the shared asynchronous loop to existing bounded storyboard steps."""

    def __init__(self, model, execution_seconds: int, *, budget=None, used_seconds=0, tools_available=False, max_input_tokens=None):
        self.model = model
        self.budget = budget or ExecutionBudget(execution_seconds, used_seconds=used_seconds)
        self.tools_available = tools_available
        self.max_input_tokens = max_input_tokens
        self.loop = asyncio.get_running_loop()
        self.skills = []
        self.design_instructions = ''
        self.video_instructions = ''

    async def load_design_guidance(self) -> None:
        """Load shared design methods and the task-specific skill with version receipts."""
        instructions = []
        for skill_id in ('script-planning', 'shot-staging', 'storyboard-creation', 'video-generation'):
            try:
                skill = skill_catalog()[skill_id]
                text = await load_skill(skill)
            except (KeyError, OSError, ValueError) as exc:
                raise DirectingOutputError(f'无法加载专业技能「{skill_id}」') from exc
            if not text:
                raise DirectingOutputError(f'无法加载专业技能「{skill.name}」')
            if skill_id == 'video-generation':
                self.video_instructions = text
            else:
                instructions.append(text)
            self.skills.append(skill.receipt().model_dump(mode='json'))
        self.design_instructions = '\n\n'.join(instructions)

    async def _invoke(self, messages):
        agent = build_chat_agent(self.model, tools=[], middleware=[_draft_only],
                                 system_prompt=messages[0].content, budget=self.budget)
        async with self.budget.timeout():
            result = await agent.ainvoke({'messages': messages[1:]})
        return result['messages'][-1]

    def invoke(self, messages):
        """Model interface used by the Worker thread's validated storyboard steps."""
        return asyncio.run_coroutine_threadsafe(self._invoke(messages), self.loop).result()


def draft_storyboard(harness: StoryboardHarness, args: dict) -> SceneStoryboard:
    """Draft against frozen evidence and verify every model-supplied reference."""
    instruction = (f'{harness.design_instructions}\n场次原文在 script_text，补漏对象放入 missed_objects。'
                   '补漏对象 name 必须逐字出现在其 excerpt 内。不同对象或形象可共用出处，已有对象优先引用其 ID。'
                   '补漏只列具有独立制作价值的对象。环境氛围和普通部件只写入描述。'
                   'importance 必须区分 required（关键动作、必要参考或身份取舍依赖）、optional（独立但可选）、detail（仅描述）。'
                   '同人不同形象分别列出，appearance 只填原文有据的稳定形象称谓。'
                   '镜头摘录须能在原文中唯一定位，重复台词请带上相邻动作，'
                   '每镜只引用本镜头范围内的摘录。保留标点。fact.text 必须是其 excerpt 的连续原文。'
                   '拍摄要求在 shooting_notes，作为镜头切点、视点和秒数的依据；创作安排在完整模式用 proposal。'
                   '镜头已能在 beat 和 visible_result 中写清的动作、拍法与声音只写一次。除非原文、创作者要求或制作依赖需要单独采用，无需单列设计。'
                   '独立设计按 supported_design_fields 选 topic 和字段。例如景别与构图属于 composition，机位与支撑属于 camera。'
                   '主体只在 subject_topics 上填写，required_subject_topics 需引用实际参与的人物或道具 ID。'
                   '未决、缺失或不适用的字段省略；显式使用 undecided、absent、not_applicable 时 text 必须为空，'
                   'absent 和 not_applicable 另填原文 excerpt 和 reason。不要展开默认值。'
                   '例：{"shots":[{"id":"s1","excerpt":"逐字原文","estimated_seconds":12,'
                   '"beat":{"state":"proposal","text":"可执行的镜内动作与节奏"}}]}。镜数、设计和时长按本场确定。'
                   '按动作、对白和所需停顿估算每镜 estimated_seconds。证据不足则保持待定。'
                   '如果原文或已确认依据无法判定角色身份、剧情含义、镜头结构或必要参考，不要当作事实落定，'
                   '保留对应的待定内容供分镜审查。'
                   '如设计明确要求首帧或首尾帧参考，填写 planned_frame_mode，保留已采用的对象参考需求。'
                   '只返回符合以下结构的 JSON 对象。')
    inputs = storyboard_design_inputs(args)
    if inputs.get('original_shots'):
        instruction += ('沿用原稿。严格按 original_shots 的数量和顺序逐条复制完整内容到 excerpt，保留镜号与切点。'
                        '保留明示动作、对白、拍法、时长和衔接。只在缺项使用 proposal 补充，不覆盖原稿。')
    if any('appearance_id' in item for item in inputs['objects']):
        instruction += ('同一 story_id 可有多个 appearance_id，appearance_name 是形象名，'
                        'appearance_description 是该形象的跨场共享外观，结合本场 description 设计。'
                        '同一镜头可同时出现多个形象，镜头及各 occurrences 分别用 object_ids 列出参与的本场 id，'
                        '不得依据同名、相同故事身份或相同摘录合并形象。')
    if inputs['objects']:
        instruction += ('objects 是可供设计选用的已采用对象，无需全部出镜。story_id 标识故事身份，镜头引用本场 id。'
                        'excerpt 是原文摘录，本场 name 可与原文不同，description 是创作者的本场要求，不得当作原文事实。'
                        '语音角色以声音参与，保留发声设备关系，不为其要求实体出镜、外观或参考图。'
                        '普通广播、提示音与环境音按声音表现，不补为人物。调试连接断开不代表停止本地运行。'
                        '局部出镜保留本场称呼与原文可见范围，身份关联不要求展示完整人物，不擅自提前揭示身份。'
                        'shooting_notes 的 implementation 是方案实现，target_member_ids 只约束对应对象及形象。场记只延续状态，不重演动作。按 shooting_notes 落实 continuity_fact 明示连续性事实，last_shot_only 只指导末镜衔接。普通拍摄参考不强制出镜。')
    if inputs.get('related_scenes') or inputs.get('chapter_clues'):
        instruction += ('按需查阅 related_scenes 前场依据和 chapter_clues 线索，延续同一物件与持续伤势，'
                        '推断不作事实，仅 script_text 可作本场出处。按本场动作、对白、切点和拍摄要求规划，不让前场对象自动出镜。')
    if inputs.get('continuity'):
        instruction += 'continuity.text 是已确认的前场状态，在本场动作和视觉设计中延续该状态，不作为本场原文引用。'
    if inputs.get('video_timing'):
        instruction += ('首轮拆镜参考 video_timing。逐镜在 object_ids 列出该镜可见或直接参与动作的已知、补漏对象，'
                        '切点前后继承持物、触碰和姿态，直到原文出现改变它的动作。局部特写中出现手或身体一部分，也列入对应人物和仍在接触的道具。'
                        '用 beat 写清接触何时保持、何时解除，不能在同一结束姿态同时要求二者；只有实际采用图片参考才受 prepared_reference_ids 限制。'
                        '该列表仅表示参考图可用于制作规划，未提供图片内容，不得推断画面或声称看过图片。'
                        '同一视点连续的动作用一个故事镜头，把整镜时长写入 estimated_seconds；明确切镜则逐镜写指定秒数。'
                        '仅当原文和拍摄要求均未指定精确时长时，才把表演估时写成 estimated_duration 的 proposal。'
                        '单次时长不足由下一阶段按模型能力拆制作片段。每镜先用 beat 写出可以直接拍摄的动作、视点、声音和衔接。'
                        '当创作者只指定节奏、切点、拍法时，在 beat 中落实即可，场次和镜头的 designs 默认留空。'
                        '只有另有独立交付要求、跨镜共用约束或后续制作确实需要时才列出对应的设计。'
                        '不要为充实设计推算焦距、机位距离或步数。普通表演节拍写入 beat，无独立制作要求时省略 occurrences。')
    if structure := args.get('structure_resume'):
        inputs['structure_resume'] = {key: value for key, value in structure.items() if key in (
            'draft', 'issues', 'selected_option', 'correction_notes', 'rejected_approaches')}
        instruction += ('仅修复保留草案中的、已经定位的关联。若证据不足或约束相互矛盾，保留原关联。'
                        '遵循 selected_option，参考 correction_notes，并排除 rejected_approaches。')
    while True:
        try:
            result, output = invoke_storyboard_json(harness, inputs, SceneStoryboard, instruction,
                                                    '分镜草案格式无效，请核对后重试', include_output=True,
                                                    response_label='分镜草案')
            break
        except DirectingOutputError as error:
            if not error.diagnostics:
                raise
            cause = error.__cause__
            if not isinstance(cause, ValidationError):
                error.storyboard_structure = retained_structure(error.diagnostics.output, error.diagnostics.issues)
                raise
            errors = ValidationError.errors(cause, include_input=False, include_context=False, include_url=False)
            error.storyboard_structure = retain_malformed_draft(error.diagnostics.output, errors)
            if structure or 'format_feedback' in inputs or error.storyboard_structure.get('draft'):
                raise
            if isinstance(harness.budget, ChapterBudget):
                harness.budget.correct()
            inputs['format_feedback'] = {'issues': errors[:8], 'response': error.diagnostics.output}
            instruction += '按 format_feedback 修复上一份响应的 JSON 结构，完整返回合法草案，保留拍摄要求和已有设计。'
    try:
        if not structure:
            organize_design_fields(result, inputs['supported_design_fields'])
        if structure:
            validate_structure_repair(structure['draft'], result.model_dump(mode='json'), structure['issues'], args['objects'])
        validate_storyboard(result, args)
    except (ValidationError, ValueError) as error:
        failure = DirectingOutputError('分镜草案未通过结构校验，请核对后重试')
        failure.storyboard_structure = retained_structure(output, [str(error)], validated_shape=result)
        raise failure from error
    if not args.get('model_aware_production') and (shots := organization_inputs(result, args)):
        organization = {'organization_inputs': shots, 'production_capability': args['production_capability']}
        organized = invoke_storyboard_json(harness, organization, StoryboardOrganization,
            '按指定视频模型能力将镜头组织成可生产的连续片段。保留镜头、出现项和动作覆盖，保持跨段前后态。只返回 JSON。',
            '生产分段格式无效，请核对后重试')
        validate_organization(organized, organization)
        result.attach_production(organized)
    return result


class StoryboardDecision:
    """Tool loop over the current draft, with Worker-owned validation and persistence."""

    def __init__(self, harness, task, checkpoint, review, repair, observe, *, models=None):
        self.harness = harness
        self.task = task
        self.checkpoint = checkpoint
        self.review = review
        self.repair = repair
        self.observe = observe
        self.models = models or {}
        self.state = task.storyboard_interaction or {}
        self.resume = self.state.get('resume')
        self.reason = '当前分镜仍有需要解决的问题，已保留草案。'
        self.attempted = set(harness.budget.usage['scopes']) if isinstance(harness.budget, ChapterBudget) else set()
        self.tool_lock = asyncio.Lock()
        self.parked = False
        self.repair_blocked = False
        self.deferred_questions = set()
        self.repeated_rejections = set()

    def _finding(self, index):
        if 0 <= index < len(self.review.issues) and self.review.issues[index].kind != 'suggestion':
            return self.review.issues[index]
        return None

    def requires_structure_decision(self):
        """A discarded or unanswered topology proposal cannot become a soft risk acceptance."""
        scopes = {_issue_scope(issue) for issue in self.review.issues if issue.kind == 'conflict'}
        return bool(scopes & self.repeated_rejections) or any(item['scope'] in scopes and (item.get('proposal') or {}).get('kind') in ('split', 'merge', 'reorder')
                   for item in self.state.get('answers', {}).values())

    def _draft_revision(self):
        return approved_draft_revision(self.checkpoint)

    async def run(self):
        """Let the shared model loop decide whether to repair, ask or retain the draft."""
        if not self.harness.tools_available:
            self.reason = '当前文本模型不支持分镜确认与修正所需的工具调用，已保留草案。'
            return None
        tools = [StructuredTool.from_function(coroutine=operation, handle_tool_error=True, handle_validation_error=True)
                 for operation in (self.read_storyboard_issue, self.repair_storyboard_issue, self.ask_storyboard_question)]
        names = {tool.name for tool in tools}

        @before_model(can_jump_to=['end'])
        def finish_review(_state, _runtime):
            # 章节草案通过即结束。工作台交互仍可补读被摘要的修正回执。
            if self.repair_blocked or (self.task.target_type == 'storyboard_draft' and self.review.state == 'passed'):
                return {'jump_to': 'end'}
            return None

        @wrap_model_call
        async def decision_tools(request, handler):
            return await handler(request.override(tools=[tool for tool in request.tools if getattr(tool, 'name', None) in names]))

        agent = build_chat_agent(self.harness.model, tools=tools,
            middleware=[finish_review, decision_tools], on_tool=self.observe, budget=self.harness.budget, checkpointer=InMemorySaver(),
            system_prompt=(
                '你负责处理当前分镜的审查问题。先利用所给的审查、原文和草案；需要定位时可查看指定问题。'
                '可以根据已有证据可靠解决的事项，直接局部修正并复查。'
                '角色身份、剧情含义、镜头结构或必要参考存在多种合理处理且影响结果时，请在选择前主动提问。'
                '仅在有依据且可以执行时提出具体建议。复查仍是同一问题时，提请用户取舍或保留问题，避免反复尝试。'
                '仅在原镜头和受影响片段内局部修正，不得篡改原文事实或已确认的设计。'
                '改变镜头结构、时长、必要参考、拍法或模型时用提问工具的 change 字段提交明确方案，未获同意不得执行。'
                '拆镜给出依序覆盖原镜头的各段 excerpts，合镜给出相邻镜头所覆盖的一个原文摘录，重排按期望顺序填写 shot_ids。'
                '换模给出 model_id，覆盖整张画布的所有镜头。只允许采用 listed_models 中的模型。'
                '当存在生产能力冲突时，先看已尝试分段与合法参数，说明需要改变表达的原因，并给出一项可经核验的 change。'
                '同意时执行所展示的建议；拒绝时该建议不可执行，只能选择有依据的替代办法；将其他意见用于判断和局部修正。'
                '如果无法安全解决就保留问题。工具将返回复查结果；由服务端报告真实执行结果。'))
        answers = self.state.get('answers', {})
        evidence = {'script_text': self.task.input_snapshot['run_args']['script_text'],
            'issues': self.review.model_dump(mode='json')['issues'],
            'production_conflicts': self.checkpoint.get('production_conflicts', []),
            'listed_models': {key: option['name'] for key, option in self.models.items()},
            'answer': {'question': self.resume['question'], **self.resume['answer']} if self.resume else None,
            'previous_answers': [{'question': item['question'], **item['answer']} for item in answers.values()]}
        try:
            async with self.harness.budget.timeout():
                state = await agent.ainvoke({'messages': [HumanMessage(content=json.dumps(evidence, ensure_ascii=False))]},
                    {'configurable': {'thread_id': self.task.id}, 'recursion_limit': 18})
        except BudgetExceeded as error:
            if self.task.target_type == 'storyboard_draft':
                raise
            self.reason = f'{error}，已保留草案与复查结果。'
            return None
        except GraphRecursionError as error:
            if self.task.target_type == 'storyboard_draft':
                raise BudgetExceeded('分镜修正达到工具调用轮次上限') from error
            self.reason = '分镜修正达到工具调用轮次上限，已保留草案与复查结果。'
            return None
        except TimeoutError as error:
            if self.task.target_type == 'storyboard_draft':
                raise BudgetExceeded('任务执行时间已达上限') from error
            self.reason = '本次分镜处理预算已用尽，已保留草案与复查结果。'
            return None
        except (DirectingOutputError, UnsupportedModelInput, APIStatusError, APITimeoutError) as error:
            logger.warning('storyboard decision failed: %s', type(error).__name__)
            self.reason = '分镜修正未能完成，已保留草案与最近一次复查结果。'
            return None
        interrupts = state.get('__interrupt__', [])
        return interrupts[0].value if interrupts else None

    async def read_storyboard_issue(self, issue: int | None = None, read_reference: StoryboardReadReference | None = None,
                                    section: str | None = None, offset: Annotated[int, Field(ge=0)] = 0) -> str:
        """查看指定审查问题、镜头、原文与生产分段。issue 是当前审查结果的零基索引。

        如结果有 read_reference，传回同一引用并选择 issue、basis、shots、production、production_conflicts
        或 listed_models。修正回执的引用支持 repair、review。按 next_offset 分段读取冻结依据。
        """
        if read_reference is None:
            if issue is None or section is not None or offset:
                raise ToolException('请选择当前问题，或提供分镜依据的引用及要读取的内容')
            payload = self._issue_result(issue)
            return present_storyboard_result(payload, lambda: self._read_reference(payload, issue),
                                             self.harness.max_input_tokens)
        if (read_reference.task_id != self.task.id or read_reference.draft_revision != self._draft_revision()
                or (issue is not None and read_reference.issue != issue)):
            raise ToolException(_STALE_READ)
        issue = read_reference.issue
        payload = self._repair_result() if issue is None else self._issue_result(issue)
        if section not in payload or read_reference.evidence_revision != evidence_digest(payload):
            raise ToolException(_STALE_READ)
        return read_storyboard_fragment(payload[section], read_reference, section, offset, self.harness.max_input_tokens)

    def _issue_result(self, issue: int) -> dict:
        finding = self._finding(issue)
        if finding is None:
            raise ToolException('所选审查问题已不存在')
        shots = set(finding.shot_ids)
        return {'issue': finding.model_dump(mode='json'), 'basis': storyboard_design_inputs(self.task.input_snapshot['run_args']),
            'shots': [shot for shot in self.checkpoint['review_draft']['shots'] if shot['id'] in shots],
            'production': [item for item in self.checkpoint.get('review_production') or [] if item['id'] in shots],
            'production_conflicts': [item for item in self.checkpoint.get('production_conflicts', []) if item['shot_id'] in shots],
            'listed_models': self.models}

    def _read_reference(self, payload: dict, issue: int | None) -> StoryboardReadReference:
        return StoryboardReadReference(task_id=self.task.id, draft_revision=self._draft_revision(),
                                       issue=issue, evidence_revision=evidence_digest(payload))

    def _repair_result(self) -> dict:
        return {'review': self.review.model_dump(mode='json'), 'repair': self.checkpoint.get('repair_details')}

    async def repair_storyboard_issue(self, issue: int, approach: str) -> str:
        """按明确方案局部修正指定问题，重新生成受影响的提示词并复查。"""
        async with self.tool_lock:
            if self.parked:
                raise ToolException('任务已暂停等待答复')
            return await self._repair_finding(issue, approach.strip())

    async def _repair_finding(self, issue, approach):
        finding = self._finding(issue)
        if finding is None or not approach or len(approach) > 1200:
            raise ToolException('请选择当前问题并提供明确的局部修正办法')
        if self.checkpoint.get('production_conflicts'):
            raise ToolException('当前生产限制需要合法制作参数，不能使用正文修正绕过')
        scope = _issue_scope(finding)
        for entry in self.state.get('answers', {}).values():
            if entry.get('proposal') or scope not in entry.get('scopes', [entry['scope']]):
                continue
            answer = entry['answer']
            suggested = entry['question']['suggestion']
            if answer['action'] == 'agree':
                approach = suggested
            if answer['action'] == 'reject' and _normalized(approach) == _normalized(suggested):
                raise ToolException('该建议已经被拒绝，请选择有依据的替代办法')
        if scope in self.attempted:
            # 章节草案重复修正已退回的问题时，仅在没有其他未决范围时结束。
            if self.task.target_type == 'storyboard_draft' and all(
                    _issue_scope(item) == scope for item in self.review.issues if item.kind != 'suggestion'):
                self.repair_blocked = True
            self.reason = '同一问题复查后仍未解决，已保留草案。'
            raise ToolException(self.reason)
        budget = self.harness.budget
        if isinstance(budget, ChapterBudget) and 'document' in self.checkpoint:
            # 正文修正和邻镜复查各至少一笔，结构决定另走原有流程。
            capacity = budget.report()
            for layer, label in (('task', '任务'), ('operation', '操作')):
                if capacity[layer]['remaining']['requests'] < 2:
                    self.reason = f'{label}请求余额不足以完成修正与复查，已保留草案。'
                    self.repair_blocked = True
                    raise ToolException(self.reason)
        self.attempted.add(scope)
        opinion = next((item['answer']['opinion'] for item in reversed(self.state.get('answers', {}).values())
                        if scope in item.get('scopes', [item['scope']]) and item['answer'].get('opinion')), None)
        rejected = [entry['question']['suggestion'] for entry in self.state.get('answers', {}).values()
                    if scope in entry.get('scopes', [entry['scope']]) and entry['answer']['action'] == 'reject']
        selected = StoryboardReviewReport(issues=[finding])
        async with budget.repair(scope) if isinstance(budget, ChapterBudget) else nullcontext():
            checkpoint, review = await self.repair(self.checkpoint, self.review, selected, approach, opinion, rejected, scope)
        if checkpoint is not None:
            self.checkpoint, self.review = checkpoint, review
        payload = self._repair_result()
        return present_storyboard_result(payload, lambda: self._read_reference(payload, None),
                                         self.harness.max_input_tokens)

    async def ask_storyboard_question(self, issue: int, question: str, suggestion: str,
                                      change: StoryboardChangeProposal | None = None,
                                      alternatives: list[StoryboardChangeProposal] | None = None, independent: list[int] | None = None) -> dict:
        """向创作者提问。拆镜、合镜或重排，换模、改时长、拍法或参考均须附具体的 change。其他同范围可执行变更放入 alternatives。仅普通取舍可在 independent 填写已核实互不依赖且直接采用审查建议的其他问题索引，依赖当前决定的问题须待答复后重核。"""
        async with self.tool_lock:
            if self.parked:
                raise ToolException('任务已暂停等待答复')
            # 答复后仍需模型处理决定。已无继续执行的额度时保留草案，不让创作者空等。
            if isinstance(self.harness.budget, ChapterBudget):
                capacity = self.harness.budget.report()
                for scope, label in (('task', '任务'), ('operation', '操作')):
                    remaining = capacity[scope]['remaining']
                    for key, resource in (('requests', '模型请求次数'), ('input', '输入额度'),
                                          ('output', '输出额度'), ('seconds', '执行时间')):
                        if not remaining[key]:
                            raise BudgetExceeded(f'{label}{resource}已达上限', scope, key)
            return self._ask_about_finding(issue, question.strip(), suggestion.strip(), change, alternatives, independent)

    def _ask_about_finding(self, issue, question, suggestion, change, alternatives=None, independent=None):
        finding = self._finding(issue)
        if finding is None or not question or not suggestion or max(len(question), len(suggestion)) > 1200:
            raise ToolException('请选择当前问题并提供完整的问题和一项建议')
        scope = _issue_scope(finding)
        # 首次提问先提示独立的定向修复。仍需创作取舍时允许再次提问，避免互相等待。
        if self.task.target_type == 'storyboard_draft' and scope not in self.deferred_questions:
            repairable = [index for index, other in enumerate(self.review.issues)
                           if other.kind == 'conflict' and (other.repair_targets or other.prompt_unit_ids)
                           and not set(other.shot_ids).intersection(finding.shot_ids)
                           and _issue_scope(other) not in self.attempted]
            if repairable:
                self.deferred_questions.add(scope)
                raise ToolException(f'请先检查独立问题 {repairable}，完成不改变明确要求的局部修复。若均需创作者取舍，再次提问。')
        revision = self._draft_revision()
        answers = self.state.get('answers', {}).values()
        proposal = None
        drafts = self.checkpoint['review_draft']['shots']
        try:
            if change:
                suggestion = self._describe_change(change, finding, drafts)
                proposal = change.effect()
            elif self.checkpoint.get('production_conflicts'):
                raise ValueError('请为当前生产冲突提供一项可核对的具体变更')
        except ValueError as error:
            raise ToolException(str(error)) from error
        if self.task.target_type == 'storyboard_draft' and any(
                scope in entry.get('scopes', [entry['scope']]) and entry['answer']['action'] == 'reject'
                and (not proposal or proposal.get('kind') == (entry.get('proposal') or {}).get('kind')) for entry in answers):
            self.repeated_rejections.add(scope)
            self.reason = '该取舍已被拒绝，未找到符合原要求的替代方案，已保留草案。'
            raise ToolException(self.reason)
        # 同一修订、同一问题仅改写自由文本无法证明有新取舍。结构化变更按可核实的效果比较。
        if any(item.get('proposal') == proposal if proposal else
               scope in item.get('scopes', [item['scope']]) and (_normalized(item['question']['suggestion']) == _normalized(suggestion)
                   or item['question']['draft_revision'] == revision) for item in answers):
            self.reason = '该问题已经收到答复，当前草案仍缺少安全的处理办法。'
            raise ToolException(self.reason)
        if len(self.state.get('answers', {})) >= 8:
            self.reason = '本次分镜问题处理次数已达上限，已保留草案。'
            raise ToolException(self.reason)
        draft_ids = [shot['id'] for shot in drafts]
        shot_ids = change.shot_ids if change else finding.shot_ids
        impacts = [f'镜头 {draft_ids.index(shot) + 1}' for shot in shot_ids if shot in draft_ids]
        if self.checkpoint.get('production_conflicts'):
            question = finding.requirements
        # 备选与推荐方案使用同一校验和影响范围。答复只提交序号，不接受客户端重写操作。
        choices = {}
        for option in alternatives or ():
            if set(option.shot_ids) != set(shot_ids):
                continue
            try:
                label = self._describe_change(option, finding, drafts)
            except ValueError:
                continue
            effect = option.effect()
            if label == suggestion or effect == proposal or any(item.get('proposal') == effect for item in answers):
                continue
            choices[label] = {'proposal': effect, 'capability': self.models[option.model_id]['capability']
                              if option.kind == 'change_model' else None}
        excerpts = [shot['excerpt'] for shot in drafts if shot['id'] in shot_ids and shot.get('excerpt')]
        card = StoryboardQuestion(id=uuid4().hex, draft_revision=revision, question=question,
            impact='、'.join(impacts) or finding.requirements, suggestion=suggestion, shot_ids=shot_ids,
            evidence=' · '.join([finding.requirements, *excerpts]), alternatives=list(choices))
        groups = {}
        if self.task.target_type == 'storyboard_draft' and not proposal and not choices:
            groups = self._collect_independent(card, finding, drafts, independent or [])
        self.parked = True
        pending = {'question': card.model_dump(mode='json'), 'scope': scope, 'proposal': proposal, 'groups': groups,
                   'alternatives': list(choices.values())}
        if change and change.kind == 'change_model':
            pending['capability'] = self.models[change.model_id]['capability']
        return interrupt(pending)

    def _collect_independent(self, card, finding, drafts, independent):
        """同一取舍合并镜头。模型确认独立后，仍排除范围重叠、已答复和待修正的问题。"""
        groups, occupied = {}, set()
        answers = self.state.get('answers', {})
        answered = {scope for item in answers.values() for scope in item.get('scopes', [item['scope']])}
        for index in [None, *independent]:
            item = finding if index is None else self._finding(index)
            if not item or len(groups) + len(answers) >= 8:
                continue
            related = [other for other in self.review.issues if other.kind == item.kind
                       and other.requirements == item.requirements and other.suggestion == item.suggestion]
            if index is None and _normalized(card.suggestion) != _normalized(item.suggestion):
                related = [item]
            scopes = [_issue_scope(other) for other in related]
            ids = {shot for other in related for shot in other.shot_ids}
            if index is not None and (occupied.intersection(ids) or answered.intersection(scopes)
                    or any(other.repair_targets or other.prompt_unit_ids for other in related)):
                continue
            target = card
            if index is not None:
                target = StoryboardQuestion(id=uuid4().hex, draft_revision=card.draft_revision, question=item.requirements,
                    impact='', suggestion=item.suggestion, shot_ids=[])
                card.independent.append(target)
            target.shot_ids = [shot['id'] for shot in drafts if shot['id'] in ids]
            target.impact = '、'.join(f'镜头 {i}' for i, shot in enumerate(drafts, 1) if shot['id'] in ids)
            target.evidence = ' · '.join([item.requirements, *(shot['excerpt'] for shot in drafts
                                                          if shot['id'] in ids and shot.get('excerpt'))])
            groups[target.id] = scopes
            occupied.update(ids)
        return groups

    def _describe_change(self, change, finding, drafts):
        selected, implicated = set(change.shot_ids), set(finding.shot_ids)
        broad = change.kind in ('merge', 'reorder', 'change_model')
        if 'document' not in self.checkpoint or not (selected & implicated if broad else selected <= implicated):
            raise ValueError('变更范围须落在当前问题涉及的已校验镜头内')
        return change.describe(drafts, storyboard_run_args(self.task, self.checkpoint), models=self.models)


def _normalized(text):
    return ''.join(character.casefold() for character in text if character.isalnum())


def _issue_scope(finding):
    return evidence_digest({'kind': finding.kind, 'shots': sorted(finding.shot_ids),
        'prompts': sorted(finding.prompt_unit_ids),
        'fields': sorted((field.shot_id, field.field_id) for field in finding.repair_targets)})
