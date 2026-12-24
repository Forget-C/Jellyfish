"""章节候选的 JSON 读取规则。"""
import json


def parse_candidate(text):
    """同一层出现重复字段时无法确定适用的限定，禁止按字段顺序择一。"""
    return json.loads(text, object_pairs_hook=_unique_fields)


def _unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError('重复字段')
    return fields
