"""Decode grouped check replies while keeping valid observations independent."""
import json
from collections import Counter

from pydantic import BaseModel, ValidationError


def parse_group_reply[Answer: BaseModel](content: object, model: type[Answer], item_ids) -> list[Answer]:
    """Accept each unique, valid requested row. An invalid sibling has no verdict."""
    if not isinstance(content, str):
        return []
    try:
        envelope = json.loads(content)
    except (ValueError, RecursionError):
        return []
    if not isinstance(envelope, dict) or envelope.keys() != {'results'} or not isinstance(envelope['results'], list):
        return []
    rows = [row for row in envelope['results']
            if isinstance(row, dict) and isinstance(row.get('item_id'), str) and row['item_id'] in item_ids]
    counts = Counter(row['item_id'] for row in rows)
    answers = []
    for row in rows:
        if counts[row['item_id']] == 1:
            try:
                answers.append(model.model_validate(row))
            except ValidationError:
                continue
    return answers


def parse_product_reply(content, model, requirements):
    """专业审看只报告有依据的风险，不能授予合格或不合格结论。"""
    answers = parse_group_reply(content, model, requirements)
    for answer in answers:
        if requirements[answer.item_id].get('quality_review'):
            if answer.outcome == 'nonconforming':
                answer.outcome = 'risk'
            elif answer.outcome == 'conforming':
                answer.outcome = 'indeterminate'
                answer.message = '本次审看未指出具体风险，不能作为合格判定。'
    return answers
