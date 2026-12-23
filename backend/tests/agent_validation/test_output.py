import json

import pytest
from pydantic import ValidationError

from app.core.contracts.source_analysis import Reading

from .handover import candidate, inputs, validate


FULL = json.dumps(candidate(), ensure_ascii=False)


@pytest.mark.parametrize('body,finish,expected', [
    pytest.param(FULL, 'stop', ('正常结束', '可解析', '结构通过'), id='complete'),
    pytest.param('{"classifications":[]}', 'stop', ('正常结束', '可解析', 'classifications 为空'), id='empty_list'),
    pytest.param('{"classifications":42}', 'stop', ('正常结束', '可解析', 'classifications 类型错误'), id='wrong_type'),
    pytest.param('', 'stop', ('正常结束', '空响应', '结构未检'), id='empty'),
    pytest.param(FULL[:-2], None, ('结束未知', '不可解析', '结构未检'), id='invalid'),
    pytest.param(FULL[:-2], 'length', ('截断', '不可解析', '结构未检'), id='truncated'),
])
def test_output(body, finish, expected):
    print('无模型，无实际外发或章节写入证据。首次分析，无预置身份、成果或决定', inputs().raw_text)
    print('合成结束信息', finish, '原样响应', repr(body), '人工预期', expected)
    actual = inspect_output(body, finish)
    print('实际', actual)
    assert actual == expected


def inspect_output(body, finish):
    end = {'stop': '正常结束', None: '结束未知', 'length': '截断'}[finish]
    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        print('缺少完整 JSON，无法归属字段、核验关系或定位原文')
        return end, '不可解析' if body else '空响应', '结构未检'
    try:
        Reading.model_validate_json(body)
    except ValidationError as error:
        print('结构拒绝，无法定位原文', error)
        assert [item['loc'] for item in error.errors()] == [('classifications',)]
        issue = '为空' if data['classifications'] == [] else '类型错误'
        return end, '可解析', 'classifications ' + issue
    result = validate(inputs(), body)
    assert len(result.events) == 4
    print('定位通过，四个事件')
    return end, '可解析', '结构通过'
