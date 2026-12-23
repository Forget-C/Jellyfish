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
