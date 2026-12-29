"""按同一条 JSON 记录核对引用，供文件和资产查询共用。"""

import json

from sqlalchemy import exists, func, literal, select


def saved_reference_matches(db, model, match, *, column=None):
    """在同一参考条目内匹配所有字段，供保护检查和位置查询共用。"""
    if column is None:
        column = model.references
    if db.get_bind().dialect.name == "sqlite":
        entries = func.json_each(column).table_valued("value")
        contains = exists(select(literal(1)).select_from(entries).where(*(
            func.json_extract(entries.c.value, "$." + key) == value for key, value in match.items()
        )).correlate(model))
    else:
        contains = func.json_contains(column, json.dumps(match))
    return contains
