import pytest

from app.core.contracts.source_analysis import LocatedEvent

from .controlled import analyze
from .handover import candidate, inputs
from .test_handover import assert_handover


@pytest.mark.parametrize('preset', [False, True], ids=['first', 'preset'])
def test_formal(preset):
    basis = inputs(preset)
    with analyze(basis, candidate(), merge_owner=preset) as run:
        assert bool(run.before['manual_decisions']) == preset
        assert run.result['status'] == 'succeeded'
        assert not (run.before['understanding'] or {}).get('analyzed')
        assert run.result['result']['applied']
        assert run.result['result']['events'] == run.after['understanding']['events']
        assert run.after['understanding_unsaved']
        assert run.after['understanding']['analyzed']
        assert_handover(basis, [LocatedEvent.model_validate(event)
                                for event in run.after['understanding']['events']])
