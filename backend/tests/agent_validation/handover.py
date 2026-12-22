"""每次新建合成输入和受控候选，不读取已有章节。"""
from types import SimpleNamespace

from app.core.contracts.source_analysis import AnalysisInput
from app.services.chapters.analysis import validate_reading
from app.services.chapters.source_lookup import SourceLookup


def inputs(preset=False):
    anchors = [('工程师', 0), ('林渡', 8), ('眼镜', 15), ('阿旧', 19)]
    identities = [dict(id=f'person-{start}', name=name, excerpt=name, start=start, end=start + len(name))
                  for name, start in anchors] if preset else []
    return AnalysisInput(
        raw_text='工程师在车间外。林渡把工程师的眼镜递给阿旧。阿旧误以为眼镜属于林渡。林渡澄清眼镜属于工程师。',
        identities=identities, classifications=[], explanations=[], decisions=[])


def validate(basis, text):
    return validate_reading(SimpleNamespace(text=text), SourceLookup(basis), basis, 0, len(basis.raw_text))


def passage(excerpt, action, **details):
    event = dict(action=action, nature='实际发生', story_time='现在', layer='现实', audience=excerpt, **details)
    return dict(excerpt=excerpt, category='剧情正文', events=[event])


def candidate():
    return dict(classifications=[
        passage('工程师在车间外。', '工程师在车间外'),
        passage('林渡把工程师的眼镜递给阿旧。', '林渡递眼镜给阿旧',
                participants=[dict(role='递交者', name='林渡'), dict(role='接收者', name='阿旧'),
                              dict(role='物品', name='眼镜'), dict(role='所有者', name='工程师')],
                relations=[dict(subject='林渡', kind='持有', target='眼镜', status='结束'),
                           dict(subject='阿旧', kind='持有', target='眼镜', status='成立'),
                           dict(subject='眼镜', kind='所属', target='工程师', status='成立')]),
        passage('阿旧误以为眼镜属于林渡。', '阿旧误认所有者', beliefs=[dict(character='阿旧', belief='眼镜属于林渡')]),
        passage('林渡澄清眼镜属于工程师。', '林渡澄清眼镜属于工程师'),
    ])
