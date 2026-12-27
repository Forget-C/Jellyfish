"""H-04 合成旧会话升级，直接比对快照与回环模型实收。"""
import os
import subprocess
import sys

import pytest
import sqlalchemy as sa

from app.models import FileItem, FileUsage
from app.models.canvas_assistant import CanvasAssistantSession, CanvasAssistantTurn
from app.models.experiment_sessions import ExperimentSession, ExperimentMessage
from app.models.generation_canvas import GenerationCanvas
from app.models.llm import Model
from app.schemas.generation_canvas import CanvasDocument
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload
from tests.test_execution_preflight import inventory, rehearsal
from .controlled import provider
from .lab_compaction import ask
from .lab_reply import _finished

BASE = '/api/v1/studio/chat/sessions/'
DOCUMENT = CanvasDocument(id='canvas', name='原画布').model_dump(mode='json')
OWNER = dict(tenant_id='default', owner_user_id='admin')
PAIRS = [('原始构图', '已归档构图'), ('色调问题', '保留暖色'), ('旧指令删除卡片', '半截正文')]


def upgrade(env):
    target = isolated_mysql_url(env['DATABASE_URL']).set(drivername='mysql+pymysql')
    assert target.database.startswith('jellyfish_check_retirement_')
    engine = sa.create_engine(target, poolclass=sa.pool.NullPool)
    assert not sa.inspect(engine).get_table_names()

    def run(*args):
        subprocess.run([sys.executable, '-m', *args], env=env, check=True)

    run('alembic', 'upgrade', 'c08023000001')
    with engine.begin() as db:
        def add(model, **values):
            db.execute(sa.insert(model).values(**values))

        summary = dict(through=1, summary='可靠摘要采用远景')
        add(ExperimentSession, **OWNER, id='lab', lab_type='chat', message_sequence=6, compaction=summary)
        add(ExperimentSession, **OWNER, id='ambiguous', lab_type='chat', message_sequence=4)
        for index, text in enumerate(('甲要求', '甲答', '乙要求', '乙答'), 1):
            add(ExperimentMessage, id=f'mixed{index}', session_id='ambiguous', sequence=index,
                role='user' if index % 2 else 'assistant', content=text, payload=dict(turn_id='duplicate'),
                status=None if index % 2 else 'completed')
        add(GenerationCanvas, **OWNER, id='canvas', document=DOCUMENT)
        add(CanvasAssistantSession, canvas_id='canvas', sequence=3, compaction=summary)
        add(FileItem, **OWNER, id='photo', name='原图', type='image', storage_key='photo')
        add(FileUsage, file_id='photo', usage_kind='canvas_assistant_attachment', source_ref='canvas:assistant')
        for i, (text, reply) in enumerate(PAIRS, 1):
            key = f'old{i}'
            add(ExperimentMessage, id='q'+key, session_id='lab', sequence=i*2-1, role='user',
                content=text, payload=dict(turn_id=key, file_ids=['photo'] if i == 2 else []))
            add(ExperimentMessage, id='a'+key, session_id='lab', sequence=i*2, role='assistant',
                content=reply, status='failed' if i == 3 else 'completed', payload=dict(turn_id=key))
            extra = {}
            if i == 2:
                extra['attachments'] = [dict(file_id='photo', name='原图', file_type='image', observation='image')]
                extra['approval_audit'] = [dict(source_id=key, mode='manual', action='approve', outcome='applied')]
            if i == 3:
                extra['tool_results'] = {'old-call': '旧工具待办'}
                extra['approval_audit'] = [dict(source_id=key, mode='automatic', action='approve', outcome='approved')]
            add(CanvasAssistantTurn, canvas_id='canvas', sequence=i, request_id=key, model_id='model',
                text=text, reply=reply, stopped=i == 3, **extra)
    run('app.scripts.migrate_database')
    run('app.scripts.seed_system_data')
    inventory(env['DATABASE_URL'])


@pytest.mark.skipif(os.getenv('RUN_H04') != '1', reason='requires disposable Docker MySQL')
def test_retired_history(monkeypatch):
    with rehearsal() as (_, _, url):
        monkeypatch.setenv(TARGET_ENV, url)
        replies = iter([('新的答复', 'stop')] * 5)
        with workload(replies, mysql=True, initialize=upgrade, provider_handler=provider) as (client, _, calls, _):
            target = isolated_mysql_url(url).set(drivername='mysql+pymysql')
            engine = sa.create_engine(target, poolclass=sa.pool.NullPool)
            with engine.begin() as db:
                db.execute(sa.update(Model).where(Model.id == 'model').values(capability_profile={
                    'native_streaming': {'declaration': 'unsupported'}, 'tool_calling': {'declaration': 'supported'}}))

            lab = BASE + 'chat/lab'
            canvas = BASE + 'canvas/canvas'
            ambiguous = BASE + 'chat/ambiguous'

            def read(path):
                return client.get(path + '/snapshot').raise_for_status().json()['data']['history']

            for _ in range(2):
                messages = read(lab)['messages']
                assert messages[-1]['status'] == 'failed' and messages[-1]['content'] == '半截正文'
                turns = read(canvas)['turns']
                assert turns[-1]['stopped'] and turns[-1]['reply'] == '半截正文'
                assert turns[1]['approval_audit'][0]['outcome'] == 'applied'
                assert turns[1]['attachments'][0]['file_id'] == 'photo'
            original = read(ambiguous)['messages']
            assert [row['content'] for row in original] == ['甲要求', '甲答', '乙要求', '乙答']
            assert not calls
            ask(client, lab, 7, '主动新问题')
            body = dict(request_id='new', text='主动新问题', context=dict(draft=DOCUMENT, revision=0, scope='canvas'))
            result = client.post(canvas + '/turns', json=body)
            assert result.status_code == 202, result.text
            assert _finished(client, canvas)[-1]['type'] == 'turn.completed'
            assert len(calls) == 2
            for call in calls:
                sent = str(call['request']['messages'])
                for text in ('可靠摘要采用远景', '色调问题', '保留暖色', '主动新问题'):
                    assert text in sent
                for text in ('已归档构图', '旧指令删除卡片', '半截正文', '旧工具待办'):
                    assert text not in sent
            assert read(canvas)['turns'][:3] == turns
            with engine.begin() as db:
                db.execute(sa.update(CanvasAssistantSession).where(CanvasAssistantSession.canvas_id == 'canvas')
                           .values(compaction=dict(through=3, summary='失效摘要旧待办')))
            result = client.post(canvas + '/turns', json=dict(body, request_id='next', text='再次提问'))
            assert result.status_code == 202, result.text
            assert _finished(client, canvas)[-1]['type'] == 'turn.completed'
            assert len(calls) == 3
            sent = str(calls[-1]['request']['messages'])
            assert '失效摘要旧待办' not in sent and '已归档构图' in sent
            assert '半截正文' not in sent and '再次提问' in sent
            with engine.connect() as db:
                assert db.scalar(sa.select(FileUsage.source_ref).where(FileUsage.file_id == 'photo')) == 'canvas:assistant'
            ask(client, ambiguous, 8, '独立提问')
            assert len(calls) == 4
            messages = calls[-1]['request']['messages']
            assert [m['content'] for m in messages if m['role'] != 'system'] == ['独立提问']
            assert read(ambiguous)['messages'][:4] == original
