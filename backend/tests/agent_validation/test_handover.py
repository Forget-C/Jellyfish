import json

import pytest

from .handover import candidate, inputs, validate


@pytest.mark.parametrize('preset', [False, True], ids=['first', 'preset'])
def test_handover(preset):
    basis = inputs(preset)
    assert [i['name'] for i in basis.identities] == (['工程师', '林渡', '眼镜', '阿旧'] if preset else [])
    print('无模型，空成果与决定，预置身份', basis.identities, '原文', basis.raw_text, flush=True)
    result = validate(basis, json.dumps(candidate(), ensure_ascii=False))
    print('契约通过，未运行任务或验证身份发现、模型语义与写回')
    assert_handover(basis, result.events)


def assert_handover(basis, events):
    for event in events:
        print(event.model_dump())
        assert event.excerpt == basis.raw_text[event.start:event.end]
    assert [(e.start, e.end, e.action, e.is_fact) for e in events] == [
        (0, 8, '工程师在车间外', True),
        (8, 22, '林渡递眼镜给阿旧', True),
        (22, 34, '阿旧误认所有者', True),
        (34, 46, '林渡澄清眼镜属于工程师', True),
    ]
    _, transfer, mistake, clarification = events
    assert [(p.role, p.name) for p in transfer.participants] == [
        ('递交者', '林渡'), ('接收者', '阿旧'), ('物品', '眼镜'), ('所有者', '工程师')]
    assert [(r.subject, r.kind, r.target, r.status) for r in transfer.relations] == [
        ('林渡', '持有', '眼镜', '结束'), ('阿旧', '持有', '眼镜', '成立'), ('眼镜', '所属', '工程师', '成立')]
    assert [(b.character, b.belief) for b in mistake.beliefs] == [('阿旧', '眼镜属于林渡')]
    assert not mistake.relations
    assert clarification.audience == '林渡澄清眼镜属于工程师。'


def test_wrong_owner():
    basis = inputs()
    print('无模型，空成果与决定，无预置身份，仅改变所属目标', flush=True)
    response = candidate()
    response['classifications'][1]['events'][0]['relations'][2]['target'] = '林渡'
    result = validate(basis, json.dumps(response, ensure_ascii=False))
    transfer = result.events[1]
    owner = transfer.relations[2]
    print('契约通过，人工预期眼镜所属工程师，实际', owner, transfer.excerpt, '未验证任务、模型与写回')
    assert (owner.subject, owner.kind, owner.target, owner.status) == ('眼镜', '所属', '林渡', '成立')
    assert transfer.excerpt == '林渡把工程师的眼镜递给阿旧。'


@pytest.mark.parametrize('mode', ['ref', 'kind', 'owns', 'holds', 'keeps'])
def test_candidate_fields_rejected_by_ordinary_analysis(mode):
    from app.services.directing.errors import DirectingOutputError
    from app.services.chapters.event_review import EventReview
    from .story_handover import story_candidate

    basis = inputs(True)
    body = candidate()
    event = body['classifications'][1]['events'][0]
    if mode in ('ref', 'kind'):
        event['participants'][0][mode] = '林渡' if mode == 'ref' else 'person'
    else:
        event['relations'][0]['kind'] = mode
    with pytest.raises(DirectingOutputError):
        validate(basis, json.dumps(body))
    assert EventReview(basis, story_candidate()).report().complete
