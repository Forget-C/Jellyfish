"""章节原文检查、优化与精简的结构化结果。"""
from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field
from app.core.contracts.directing.workspace import SourceSpan
from app.schemas.skills.common import EvidenceSpan


class ScriptConsistencyIssue(BaseModel):
    """原文一致性问题；分类是模型初判，由用户确认处理性质。"""

    model_config = ConfigDict(extra="forbid")

    issue_type: Literal["character_confusion", "spatial", "action_time", "prop_state", "fact", "language", "semantics", "explanation_scope"] = Field("character_confusion", description="文字表达、语义、文本一致性或补充解释适用性")
    target: Literal['source', 'explanation'] = 'source'
    explanation_id: str | None = None
    classification: Literal['contradiction', 'ambiguity', 'optional'] = 'ambiguity'
    excerpt: str = ''
    candidates: list[str] = Field(default_factory=list)
    character_candidates: List[str] = Field(default_factory=list, description="涉及的角色候选（名字/称呼/ID 皆可，优先用原文称呼）")
    description: str = Field(..., description="问题表现及文字依据")
    suggestion: str = Field(..., description="处理建议（正文修复或解释核对）")
    affected_lines: Optional[Dict[str, int]] = Field(None, description="受影响的行号范围，形如 {start_line: x, end_line: y}")
    evidence: List[EvidenceSpan] = Field(default_factory=list, description="原文依据（可选）")


class ScriptConsistencyCheckResult(BaseModel):
    """检查结果及固定依据；旧记录默认保持角色混淆范围。"""

    model_config = ConfigDict(extra="forbid")

    issues: List[ScriptConsistencyIssue] = Field(default_factory=list, description="问题列表")
    checked_lines: list[int] | None = Field(None, description="已核对的非空原文行号，从 1 开始。旧报告无此依据")
    has_issues: bool = Field(..., description="是否发现问题")
    policy_version: int | None = None
    check_scope: Literal['character_confusion', 'source_consistency'] = 'character_confusion'
    review_version: str | None = None
    source_version: str | None = None
    explanation_version: str | None = None
    summary: Optional[str] = Field(None, description="总结（可选）")


class ScriptOptimizationResult(BaseModel):
    """用户确认的正文异常修复建议及其固定依据。"""

    model_config = ConfigDict(extra="forbid")

    policy_version: int | None = None
    review_version: str | None = None
    source_text: str | None = None
    explanation_version: str | None = None
    optimized_script_text: str = Field(..., description="优化后的剧本文本")
    change_summary: str = Field(..., description="改动摘要（只围绕 issues）")


class CheckedRepair(ScriptOptimizationResult):
    """仅 Worker 可赋予拒绝状态。被拒正文与可应用结果互斥。"""

    rejected_text: str | None = None
    rejection_reason: Literal["outside_selection"] | None = None


class RejectedRepairRead(BaseModel):
    """原任务发起者可读取的只读对照。"""

    source_text: str
    rejected_text: str
    selected_ranges: list[SourceSpan]
    rejection_reason: Literal["outside_selection"]
    applicable: Literal[False] = False


class ScriptSimplificationResult(BaseModel):
    """剧本精简输出：在保留剧情主体与连续性的前提下压缩篇幅。"""

    model_config = ConfigDict(extra="forbid")

    simplified_script_text: str = Field(..., description="精简后的剧本文本")
    simplification_summary: str = Field(..., description="精简策略摘要（说明删改原则）")
