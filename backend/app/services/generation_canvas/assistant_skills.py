"""Product-owned creative guidance exposed through two narrowly scoped tools."""

from datetime import UTC, datetime
from functools import cache
import json
import re
from pathlib import Path
from time import monotonic

from langchain.tools import ToolRuntime
from langchain_core.messages import ToolMessage
from langchain_core.tools import tool

from app.schemas.canvas_assistant import CanvasAssistantSkillLoad, CanvasAssistantSkillUse
from app.services.product_skills import BundledSkill
from app.tool_tracing import observe_skill

SKILL_ROOT = Path(__file__).resolve().parents[2] / 'assistant_skills'


class ProductSkill(BundledSkill):
    """Canvas-specific usage receipt."""

    def receipt(self) -> CanvasAssistantSkillUse:
        """Identify the exact product instructions consulted for a turn."""
        return CanvasAssistantSkillUse(id=self.id, name=self.name, version=self.version)


@cache
def skill_catalog(root=SKILL_ROOT) -> dict[str, ProductSkill]:
    """Discover only the skill packages bundled with the application."""
    catalog = {}
    for path in sorted(root.glob('*/SKILL.md')):
        skill = ProductSkill.inspect(path)
        catalog[skill.id] = skill
    return catalog


def skill_guidance() -> str:
    """Advertise available skills without loading their bodies into the model context."""
    entries = '\n'.join(f'- {skill.id}（{skill.name}）: {skill.description}' for skill in skill_catalog().values())
    return (
        '\n用户点名专业角度时按指定角度回答。需要专业建议时先调用 load_canvas_skill，可以组合多项。'
        '只有示例适用于当前问题时才调用 read_canvas_skill_example。回答区分原文事实、已有画布依据和建议新增的拍法，'
        '解释一项叙事或视觉取舍。\n' + entries
    )


def skill_mentions(text: str) -> list[str]:
    """按出现顺序保留点名的技能，包括目录中缺失的项。"""
    return list(dict.fromkeys(re.findall(r'(?<![\w/])/(?P<skill>[a-z][a-z-]*)(?![\w-])', text)))


def requested_skills(text: str) -> list[ProductSkill]:
    """Resolve slash mentions from the user's message against the bundled catalog."""
    catalog = skill_catalog()
    mentions = skill_mentions(text)
    return [catalog[mention] for mention in mentions if mention in catalog]


def conversation_mode(text: str) -> str | None:
    """Identify turns restricted to reading and replying within the current conversation."""
    if re.fullmatch(r'(?:请|帮我|请帮我)?(?:把这些|把它们)?全部完成[。！!]?', text.strip()):
        return 'scope'
    # 引用的文案和被明确否定的短语不限制本轮，保留其他分句中的只读要求。
    text = re.sub(r'「[^」]*」|“[^”]*”|‘[^’]*’|"[^"]*"|《[^》]*》', ' ', text)
    text = re.sub(r'(?:不要|别|不用|无需|不是|不必)\s*(?:只|先|仅|暂不)', ' ', text)
    if re.search(r'(?:先|只|仅)(?:列|给|看|做)?(?:我)?(?:一份|个)?计划', text):
        return 'plan'
    if re.search(r'(?:仅|只|先)讨论|暂不执行', text):
        return 'discussion'
    if re.fullmatch(r'[^，,。；;！？?\n]*(?:正文|提示词|标题|时长|模型|状态)(?:是什么|是多少|是几秒)[？?。]?', text.strip()):
        return 'query'
    return None


def planning_request(text: str) -> bool:
    """Honor explicit read-only planning before making proposal tools available."""
    return (conversation_mode(text) is not None or '先给方案' in text
            or re.search(r'(?<![\w/])/plan(?![\w-])', text) is not None)


def text_skill_context(text: str, *, planning: bool) -> list[ProductSkill]:
    """Select a narrow evidence-based set of instructions for models without tools."""
    explicit = requested_skills(text)
    if explicit:
        return explicit
    catalog = skill_catalog()
    topics = {
        'script-planning': ('剧本', '方案', '时长', '节奏', '秒'),
        'shot-staging': ('镜头', '分镜', '摄影', '调度', '机位'),
        'image-generation': ('生图', '图片', '首帧'),
        'video-generation': ('生视频', '视频', '运镜'),
        'footage-review': ('审看', '成片', '质量', '粗剪'),
    }
    return [catalog[skill_id] for skill_id, keywords in topics.items()
            if (planning and skill_id == 'script-planning') or any(keyword in text for keyword in keywords)]


async def load_skill(skill: ProductSkill | None, report=None, *, origin="direct") -> str | None:
    """Read guidance and report a timed load, including unavailable skills."""
    start, started_at = monotonic(), datetime.now(UTC)
    identity = skill.receipt().model_dump() if skill else {'id': 'unknown-skill', 'name': '未知技能'}
    state = 'failed'
    try:
        if skill is None:
            with observe_skill(None, origin):
                return None
        instructions = skill.instructions(origin=origin)
        if instructions:
            state = 'completed'
        return instructions or None
    finally:
        if report:
            await report(CanvasAssistantSkillLoad(**identity, state=state, started_at=started_at,
                                                  duration_ms=round((monotonic() - start) * 1000)))


def skill_tools(used: dict[str, CanvasAssistantSkillUse], report=None, start_read=None) -> list:
    """Expose product guidance and track successfully loaded versions for this reply."""
    catalog = skill_catalog()

    @tool
    async def load_canvas_skill(skill_id: str, runtime: ToolRuntime) -> str | ToolMessage:
        """Load the instructions for a professional skill from the listed canvas skill catalog."""
        skill = catalog.get(skill_id)
        if start_read and skill:
            await start_read('load_canvas_skill', skill.receipt().model_dump(),
                             source='native', call_id=runtime.tool_call_id)
        body = await load_skill(skill, report, origin="tool")
        if skill is None or body is None:
            return ToolMessage(content='Unknown or unavailable canvas skill. Choose an identifier from the supplied catalog.',
                               tool_call_id=runtime.tool_call_id, name='load_canvas_skill', status='error')
        receipt = skill.receipt()
        used[skill_id] = receipt
        return json.dumps({**receipt.model_dump(), 'instructions': body}, ensure_ascii=False)

    @tool
    async def read_canvas_skill_example(skill_id: str, runtime: ToolRuntime) -> str:
        """Read the example from a canvas skill already loaded in this turn."""
        if skill_id not in used:
            return 'Load that canvas skill first.'
        skill = catalog.get(skill_id)
        if not skill or skill.version != used[skill_id].version:
            return 'Reload the current version of that canvas skill first.'
        if start_read:
            await start_read('read_canvas_skill_example', skill.receipt().model_dump(),
                             source='native', call_id=runtime.tool_call_id)
        return skill.path.with_name('example.md').read_text(encoding='utf-8')

    return [load_canvas_skill, read_canvas_skill_example]
