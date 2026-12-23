"""T01、T06 的受控提供方响应。上游身份与两处工程师的合并通过公开操作另行准备。"""
from .handover import candidate


def story_candidate():
    body = candidate()
    event = body['classifications'][1]['events'][0]
    event['participants'] = [
        dict(ref='lin', name='林渡', role='递交者', kind='person'),
        dict(ref='jiu', name='阿旧', role='接收方', kind='person'),
        dict(ref='item', name='眼镜', role='被递交物', kind='object'),
        dict(ref='eng', name='工程师', role='仅被谈论', kind='person'),
    ]
    event['relations'] = [dict(subject='eng', kind='owns', target='item', status='成立')]
    return body


def missing_links():
    """按历史统计合成 13 个事件的 15 条缺端关系。"""
    data = story_candidate()
    row = data["classifications"][1]
    row["references_note"] = "以下摘录按原文排列"
    row["events"] = [story_candidate()["classifications"][1]["events"][0] for _ in range(13)]
    for i, event in enumerate(row["events"]):
        links = event["relations"]
        links[0]["target"] = "missing"
        if i < 9:
            links[0]["subject"] = "absent"
        if i >= 11:
            links.append(dict(subject="lin", kind="holds", target="missing", status="结束"))
    return data
