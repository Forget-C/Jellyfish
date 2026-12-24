"""按同一判断及适用范围核对陈述、认知与实际情况。"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, model_validator

from .events import Ref


class Listener(BaseModel):
    """听见可由明确回应支持，听见片段不代表获知整项判断。"""
    model_config = ConfigDict(extra='forbid')
    actor: Ref
    time: Ref
    basis: Ref
    channel: Literal['直接', '旁听', '明确回应', '观众', '未听见']
    fragment: Ref | None = None
    understood: bool | None = None
    response: Literal['接受', '拒信'] | None = None
    response_basis: Ref | None = None

    @property
    def heard(self):
        """回应也可作为接收依据。"""
        return self.channel != '未听见'

    @model_validator(mode='after')
    def check_response(self):
        """仅人物对完整判断的有据表态可更新认知。"""
        if not self.heard and (self.fragment or self.understood):
            raise ValueError('未听见不能据此理解')
        if bool(self.response) != bool(self.response_basis):
            raise ValueError('表态须附依据')
        if self.response and (
            self.channel == '观众' or self.fragment or self.understood is not True
        ):
            raise ValueError('缺少人物理解完整判断的依据')
        return self


class Statement(BaseModel):
    """发言时间与所说事项的剧情时间可以不同。"""
    model_config = ConfigDict(extra='forbid')
    actor: Ref
    time: Ref
    basis: Ref
    source: Ref | None = None
    stance: Literal['肯定', '否认']
    addressed_to: tuple[Ref, ...] = ()
    listeners: tuple[Listener, ...] = ()
    intent: Ref | None = None
    intent_basis: Ref | None = None

    @model_validator(mode='after')
    def check_intent(self):
        '''意图有独立依据。'''
        if bool(self.intent) != bool(self.intent_basis):
            raise ValueError('意图与依据须同时给出')
        return self


class Cognition(BaseModel):
    """人物在指定时间的看法。"""
    model_config = ConfigDict(extra='forbid')
    actor: Ref
    time: Ref
    basis: Ref
    source: Ref | None = None
    recalled_at: Ref | None = None
    stance: Literal[
        '相信', '猜测', '怀疑', '误认', '不相信', '拒信', '已知', '明确不知情',
        '遗忘', '恢复记忆', '原文留白', '本次未查清',
    ]


class Judgment(BaseModel):
    """content 为已核对的判断引用，scope 限定判断适用的剧情范围。"""
    model_config = ConfigDict(extra='forbid')
    content: Ref
    scope: Ref
    records: tuple[Statement | Cognition, ...]

    established: bool | None = None
    evidence: Ref | None = None

    @model_validator(mode='after')
    def check_truth(self):
        """客观判断须有独立依据。"""
        if (self.established is None) != (self.evidence is None):
            raise ValueError('真假与依据须同时给出')
        if self.established and self.truth is False:
            raise ValueError('同范围客观判断与误认冲突')
        return self

    @property
    def statements(self):
        """同一内容可被不同人物肯定或否认。"""
        return tuple(item for item in self.records if isinstance(item, Statement))

    @property
    def cognition(self):
        """按输入保留各人当时的认知。"""
        history = []
        for item in self.records:
            if isinstance(item, Cognition):
                history.append(item)
                continue
            for listener in item.listeners:
                if listener.response:
                    stance = '拒信'
                    if listener.response == '接受':
                        stance = '相信' if item.stance == '肯定' else '不相信'
                    history.append(Cognition(actor=listener.actor, time=listener.time,
                                             stance=stance, basis=listener.response_basis))
        return tuple(history)

    @property
    def truth(self):
        """陈述和相信均不足以裁定真假。"""
        if any(item.stance == '误认' for item in self.cognition):
            return False
        return self.established


class InformationReview(BaseModel):
    """按提出的判断保留可回查的各方原记录，缺证不等于证伪。"""
    proposal: Judgment
    sources: tuple[Judgment, ...]
    objective: Literal['未提出', '冲突', '有据', '缺少独立依据']
    unsupported: tuple[Statement | Cognition, ...]

    @property
    def questions(self):
        """只问候选所引出处能否支持该判断，不推定人物已经知情。"""
        subject = f'「{self.proposal.content}」（{self.proposal.scope}）'
        questions = []
        for record in self.unsupported:
            kind = '认知' if isinstance(record, Cognition) else '陈述及其接收情况'
            questions.append(f'「{record.basis}」能否支持{record.actor}在{record.time}对'
                             f'{subject}的{kind}（{record.stance}）？')
        if self.objective in ('冲突', '缺少独立依据'):
            questions.append(f'{subject}的客观判断存在{self.objective}问题，有何独立依据？')
        return tuple(questions)


def _supports(record, source):
    if isinstance(record, Cognition):
        return record in source.cognition
    # 可以只提及部分听众，但接收情况必须来自同一次发言。
    return any(
        original.model_copy(update={'listeners': record.listeners}) == record
        and all(listener in original.listeners for listener in record.listeners)
        for original in source.statements
    )


def _objective(proposal, relevant):
    # 明示误认排除同范围的判断，但不能反向充当独立的客观出处。
    truth = proposal.truth
    if truth is not None and any(item.truth is not None and item.truth != truth for item in relevant):
        return '冲突'
    if proposal.established is None:
        return '未提出'
    if any(item.established == truth and item.evidence == proposal.evidence for item in relevant):
        return '有据'
    return '缺少独立依据'


def review_information(proposal: Judgment, sources: list[Judgment]) -> InformationReview:
    """对照已核实的同一内容和剧情范围，不按输入顺序推断后续改信。"""
    relevant = tuple(item for item in sources
                     if item.content == proposal.content and item.scope == proposal.scope)
    return InformationReview(
        proposal=proposal, sources=relevant,
        objective=_objective(proposal, relevant),
        unsupported=tuple(record for record in proposal.records
                          if not any(_supports(record, item) for item in relevant)),
    )
