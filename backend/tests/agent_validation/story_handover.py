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
