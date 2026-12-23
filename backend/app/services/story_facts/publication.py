"""按调用方提供的有效记录核对单项剧情依据，不执行读写。"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Basis:
    """text 指输入版本标识，revision 独立标识一次成果。"""

    chapter: str
    text: str
    revision: str
    claim: str
    scope: str
    origins: frozenset[str]


@dataclass(frozen=True)
class Access:
    """受信调用方按目标及用途提供最新有效记录、授权和读取状态。

    initial 为批次开始时允许引用的正式依据，非批次查询传 None。
    task 标识当前允许提交的任务，manual 表示该项受人工决定保护。
    """

    saved: Basis | None
    current: Basis | None
    draft: Basis | None
    authorized: bool
    initial: frozenset[Basis] | None = None
    task: str | None = None
    manual: bool = False
    state: str = '可读'
    retained: frozenset[Basis] = frozenset()


@dataclass(frozen=True)
class Decision:
    """仅在允许时返回对应记录。"""

    status: str
    value: Basis | None = None


def review_access(item: Basis, access: Access, use: str, *, text=None,
                  task=None, scope=None, chapter_only=False) -> Decision:
    """提交仅指任务结果回到对应输入。正式历史和项目用途只核对已保存记录。"""
    if not access.authorized:
        return Decision('无权')
    if access.state in ('无资料', '无匹配', '读取失败', '截断', '失效', '已撤回'):
        return Decision(access.state)
    if access.state != '可读':
        raise ValueError('未知资料状态')
    if scope is not None and item.scope != scope:
        return Decision('范围不符')
    if use == '跨章' and access.initial is not None and item not in access.initial:
        return Decision('批次外')
    if use in ('本章', '提交'):
        if use == '提交' and (not task or task != access.task or access.manual):
            return Decision('禁止提交')
        allowed = item.text == text and item in (access.current, access.draft)
    elif use in ('跨章', '正式历史'):
        allowed = item == access.saved
    elif use in ('入图', '追加出处'):
        retained = any(
            (old.chapter, old.claim, old.scope, old.origins)
            == (item.chapter, item.claim, item.scope, item.origins)
            for old in access.retained
        )
        allowed = item == access.saved and not (chapter_only or retained)
    else:
        raise ValueError('未知用途')
    return Decision('可用', item) if allowed else Decision('不适用')
