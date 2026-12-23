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
