"""Run storyboard model decisions through the shared assistant harness."""

import asyncio
import json
import logging
from uuid import uuid4

from langchain.agents.middleware import wrap_model_call
from langchain_core.messages import HumanMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.errors import GraphRecursionError
from langgraph.types import interrupt
from openai import APIStatusError, APITimeoutError
from pydantic import ValidationError

from app.core.contracts.directing.scene_storyboard import SceneStoryboard, StoryboardOrganization, StoryboardReviewReport
from app.core.contracts.model_provider import UnsupportedModelInput
from app.schemas.storyboard_interaction import StoryboardQuestion
from app.services.chat.execution_budget import ExecutionBudget
from app.services.chat.harness import build_chat_agent
from app.services.directing.errors import DirectingOutputError
from app.services.directing.storyboard_assembly import storyboard_design_inputs, validate_storyboard
from app.services.directing.storyboard_review import invoke_storyboard_json
from app.services.directing.storyboard_review_basis import evidence_digest
from app.services.directing.storyboard_scope import organization_inputs, validate_organization
from app.services.directing.storyboard_structure import retained_structure, validate_structure_repair
from app.services.generation_canvas.assistant_skills import load_skill, skill_catalog


logger = logging.getLogger(__name__)


@wrap_model_call
async def _draft_only(request, handler):
    """The storyboard scene delegates validation and writes to the Worker."""
    return await handler(request.override(tools=[]))


