"""一致性检查 Agent：ConsistencyCheckerAgent"""

from __future__ import annotations

import json
from typing import Any

from langchain_core.prompts import PromptTemplate

from app.chains.agents.base import AgentBase
from app.core.integrations.media_provider import ProviderDataError
from app.schemas.skills.script_processing import ScriptConsistencyCheckResult

_CONSISTENCY_CHECKER_SYSTEM_PROMPT = """\
你是章节文字表达检查员。只检查文字表达与原意解释，不检查具体拍摄安排。
检查 language：错别字、影响理解的标点、语法搭配、成分缺失、语序；semantics：语义不通及上下文表达矛盾。
身份指代、空间、动作时间、道具和事实仅检查原文明示内容的歧义或冲突。
结合上下文保留有意的口语、方言、省略、重复和文学留白；不做一般润色，不默认改变文风。
例如“李成才从另一侧车门下来并打招呼”表达成立；没有绕车路线、停位、机位或遮挡安排不构成章节问题。
正常的称谓、代词和省略主语不报错，不建议改写为姓名。只有影响理解的歧义或明确冲突才提问。
复用本章已确认且有效的解释、背景和身份依据，不推断其他章节或项目资产，不编造候选。
用户允许有意不说明时保留不确定性，不要求填满留白。
同时检查补充解释：是否与正文冲突、编造未经确认背景、混入为拍摄新增的路线或站位。
空间描述本身不是越界证据，必须区分澄清原意与选择拍摄实现。不判断拍摄方案是否合理，不把解释内容改写进正文。
仅 adopted 中的解释可作为理解依据。review_only 是未采用的待复核解释，只能对其适用性提问，不作为正文事实。
正文问题 target=source；解释问题 target=explanation，explanation_id 必须为输入中真实条目ID。
AI 只提供疑点和建议，不自动作废解释。kind=normal 是用户的正常表达确认，依据未变时不要反复报同一问题。
每项给出 issue_type、classification（contradiction 明确矛盾、ambiguity 待确认歧义、optional 可选补充）、
逐字摘录的 excerpt、description、suggestion；候选只列有依据的解释，不凑数。

输出 ScriptConsistencyCheckResult：
- issues: 每条问题必须包含 character_candidates、description、suggestion；重复摘录须给出 evidence 数组，唯一一项为 chunk_id="source"、start_char（全文从 0 起的 Unicode 码点偏移），可附不含末位的 end_char 和原文 quote。
- has_issues: issues 非空则为 true，否则为 false，必须明确返回 issues 数组。
- checked_lines: 已逐行核对的全部非空正文行号数组。按换行符分行，首行为 1，空白行占行号。未查的行不要列出。

只输出 JSON。
"""

CONSISTENCY_CHECKER_PROMPT = PromptTemplate(
    input_variables=["script_text", "explanations"],
    template="## 原文剧本\n{script_text}\n\n## 补充解释（含待复核条目）\n{explanations}\n\n## 输出\n",
).partial(explanations="[]")


class ConsistencyCheckerAgent(AgentBase[ScriptConsistencyCheckResult]):
    """检查章节文字表达和补充解释的适用性，提出疑点与建议。"""

    @property
    def system_prompt(self) -> str:
        return _CONSISTENCY_CHECKER_SYSTEM_PROMPT

    @property
    def prompt_template(self) -> PromptTemplate:
        return CONSISTENCY_CHECKER_PROMPT

    @property
    def output_model(self) -> type[ScriptConsistencyCheckResult]:
        return ScriptConsistencyCheckResult

    def extract(self, **kwargs: Any) -> ScriptConsistencyCheckResult:
        """仅接受一次完整的检查答复，禁止片段恢复或缺省为空报告。"""
        response = self._model.invoke([
            ("system", self.system_prompt),
            ("human", self._render_user_prompt(**kwargs)),
        ])
        incomplete = "一致性检查返回不完整，请重新检查"
        if (response.response_metadata.get("finish_reason") not in (None, "stop")
                or response.tool_calls or response.invalid_tool_calls
                or not isinstance(response.content, str) or not response.content.strip()):
            raise ProviderDataError(incomplete)
        return self.parse_received(response.content)

    @staticmethod
    def parse_received(content: str) -> ScriptConsistencyCheckResult:
        """正常送达和重启恢复使用同一套完整答复检查。"""
        incomplete = "一致性检查返回不完整，请重新检查"
        try:
            data = json.loads(content)
        except ValueError as exc:
            raise ProviderDataError(incomplete) from exc
        if isinstance(data, dict) and not {"issues", "has_issues", "checked_lines"} <= data.keys():
            raise ProviderDataError(incomplete)
        try:
            return ScriptConsistencyCheckResult.model_validate(data, strict=True)
        except ValueError as exc:
            raise ProviderDataError("一致性检查结果无效，请重新检查") from exc
