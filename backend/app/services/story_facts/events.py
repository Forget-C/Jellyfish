"""剧情事件候选。参与者引用只在本事件内有效。"""
from collections.abc import Iterable
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

Ref = Annotated[str, StringConstraints(pattern=r'^\S(?:.*\S)?$')]


class Participant(BaseModel):
    """同一参与者可以承担多种动作职责。"""
    model_config = ConfigDict(extra='forbid')
    identity_id: Ref | None = None
    mentions: list[Ref] = []
    roles: list[Ref] = []


class Account(BaseModel):
    """由出处引用定位的一处行动叙述。"""
    model_config = ConfigDict(extra="forbid")
    detail: Ref
    viewpoint: Ref | None = None



class Event(BaseModel):
    """保留行动原义，接收方不代表接收结果。"""
    model_config = ConfigDict(extra='forbid')
    event_id: Ref
    action: Ref
    outcome: Ref | None = None
    time_ref: Ref | None = None
    repetition: Ref | None = None
    accounts: dict[Ref, Account] = {}
    participants: dict[Ref, Participant] = {}

    def delivery_targets(self) -> dict[str, str]:
        """仅按本次交接的参与者引用读取目标，不推断已接住或持有。"""
        targets = [ref for ref, person in self.participants.items() if "接收方" in person.roles]
        if len(targets) != 1:
            raise ValueError("须明确唯一接收方，不同去向请分别记录")
        return {ref: targets[0] for ref, item in self.participants.items()
                if "被递交物" in item.roles}


def check_event(candidate: dict, *, associations: Iterable[tuple[str, str]] = ()) -> Event:
    """关联只接受调用方独立核对的本事件参与者对，不采信候选自报关系。"""
    event = Event.model_validate(candidate)
    linked = set()
    for left, right in associations:
        if left == right or left not in event.participants or right not in event.participants:
            raise ValueError('关联须指向事件内两个不同的参与者')
        linked.update((left, right))
    for ref, participant in event.participants.items():
        if '所有者' in participant.roles:
            raise ValueError(f'{ref} 的所有权须由对象关系表达')
        if not participant.roles and ref not in linked:
            raise ValueError(f'{ref} 缺少动作职责或有效关联')
    return event
