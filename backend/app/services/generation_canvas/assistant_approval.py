"""Derive automatic approval from the current user message and locked selection."""

import re

from app.schemas.canvas_assistant_structure import AddCanvasCardTarget, AddTextCard, ConnectCardsTarget
from app.schemas.canvas_edit_intents import CardTextEdit
from app.services.generation_canvas.assistant_targets import PREVIEW_ONLY

_AMBIGUOUS = re.compile(r'[?？「」『』“”"`]|不要|别|是否|可以吗|怎么样|如何|如果|能否|例如|比如|'
                        r'\b(?:do not|don.t|should|could|might|if|example)\b', re.I)
_PREFIX = r'(?:(?:请\s*)?(?:帮我\s*)?|please\s+)'


def automatically_reviewed_change(proposal, group_ids=None):
    """Resolve one safe change in the explicit scope of this automatic decision."""
    if not proposal.groups:
        return proposal if group_ids is None else None
    groups = proposal.groups if group_ids is None else [group for group in proposal.groups if group.id in group_ids]
    if len(groups) != 1 or group_ids is not None and len(group_ids) != 1 or len(groups[0].edits) != 1:
        return None
    return groups[0].edits[0] if groups[0].state == 'pending' else None


def automatic_approval_allowed(text: str, context: dict | None, proposal, document, group_ids=None) -> bool:
    """Authorize one unambiguous change using the user's words, never model output."""
    if not context or _AMBIGUOUS.search(text) or PREVIEW_ONLY.search(text):
        return False
    change = automatically_reviewed_change(proposal, group_ids)
    if change is None:
        return False
    command = text.strip().rstrip('。.!！')
    target = change.target
    if isinstance(target, AddCanvasCardTarget):
        # 一张卡的指令不可由多个独立组分别兑现，即使前一组已经执行。
        additions = [edit for group in proposal.groups or () for edit in group.edits
                     if isinstance(edit.target, AddCanvasCardTarget)]
        return (len(additions) == 1 and isinstance(target.card, AddTextCard) and not target.display_title and bool(target.card.text)
                and bool(re.fullmatch(_PREFIX + r'(?:新建|新增|添加)一张文本卡[，,]正文为'
                                      + re.escape(target.card.text), command)))
    if isinstance(target, ConnectCardsTarget):
        match = re.fullmatch(_PREFIX + r'(?:把|将)(.+?)(?:连到|连接到)(.+)', command)
        visible = {card['id'] for card in context.get('cards', [])}
        return bool(match and {target.source_card, target.target_card} <= visible
                    and _names_card(match[1], context, target.source_card)
                    and _names_card(match[2], context, target.target_card))
    return (isinstance(change.target, CardTextEdit) and context.get('scope') == 'selection'
            and context.get('target_card_ids') == [change.card_id]
            and any(card.id == change.card_id and card.type == 'content.text' for card in document.cards)
            and bool(re.fullmatch(_PREFIX + r'(?:把|将)(?:这张卡|所选卡片)的正文改为' + re.escape(change.after), command)))


def _names_card(value: str, context: dict, card_id: str) -> bool:
    label = value.strip().casefold()
    if context.get('scope') == 'selection' and context['target_card_ids'] == [card_id] and label in {
        '这张卡', '这张卡片', '这张参考卡', '此卡', '所选卡片', 'this card', 'selected card', 'the selected card',
    }:
        return True
    named_cards = [card['id'] for card in context['cards'] if label in {
        card['id'].casefold(), (card.get('name') or '').strip().casefold(),
        context.get('display_titles', {}).get(card['id'], '').strip().casefold(),
    }]
    return named_cards == [card_id]
