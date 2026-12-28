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


def test_formal_summary(exports):
    outline.test_outline(None)
    spans = received(exports)
    pending = [attributes([s], s.name) for s in spans if s.name == 'task.execute'
               and attributes([s], s.name).get('outline.delivery') == 'pending']
    assert len(pending) == 2
    for data in pending:
        assert data['chapter.scope'] == 'outline'
        assert [v.int_value for v in data['outline.questions'].values] == [0]
    saves = [attributes([s], s.name) for s in spans if s.name.startswith('PATCH ')]
    assert any(s['outline.summary_formal'] and 'outline.adopt' not in s for s in saves)
    assert any(not s['outline.summary_formal'] for s in saves)
    selected, = [data for data in saves if 'outline.adopt' in data]
    assert [v.int_value for v in selected['outline.adopt'].values] == [0]
    assert selected['http.response.status_code'] == 200 and selected['outline.summary_formal']


def test_unresolved_relation(exports):
    from tests.agent_validation.test_review_delivery import test_review_delivery

    test_review_delivery('missing')
    jobs = [attributes([s], s.name) for s in received(exports) if s.name == 'task.execute']
    facts, = [job for job in jobs if job.get('chapter.scope') == 'story_facts']
    assert facts['facts.goal'] == 'incomplete' and facts['output.adoption'] == 'applied'
    review, = [job for job in jobs if job.get('chapter.scope') == 'outline']
    assert review['outline.relations_count'] == 0
    assert [v.int_value for v in review['outline.events'].values] == [0]
    assert [v.int_value for v in review['outline.questions'].values] == [3]
    assert 'outline.delivery' not in review
