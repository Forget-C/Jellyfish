"""LangGraph interrupt and answer handling for creative decisions."""

from typing import Annotated, Literal

from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.tools import tool
from langgraph.types import Command, Interrupt, interrupt
from pydantic import BaseModel, Field, StringConstraints, ValidationError

from app.schemas.canvas_assistant_layout import CardId
from app.services.generation_canvas.assistant_context import visible_card_name
from app.services.generation_canvas.catalog import CARD_TITLES
from app.schemas.canvas_assistant import CanvasAssistantQuestion
from app.schemas.generation_canvas import CanvasDocument
from app.services.generation_canvas.model_options import get_canvas_model_option

QuestionText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class CandidateCard(BaseModel):
    """A visible card and the detail that distinguishes it from similar choices."""

    card_id: CardId
    summary: Annotated[str, StringConstraints(max_length=160)] = ''


class CandidateQuestion(BaseModel):
    """Text-model equivalent of the candidate question tool."""

    question: QuestionText
    candidates: Annotated[list[CandidateCard], Field(max_length=20)]


def text_candidate_question(raw, question_id):
    """Decode a question without consuming other structured responses."""
    try:
        question = CandidateQuestion.model_validate_json(raw)
    except ValidationError:
        return None
    value = {'text': question.question, 'options': [],
             'candidates': [candidate.model_dump() for candidate in question.candidates]}
    return CreativeQuestionPending(Interrupt(value=value, id=question_id))


def candidate_options(candidates, context):
    """Bind displayed choices to the exact visible identities at question time."""
    cards = {card['id']: card for card in context.get('cards', [])}
    titles = context.get('display_titles', {})
    options = {}
    for candidate in candidates:
        card_id = candidate['card_id']
        if card_id not in cards or card_id in options.values():
            continue
        card = cards[card_id]
        title = visible_card_name(card, titles.get(card_id))
        label = f"{len(options) + 1}. {title} · {CARD_TITLES[card['type']]} · {card_id}"
        if candidate.get('summary'):
            label += ' · ' + candidate['summary']
        options[label] = card_id
    return options


class CreativeQuestionPending(Exception):
    """The graph stopped at a creative question and is ready for user input."""

    def __init__(self, pause, reply: str = ''):
        super().__init__(pause.id)
        self.candidates = pause.value.get('candidates')
        self.question = CanvasAssistantQuestion(id=pause.id, **pause.value)
        self.reply = reply
        self.continue_for = pause.value.get('continue_for')
        self.preview_scope = pause.value.get('preview_scope')


@tool
def ask_canvas_question(question: QuestionText,
                        options: Annotated[list[QuestionText], Field(max_length=5)] | None = None,
                        candidates: Annotated[list[CandidateCard], Field(min_length=1, max_length=20)] | None = None,
                        continue_for: Annotated[int, Field(ge=1, le=300)] | Literal['preview'] | None = None,
                        preview_scope: Annotated[str, StringConstraints(pattern=r'^[0-9a-f]{64}$')] | None = None) -> str:
    """Ask after sharing available design. For budget consent, set continue_for to the estimated active seconds still needed or 'preview' for an unresolved preview with its receipt's preview_scope; otherwise leave it unset. Use supported choices or deferral for parameter trade-offs."""
    if candidates:
        if options or continue_for is not None:
            return 'Candidates must be presented separately from other choices.'
        return interrupt({'text': question, 'options': [], 'candidates': [item.model_dump() for item in candidates]})
    return interrupt({'text': question, 'options': list(dict.fromkeys(options or [])), 'continue_for': continue_for, 'preview_scope': preview_scope})


def repeated_choice(messages, args, answers):
    """Reuse only an immediately repeated, standalone question with the same choices and no new evidence."""
    if not answers or not args.get('options') or args.get('continue_for') or args.get('candidates') or len(messages) < 3:
        return None
    original, receipt, current = messages[-3:]
    if not (isinstance(original, AIMessage) and isinstance(current, AIMessage)
            and len(original.tool_calls) == len(current.tool_calls) == 1
            and isinstance(receipt, ToolMessage) and receipt.status == 'success'):
        return None
    call = original.tool_calls[0]
    if (call['name'] == 'ask_canvas_question' and call['args'] == args
            and call['id'] == receipt.tool_call_id and receipt.content == answers[-1]['answer']):
        return receipt.content
    return None


def resume_question(prior, answers):
    """Replay an accepted answer only when its matching interrupt is still pending."""
    if not prior.interrupts:
        return None
    supplied = {entry['question_id']: entry['answer'] for entry in answers}
    resumed = {pause.id: supplied[pause.id] for pause in prior.interrupts if pause.id in supplied}
    if len(resumed) != len(prior.interrupts):
        pause = next(value for value in prior.interrupts if value.id not in resumed)
        raise CreativeQuestionPending(pause)
    # 验收必须核对最初展示的目标、输入、观察范围与模型，签名来自原中断，不能由用户文本替代。
    for pause in prior.interrupts:
        if signature := pause.value.get('check_signature'):
            resumed[pause.id] = {'answer': resumed[pause.id], 'check_signature': signature}
    return Command(resume=resumed)


def check_new_question(state, reply: str = ''):
    """Expose the first unanswered creative interrupt from the current graph result."""
    if pauses := state.get('__interrupt__'):
        pause = pauses[0]
        raise CreativeQuestionPending(pause, reply)


async def question_models(db, context, targets):
    """Freeze effective choices only for models involved in this decision."""
    ids = {card['model_id'] for card in context['cards'] if card['id'] in targets and card.get('model_id')}
    return {key: (await get_canvas_model_option(db, key)).model_dump(mode='json') for key in ids}


def changed_question_basis(original, current, targets):
    """Check the questioned cards and upstream references independently of other edits."""
    before = CanvasDocument.model_validate(original).model_dump(mode='json')
    after = CanvasDocument.model_validate(current).model_dump(mode='json')
    old = {item['id']: item for item in before['cards']}
    new = {item['id']: item for item in after['cards']}
    scope = set(targets)
    incoming = {}
    for edge in before['edges']:
        incoming.setdefault(edge['target_card'], []).append(edge['source_card'])
    remaining = list(scope)
    while remaining:
        for source in incoming.get(remaining.pop(), []):
            if source not in scope:
                remaining.append(source)
                scope.add(source)
    if ([edge for edge in before['edges'] if edge['target_card'] in scope] !=
            [edge for edge in after['edges'] if edge['target_card'] in scope]
            or any(before['input_order'].get(key) != after['input_order'].get(key) for key in scope)):
        return '所需引用已变化'
    for key in scope:
        if old.get(key) == new.get(key):
            continue
        if key not in targets or key not in new or key not in old:
            return '引用的卡片已变化' if key not in targets else '目标卡片已变化'
        if old[key].get('model_id') != new[key].get('model_id'):
            return '目标卡片的模型已变化'
        seconds = new[key].get('config', {}).get('seconds')
        if seconds is not None and seconds != old[key].get('config', {}).get('seconds'):
            return f'画布时长已变化，当前为 {seconds} 秒'
        return '目标卡片内容已变化'
    return None
