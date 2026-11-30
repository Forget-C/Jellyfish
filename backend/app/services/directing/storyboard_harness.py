"""Run storyboard model decisions through the shared assistant harness."""

import asyncio

from langchain.agents.middleware import wrap_model_call
from pydantic import ValidationError

from app.core.contracts.directing.scene_storyboard import SceneStoryboard, StoryboardOrganization
from app.services.chat.execution_budget import ExecutionBudget
from app.services.chat.harness import build_chat_agent
from app.services.directing.errors import DirectingOutputError
from app.services.directing.storyboard_assembly import storyboard_design_inputs, validate_storyboard
from app.services.directing.storyboard_review import invoke_storyboard_json
from app.services.directing.storyboard_scope import organization_inputs, validate_organization
from app.services.directing.storyboard_structure import retained_structure, validate_structure_repair
from app.services.generation_canvas.assistant_skills import load_skill, skill_catalog


@wrap_model_call
async def _draft_only(request, handler):
    """The storyboard scene delegates validation and writes to the Worker."""
    return await handler(request.override(tools=[]))


class StoryboardHarness:
    """Adapt the shared asynchronous loop to existing bounded storyboard steps."""

    def __init__(self, model, execution_seconds: int):
        self.model = model
        self.budget = ExecutionBudget(execution_seconds)
        self.loop = asyncio.get_running_loop()
        self.skills = []
        self.design_instructions = ''

    async def load_design_guidance(self) -> None:
        """Load shared design methods and the task-specific skill with version receipts."""
        instructions = []
        for skill_id in ('shot-staging', 'storyboard-creation'):
            skill = skill_catalog()[skill_id]
            text = await load_skill(skill)
            if not text:
                raise DirectingOutputError(f'无法加载专业技能「{skill.name}」')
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
                   '事实、提议、待定分别用 fact、proposal、undecided 表示。只返回符合以下结构的 JSON 对象。')
    inputs = storyboard_design_inputs(args)
    if structure := args.get('structure_resume'):
        inputs['structure_resume'] = structure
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
    if shots := organization_inputs(result, args):
        organization = {'organization_inputs': shots, 'production_capability': args['production_capability']}
        organized = invoke_storyboard_json(harness, organization, StoryboardOrganization,
            '按指定视频模型能力将镜头组织成可生产的连续片段。保留镜头、出现项和动作覆盖，保持跨段前后态。只返回 JSON。',
            '生产分段格式无效，请核对后重试')
        validate_organization(organized, organization)
        result.attach_production(organized)
    return result
