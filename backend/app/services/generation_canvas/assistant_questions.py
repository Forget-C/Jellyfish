"""LangGraph interrupt and answer handling for creative decisions."""

from typing import Annotated, Literal

from langchain_core.tools import tool
from langgraph.types import Command, interrupt
from pydantic import Field, StringConstraints

from app.schemas.canvas_assistant import CanvasAssistantQuestion

QuestionText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class CreativeQuestionPending(Exception):
    """The graph stopped at a creative question and is ready for user input."""

    def __init__(self, pause, reply: str = ''):
        super().__init__(pause.id)
        self.question = CanvasAssistantQuestion(id=pause.id, **pause.value)
        self.reply = reply
        self.continue_for = pause.value.get('continue_for')
        self.preview_scope = pause.value.get('preview_scope')


@tool
def ask_canvas_question(question: QuestionText,
                        options: Annotated[list[QuestionText], Field(max_length=5)] | None = None,
                        continue_for: Annotated[int, Field(ge=1, le=300)] | Literal['preview'] | None = None,
                        preview_scope: Annotated[str, StringConstraints(pattern=r'^[0-9a-f]{64}$')] | None = None) -> str:
    """Ask after sharing available design. For budget consent, set continue_for to the estimated active seconds still needed or 'preview' for an unresolved preview with its receipt's preview_scope; otherwise leave it unset. Use supported choices or deferral for parameter trade-offs."""
    return interrupt({'text': question, 'options': list(dict.fromkeys(options or [])), 'continue_for': continue_for, 'preview_scope': preview_scope})


def resume_question(prior, answers):
    """Replay an accepted answer only when its matching interrupt is still pending."""
    if not prior.interrupts:
        return None
    supplied = {entry['question_id']: entry['answer'] for entry in answers}
    resumed = {pause.id: supplied[pause.id] for pause in prior.interrupts if pause.id in supplied}
    if len(resumed) != len(prior.interrupts):
        pause = next(value for value in prior.interrupts if value.id not in resumed)
        raise CreativeQuestionPending(pause)
    return Command(resume=resumed)


def check_new_question(state, reply: str = ''):
    """Expose the first unanswered creative interrupt from the current graph result."""
    if pauses := state.get('__interrupt__'):
        pause = pauses[0]
        raise CreativeQuestionPending(pause, reply)
