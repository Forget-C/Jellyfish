"""F722。每路独立起步；策略只改变分组，不改变专业提议规则。"""
import pytest

from . import test_shooting_factory as factory
from . import test_shooting_night as night
from . import test_shooting_recovery as recovery
from .test_shooting_recovery import chapter


@pytest.mark.parametrize('route', ['combined', 'split', 'adaptive'])
def test_dawn(route):
    factory.factory(route)


@pytest.mark.parametrize('route', ['combined', 'split', 'adaptive'])
def test_night(route):
    night.factory_night(route)


@pytest.mark.parametrize('route', ['combined', 'split', 'adaptive'])
@pytest.mark.parametrize('scenario', [
    recovery.test_partial, recovery.test_manual_exception_during_generation,
    recovery.test_reference_and_suggestion, recovery.test_capability,
    pytest.param(lambda trial: recovery.test_coordination_stops(trial, True), id='repeat'),
    pytest.param(lambda trial: recovery.test_coordination_stops(trial, False), id='excluded'),
])
def test_obstacle(chapter, route, scenario):
    client, worker, receipts, basis, replies = chapter
    start = len(receipts)
    replies.queue = []
    trial = recovery.Case(client, worker, receipts, basis, replies.queue, route)
    scenario(trial)
    assert len(receipts) == start + trial.total
    assert replies.paths == ['/v1/chat/completions'] * len(receipts) and not replies.queue
