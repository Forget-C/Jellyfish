"""分镜制作片段与编写方式的独立回环验收。"""
from tests.agent_validation.prompt_writing import prompt_writing
from tests.agent_validation.test_production_segments import production_segments
from tests.output_tracing import receiver, attributes  # pylint: disable=unused-import


def prompt_records(task, batches):
    spans = [s for b in batches for r in b.resource_spans for g in r.scope_spans for s in g.spans]
    root, = [s for s in spans if s.name == 'task.execute' and attributes([s], s.name)['task.id'] == task]
    return [attributes([s], s.name) for s in spans if s.trace_id == root.trace_id and s.name == 'storyboard.prompt']


def test_production(receiver):
    endpoint, batches = receiver
    task, writers, shot, cards, reviews, count = production_segments('looks', worker_env=endpoint)
    units = prompt_records(task, batches)
    assert {u['card.id'] for u in units} == set(shot['model_card_ids'])
    assert len(units) == count
    review, = reviews
    for index, writer in enumerate(writers):
        card = cards[writer['prompt_unit']['card_id']]
        observed, = [u for u in units if u['card.id'] == card['id']]
        assert observed['prompt.source'] == 'generated'
        assert observed['shot.card_id'] == shot['card_id']
        assert observed['segment.id'] == shot['segments'][index]['id']
        assert observed['segment.number'] == index + 1
        assert observed['production.model_id'] == card['model_id'] == 'cd' * 16
        assert observed['production.mode'] == 'subject_reference'
        assert observed['production.seconds'] == writer['config']['seconds'] == 5
        assert observed['production.references'] == len(writer['references'])
        assert observed['production.bindings'].split(',') == [b['id'] for b in card['input_bindings']]
        reviewed, = [p for p in review['video_prompts'] if p['card_id'] == card['id']]
        assert reviewed['prompt'] == card['prompt']


def test_writing(receiver):
    endpoint, batches = receiver
    card, count = prompt_writing(api_env=endpoint)
    spans = [s for b in batches for r in b.resource_spans for g in r.scope_spans for s in g.spans]
    tools = [attributes([s], s.name) for s in spans if s.name == 'tool.request']
    preview, = [t for t in tools if t['tool.name'] == 'preview_canvas_changes']
    assert [v.string_value for v in preview['canvas.prompt_candidates'].values] == [card]
    assert len([s for s in spans if s.name == 'model.invoke']) == count


def test_rewrite(receiver):
    endpoint, batches = receiver
    task, _, shot, _, _, count = production_segments('rewrite', worker_env=endpoint)
    units = prompt_records(task, batches)
    assert [u['card.id'] for u in units if u['prompt.source'] == 'reused'] == [shot['model_card_ids'][0]]
    assert sum(u['prompt.source'] == 'generated' for u in units) == count == 5
