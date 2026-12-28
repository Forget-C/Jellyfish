"""独立验收现有章的事实、特征和大纲交付。"""
import json

import pytest

from tests.agent_validation import test_fact_batches as batches
from tests.agent_validation import test_outline as outline
from tests.chapter_scope_tracing import received
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import
from tests.simplification_baseline import BACKEND


@pytest.fixture
def exports(receiver, monkeypatch):  # pylint: disable=redefined-outer-name
    assert not (BACKEND / '.env').exists()
    endpoint, records = receiver
    workload = batches.workload

    def observed(*args, worker_env, **kwargs):
        return workload(*args, api_env=endpoint, worker_env=worker_env | endpoint, **kwargs)

    monkeypatch.setattr(batches, 'workload', observed)
    return records


def test_feature_context(exports):
    outline.test_outline_preserves_feature_context()
    spans = received(exports)
    job, = [s for s in spans if s.name == 'task.execute'
            and attributes([s], s.name).get('outline.delivery') == 'pending']
    model = attributes([s for s in spans if s.trace_id == job.trace_id], 'model.invoke')
    assert 'content' not in json.loads(model['input.value'])[-1]
    data = attributes([job], job.name)
    assert [v.int_value for v in data['outline.features'].values] == [0]
    assert [v.int_value for v in data['outline.events'].values] == [0]


def test_independent_item(exports):
    outline.test_outline_update(linked=False)
    saves = [attributes([s], s.name) for s in received(exports) if s.name.startswith('PATCH ')]
    selected, = [data for data in saves if 'outline.adopt' in data]
    assert [v.int_value for v in selected['outline.adopt'].values] == [2]
    assert selected['outline.summary_formal']
