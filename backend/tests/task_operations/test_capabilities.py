"""B-03、B-04：调用、返回、资源和提供方互不推导。"""

from collections.abc import AsyncIterator, Iterator
from dataclasses import replace
from inspect import isawaitable

import pytest
from pydantic import BaseModel

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry
from tests.task_operations.evidence import rejected


class Source(BaseModel):
    text: str


def measure(data: Source) -> int:
    return len(data.text)


LOCAL = OperationDefinition("measure", 1, Source, measure)
PAYLOAD: dict[str, object] = {"text": "星光"}


@pytest.mark.asyncio
async def test_async_once_stays_local() -> None:
    async def count(data: Source) -> int:
        return measure(data)

    operation = replace(LOCAL, execute=count, call_mode="async")
    registry = OperationRegistry([operation])
    assert registry.lookup("measure", 1).provider_mode == "direct"
    assert operation.return_mode == "once"
    result = registry.invoke("measure", 1, PAYLOAD)
    assert isawaitable(result)
    assert await result == 2


def test_stream_reuses_local_capability_without_background_acceptance() -> None:
    def increments(data: Source) -> Iterator[int]:
        for char in data.text:
            yield measure(Source(text=char))

    stream = replace(LOCAL, execute=increments, return_mode="incremental")
    result = OperationRegistry([stream]).invoke("measure", 1, PAYLOAD)
    assert isinstance(result, Iterator)
    assert list(result) == [1, 1]
    assert measure(Source(text="星光")) == OperationRegistry([LOCAL]).invoke("measure", 1, PAYLOAD) == 2


def test_resources_do_not_change_invocation() -> None:
    reserved = replace(LOCAL, resources=frozenset({"local"}))
    registry = OperationRegistry([reserved])
    assert registry.lookup("measure", 1).resources == {"local"}
    assert LOCAL.resources == frozenset()
    assert registry.invoke("measure", 1, PAYLOAD) == measure(Source(text="星光")) == 2


def test_remote_capabilities_are_explicit_and_never_fall_back_to_submit() -> None:
    submitted: list[str] = []
    with rejected(ValueError, match="missing_action: measure@1 query"):
        replace(LOCAL, provider_mode="remote", actions={"submit": submitted.append},
                required_actions=frozenset({"query"}))
    remote = replace(LOCAL, provider_mode="remote", actions={"submit": submitted.append},
                     required_actions=frozenset({"submit"}))
    operation = OperationRegistry([remote]).lookup("measure", 1)
    with rejected(ValueError, match="unsupported_action: query"):
        operation.require_action("query")("original")
    assert submitted == []
    operation.require_action("submit")("original")
    assert submitted == ["original"]


@pytest.mark.parametrize("field", ["call_mode", "return_mode", "provider_mode", "actions"])
def test_invalid_declaration_cannot_be_assembled(field: str) -> None:
    invalid = {"other": measure} if field == "actions" else "other"
    with rejected(ValueError, match=f"invalid_{field}: measure@1"):
        replace(LOCAL, **{field: invalid})


def test_action_requires_reference_argument():
    for required in (frozenset(), frozenset({"query"})):
        with rejected(ValueError, match="invalid_action: measure@1 query"):
            OperationRegistry([replace(LOCAL, actions={"query": lambda: None},
                                       required_actions=required)])


@pytest.mark.asyncio
async def test_stream_matches_call_mode():
    async def stream(data: Source):
        yield data.text

    operation = replace(LOCAL, execute=stream, return_mode="incremental")
    with rejected(ValueError, match="invalid_output"):
        OperationRegistry([operation]).invoke("measure", 1, PAYLOAD)
    asynchronous = replace(operation, call_mode="async")
    result = OperationRegistry([asynchronous]).invoke("measure", 1, PAYLOAD)
    assert isinstance(result, AsyncIterator)
    assert [chunk async for chunk in result] == ["星光"]