class StoryboardHarness:
    """Adapt the shared asynchronous loop to existing bounded storyboard steps."""

    def __init__(self, model, execution_seconds: int, *, used_seconds=0, tools_available=False):
        self.model = model
        self.budget = ExecutionBudget(execution_seconds, used_seconds=used_seconds)
        self.tools_available = tools_available
        self.loop = asyncio.get_running_loop()
        self.skills = []
        self.design_instructions = ''
        self.video_instructions = ''

    async def load_design_guidance(self) -> None:
        """Load shared design methods and the task-specific skill with version receipts."""
        instructions = []
        for skill_id in ('script-planning', 'shot-staging', 'storyboard-creation', 'video-generation'):
            skill = skill_catalog()[skill_id]
            text = await load_skill(skill)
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
                   '事实、提议、待定分别用 fact、proposal、undecided 表示。'
                   '按动作、对白和所需停顿估算每镜 estimated_seconds。证据不足则保持待定。'
                   '只返回符合以下结构的 JSON 对象。')
    inputs = storyboard_design_inputs(args)
    if structure := args.get('structure_resume'):
        inputs['structure_resume'] = {key: value for key, value in structure.items() if key in (
            'draft', 'issues', 'selected_option', 'correction_notes', 'rejected_approaches')}
        instruction += ('仅修复保留草案中的、已经定位的关联。若证据不足或约束相互矛盾，保留原关联。'
                        '遵循 selected_option，参考 correction_notes，并排除 rejected_approaches。')
    try:
        result, output = invoke_storyboard_json(harness, inputs, SceneStoryboard, instruction,
                                                '分镜草案格式无效，请核对后重试', include_output=True,
                                                response_label='分镜草案')
    except DirectingOutputError as error:
        if error.diagnostics:
            error.storyboard_structure = retained_structure(error.diagnostics.output, error.diagnostics.issues)
        raise
    try:
        if structure:
            validate_structure_repair(structure['draft'], result.model_dump(mode='json'), structure['issues'], args['objects'])
        validate_storyboard(result, args)
    except (ValidationError, ValueError) as error:
        failure = DirectingOutputError('分镜草案未通过结构校验，请核对后重试')
        failure.storyboard_structure = retained_structure(output, [str(error)])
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

    def __init__(self, harness, task, checkpoint, review, repair, observe):
        self.harness = harness
        self.task = task
        self.checkpoint = checkpoint
        self.review = review
        self.repair = repair
        self.observe = observe
        self.state = task.storyboard_interaction or {}
        self.resume = self.state.get('resume')
        self.reason = '当前分镜仍有需要解决的问题，已保留草案。'
        self.attempted = set()
        self.tool_lock = asyncio.Lock()
        self.parked = False

    def _finding(self, index):
        if 0 <= index < len(self.review.issues):
            return self.review.issues[index]
        return None

    def _draft_revision(self):
        return evidence_digest({key: self.checkpoint.get(key)
                                for key in ('review_draft', 'review_production', 'document')})

    async def run(self):
        """Let the shared model loop decide whether to repair, ask or retain the draft."""
        if not self.harness.tools_available:
            self.reason = '当前文本模型不支持分镜确认与修正所需的工具调用，已保留草案。'
            return None
        tools = [self.read_storyboard_issue, self.repair_storyboard_issue, self.ask_storyboard_question]
        names = {tool.__name__ for tool in tools}

        @wrap_model_call
        async def decision_tools(request, handler):
            return await handler(request.override(tools=[tool for tool in request.tools if getattr(tool, 'name', None) in names]))

        agent = build_chat_agent(self.harness.model, tools=tools,
            middleware=[decision_tools], on_tool=self.observe, budget=self.harness.budget, checkpointer=InMemorySaver(),
            system_prompt=(
                '你负责处理当前分镜的审查问题。先利用所给的审查、原文和草案；需要定位时可查看指定问题。'
                '可以根据已有证据可靠解决的事项，直接局部修正并复查。只在不同创作选择实质影响结果、且证据不足时提问。'
                '仅在原镜头和受影响片段内处理，不得重做分镜、篡改原文事实或已确认的设计。'
                '同意时执行所展示的建议；拒绝时该建议不可执行，只能选择有依据的替代办法；将其他意见用于判断和局部修正。'
                '如果无法安全解决就保留问题。工具将返回复查结果；由服务端报告真实执行结果。'))
        answers = self.state.get('answers', {})
        evidence = {'script_text': self.task.input_snapshot['run_args']['script_text'],
            'issues': self.review.model_dump(mode='json')['issues'],
            'answer': {'question': self.resume['question'], **self.resume['answer']} if self.resume else None,
            'previous_answers': [{'question': item['question'], **item['answer']} for item in answers.values()]}
        try:
            async with self.harness.budget.timeout():
                state = await agent.ainvoke({'messages': [HumanMessage(content=json.dumps(evidence, ensure_ascii=False))]},
                    {'configurable': {'thread_id': self.task.id}, 'recursion_limit': 18})
        except (TimeoutError, GraphRecursionError):
            self.reason = '本次分镜处理预算已用尽，已保留草案与复查结果。'
            return None
        except (DirectingOutputError, UnsupportedModelInput, APIStatusError, APITimeoutError) as error:
            logger.warning('storyboard decision failed: %s', type(error).__name__)
            self.reason = '分镜修正未能完成，已保留草案与最近一次复查结果。'
            return None
        interrupts = state.get('__interrupt__', [])
        return interrupts[0].value if interrupts else None

    async def read_storyboard_issue(self, issue: int) -> dict:
        """查看指定审查问题、镜头、原文与生产分段。issue 是当前审查结果的零基索引。"""
        finding = self._finding(issue)
        if finding is None:
            return {'error': '所选审查问题已不存在'}
        shots = set(finding.shot_ids)
        return {'issue': finding.model_dump(mode='json'), 'basis': storyboard_design_inputs(self.task.input_snapshot['run_args']),
            'shots': [shot for shot in self.checkpoint['review_draft']['shots'] if shot['id'] in shots],
            'production': [item for item in self.checkpoint.get('review_production') or [] if item.get('shot_id') in shots]}

    async def repair_storyboard_issue(self, issue: int, approach: str) -> dict:
        """按明确方案局部修正指定问题，重新生成受影响的提示词并复查。"""
        async with self.tool_lock:
            if self.parked:
                return {'error': '任务已暂停等待答复'}
            return await self._repair_finding(issue, approach.strip())

    async def _repair_finding(self, issue, approach):
        finding = self._finding(issue)
        if finding is None or not approach or len(approach) > 1200:
            return {'error': '请选择当前问题并提供明确的局部修正办法'}
        scope = _issue_scope(finding)
        for entry in self.state.get('answers', {}).values():
            if entry['scope'] != scope:
                continue
            answer = entry['answer']
            suggested = entry['question']['suggestion']
            if answer['action'] == 'agree':
                approach = suggested
            if answer['action'] == 'reject' and _normalized(approach) == _normalized(suggested):
                return {'error': '该建议已经被拒绝，请选择有依据的替代办法'}
        if scope in self.attempted:
            self.reason = '同一问题复查后仍未解决，已保留草案。'
            return {'error': self.reason}
        self.attempted.add(scope)
        opinion = self.resume['answer'].get('opinion') if self.resume and self.resume['scope'] == scope else None
        rejected = [entry['question']['suggestion'] for entry in self.state.get('answers', {}).values()
                    if entry['scope'] == scope and entry['answer']['action'] == 'reject']
        selected = StoryboardReviewReport(issues=[finding])
        checkpoint, review = await self.repair(self.checkpoint, self.review, selected, approach, opinion, rejected, scope)
        if checkpoint is not None:
            self.checkpoint, self.review = checkpoint, review
        return {'review': self.review.model_dump(mode='json'), 'repair': self.checkpoint.get('repair_details')}

    async def ask_storyboard_question(self, issue: int, question: str, suggestion: str) -> dict:
        """向创作者提问。指定当前问题索引、一个简短问题及一项建议；工具会暂停任务。"""
        async with self.tool_lock:
            if self.parked:
                return {'error': '任务已暂停等待答复'}
            return self._ask_about_finding(issue, question.strip(), suggestion.strip())

    def _ask_about_finding(self, issue, question, suggestion):
        finding = self._finding(issue)
        if finding is None or not question or not suggestion or max(len(question), len(suggestion)) > 1200:
            return {'error': '请选择当前问题并提供完整的问题和一项建议'}
        scope = _issue_scope(finding)
        revision = self._draft_revision()
        answers = self.state.get('answers', {}).values()
        if any(item['scope'] == scope and (item['question']['draft_revision'] == revision
                or _normalized(item['question']['suggestion']) == _normalized(suggestion)) for item in answers):
            self.reason = '该问题已经收到答复，当前草案仍缺少安全的处理办法。'
            return {'error': self.reason}
        if len(self.state.get('answers', {})) >= 8:
            self.reason = '本次分镜问题处理次数已达上限，已保留草案。'
            return {'error': self.reason}
        draft_ids = [shot['id'] for shot in self.checkpoint['review_draft']['shots']]
        impacts = [f'镜头 {draft_ids.index(shot) + 1}' for shot in finding.shot_ids if shot in draft_ids]
        card = StoryboardQuestion(id=uuid4().hex, draft_revision=revision, question=question,
            impact='、'.join(impacts) or finding.requirements, suggestion=suggestion, shot_ids=finding.shot_ids)
        self.parked = True
        return interrupt({'question': card.model_dump(mode='json'), 'scope': scope})


def _normalized(text):
    return ''.join(character.casefold() for character in text if character.isalnum())


def _issue_scope(finding):
    return evidence_digest({'kind': finding.kind, 'shots': sorted(finding.shot_ids),
        'prompts': sorted(finding.prompt_unit_ids),
        'fields': sorted((field.shot_id, field.field_id) for field in finding.repair_targets)})
