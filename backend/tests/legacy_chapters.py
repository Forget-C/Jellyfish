"""仅用于隔离测试库，模拟历史功能上线前已保存的章节。"""
from app.models.studio_projects import Chapter


def legacy_chapters(project_id):
    """旧章有手工身份，但尚无自动整理的查证摘要。"""
    return [
        Chapter(id='legacy', project_id=project_id, index=90, title='旧渡口',
                raw_text='林渡走来，他坐下。', condensed_text='林渡落座。', summary='渡口旧事',
                source_explanations=[dict(id='note', excerpt='', kind='explanation', text='此处是回忆', source_version='')],
                understanding=dict(identities=[dict(id='lin', name='林渡', mentioned_only=False,
                                                   source='manual', start=0, end=2, excerpt='林渡')]),
                manual_decisions=[dict(reason='保留旧名', identity='lin')]),
        Chapter(id='legacy-analysis', project_id=project_id, index=91, title='旧雨夜',
                raw_text='林渡走来，他坐下。'),
    ]


def legacy_fact_record():
    """T28。仅供隔离库初始化，旧事实与可独立复用的人工身份共存。"""
    from app.models.studio_projects import ChapterHistory

    text = '林渡递出铜表。'
    span = dict(start=0, end=len(text), excerpt=text)
    decision = dict(action='确认当前判断', reason='旧版所属')
    relation = dict(span, code='所属', source='林渡', target='铜表', scope='开场', decision=decision)
    return ChapterHistory(chapter_id='legacy', content=dict(
        title='递表', raw_text=text, condensed_text='交表', source_explanations=[],
        understanding=dict(
            identities=[dict(id='lin', name='林渡', mentioned_only=False, source='manual',
                             start=0, end=2, excerpt='林渡')],
            relations=[relation, dict(span, code='owns', source='林渡', target='铜表', scope='现实')],
            events=[dict(span, action='递出', is_fact=True, participants=[dict(name='林渡', role='递交者')])]),
        manual_decisions=[dict(reason='保留旧名', identity='lin'),
                          dict(decision, kind='chapter_relation', evidence=[relation])]))
