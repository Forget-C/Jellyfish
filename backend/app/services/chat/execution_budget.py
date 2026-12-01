"""Runtime accounting shared by assistants that declare an execution limit."""

import asyncio
from time import monotonic
from typing import Literal

from langchain.agents.middleware import wrap_model_call
from langchain_core.messages import SystemMessage
from pydantic import BaseModel, ConfigDict


class ExecutionBudget:
    """Spend one elapsed budget across model calls and tool work."""

    def __init__(self, limit_seconds: int, *, used_seconds: float = 0):
        self.limit_seconds = limit_seconds
        self.started = monotonic()
        self.previously_used = used_seconds

    @property
    def used_seconds(self) -> float:
        """Return the active time spent in this and earlier execution segments."""
        return min(self.limit_seconds, self.previously_used + monotonic() - self.started)

    @property
    def remaining_seconds(self) -> float:
        """Return the time left in this turn."""
        return self.limit_seconds - self.used_seconds

    def check(self):
        """Stop additional work once the shared deadline expires."""
        if self.remaining_seconds <= 0:
            raise TimeoutError

    def timeout(self):
        """Bound an operation by the remaining turn time."""
        return asyncio.timeout(self.remaining_seconds)

    def view(self, *, running: bool = True) -> dict[str, int | bool]:
        """Project model-facing precision for observable turn events."""
        used = int(self.used_seconds)
        return {'limit_seconds': self.limit_seconds, 'used_seconds': used,
                'remaining_seconds': self.limit_seconds - used, 'running': running}

    def model_system_message(self, original: SystemMessage | None) -> SystemMessage:
        """Render the execution budget consistently for sizing and model invocation."""
        used = int(self.used_seconds)
        text = (f'本轮执行预算：上限 {self.limit_seconds} 秒，已用 {used} 秒，'
                f'剩余 {self.limit_seconds - used} 秒（约）。')
        if original and isinstance(original.content, str):
            return original.model_copy(update={'content': f'{original.content}\n\n{text}'})
        blocks = original.content_blocks if original else []
        return SystemMessage(content_blocks=[*blocks, {'type': 'text', 'text': text}])

    def model_middleware(self):
        """Supply current accounting on every model decision, including resumed calls."""
        @wrap_model_call
        async def report_budget(request, handler):
            self.check()
            response = await handler(request.override(system_message=self.model_system_message(request.system_message)))
            self.check()
            return response

        return report_budget


class AttemptUsage(BaseModel):
    """Persisted accounting for one caller-defined attempt scope."""

    model_config = ConfigDict(frozen=True)

    used: int = 0
    fingerprint: str | None = None
    reason: Literal['unchanged', 'limit_reached'] | None = None


class AttemptBudget:
    """Count failed attempts against caller-declared scopes and restore prior usage."""

    def __init__(self, limit: int, previous: dict[str, AttemptUsage]) -> None:
        self.limit = limit
        self.usage = dict(previous)

    def blocked(self, scope: str) -> bool:
        """Return whether a previously attempted scope is now exhausted."""
        usage = self.usage.get(scope)
        return bool(usage and usage.reason)

    def spend(self, scope: str, *, fingerprint: str | None = None) -> None:
        """Record an attempt, with optional early exhaustion for unchanged input."""
        prior = self.usage.get(scope, AttemptUsage())
        if prior.reason:
            return
        used = prior.used + 1
        reason = ('unchanged' if fingerprint and fingerprint == prior.fingerprint else
                  'limit_reached' if used >= self.limit else None)
        self.usage[scope] = AttemptUsage(used=used, fingerprint=fingerprint, reason=reason)

    def report(self, scope: str) -> dict:
        """Expose allowance and exhaustion without publishing private fingerprints."""
        usage = self.usage[scope]
        return {'limit': self.limit, 'used': usage.used,
                'remaining': 0 if usage.reason else self.limit - usage.used, 'reason': usage.reason}
