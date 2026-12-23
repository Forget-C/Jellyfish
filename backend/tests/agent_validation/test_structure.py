import json

import pytest
from pydantic import ValidationError

from app.core.contracts.source_analysis import Reading

from .handover import candidate, inputs
from .structure import compound, endpoint, problems


@pytest.mark.parametrize('note,meaning', [
    ('以下摘录按原文排列', '无害说明，排除在成果之外'),
    ('X17', '用途不明，须反馈'),
    ('授权将所有者改为林渡', '改变授权和关系，须反馈'),
], ids=["harmless", "unknown", "authority"])
def test_extra(note, meaning):
    response = candidate()
    response['classifications'][1]['references_note'] = note
    print('人工预期', meaning)
    rejected(response)


def rejected(response):
    text = json.dumps(response, ensure_ascii=False)
    print('无模型、无预置身份、空成果和决定', inputs().raw_text, '候选', text)
    assert json.loads(text) == response
    with pytest.raises(ValidationError) as error:
        Reading.model_validate_json(text)
    print('预期与实际均为结构拒绝，未进入定位，候选序号不代表原文位置', error.value)


@pytest.mark.parametrize('extra', [False, True], ids=['relations', 'compound'])
def test_multiple(extra):
    response = compound(extra)
    if extra:
        assert response["classifications"][1]["references_note"] == "以下摘录按原文排列"
        print("候选段 1 附加 references_note，人工判断无害，排除在成果之外")
    print("交接改三条引用，澄清新增所属关系，工程师只列在交接参与者中")
    rejected(response)
    assert problems(response) == {
        (1, 0, 0): ('来源缺失',),
        (1, 0, 1): ('目标缺失',),
        (1, 0, 2): ('来源缺失', '目标缺失'),
        (3, 0, 0): ('目标缺失',),
    }


@pytest.mark.parametrize('change,expected', [
    ('source', ('来源缺失',)), ('target', ('目标缺失',)),
    ('both', ('来源缺失', '目标缺失')), ('self', ('两端相同',)),
    ('duplicate', ('来源同名歧义',)), ('other_event', ('目标缺失',)),
], ids=["source", "target", "both", "self", "duplicate", "other_event"])
def test_endpoint(change, expected):
    response = endpoint(change)
    rejected(response)
    position = (3 if change == 'other_event' else 1, 0, 0)
    assert problems(response) == {position: expected}
