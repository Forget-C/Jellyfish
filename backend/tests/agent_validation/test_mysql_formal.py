"""M-07，每个提交断点独占合成 MySQL 空库。"""
import os

import pytest

from tests.isolated_mysql import TARGET_ENV
from .controlled import CHAPTER, wait_for
from .shooting_baseline import DIRECTING, stream_provider
from .storyboard_receipts import storyboard_workload
from .test_shooting_batch import data
from .test_workbench_storyboard import SOURCE, reply

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


@pytest.mark.parametrize('timing', ['before', 'after'])
def test_first_save(timing):
    with storyboard_workload(reply, mysql=True, provider_handler=stream_provider) as (client, _, receipts, launch):
        def get(path):
            return data(client.get(path))

        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
        scene = data(client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'],
            span=dict(start=0, end=len(SOURCE)))))
        tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
        command = dict(request_id='interactive', name='店内分镜', text_model_id='model',
                       pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)
        accepted = data(client.post(tasks, json=command))
        detail = tasks + '/' + accepted['task_id']
        canvas = '/api/v1/studio/generation-canvases/' + accepted['canvas_id'] + '?project_id=project'
        initial = get(canvas)
        worker = launch(interrupt='formal-save-' + timing)
        assert worker.wait(timeout=40) == (81 if timing == 'before' else 82)
        saved = get(canvas)
        print(accepted['task_id'], saved['revision'], get(detail)['status'], len(receipts))
        assert saved['revision'] == initial['revision'] + (timing == 'after')
        assert len(receipts) == 2
        if timing == 'before':
            assert get(detail)['status'] != 'succeeded'
        assert data(client.post(tasks, json=command))['task_id'] == accepted['task_id']
        worker = launch()
        wait_for(worker, lambda: get(detail)['status'] in ('failed', 'succeeded'))
        assert get(detail)['status'] == 'succeeded', get(detail)['error']
        final = get(canvas)
        assert final['revision'] == initial['revision'] + 1
        application = dict(expected_revision=initial['revision'], overwrite_card_ids=[])
        original = data(client.post(detail + '/receipt', json=application))
        assert original == data(client.post(detail + '/apply', json=application))
        assert original['document'] == final['document'] and original['revision'] == final['revision']
        document = final['document']
        assert document['storyboard']['task_id'] == accepted['task_id']
        shot, = document['storyboard']['shots']
        source = document['fixed_source']['card_id']
        assert document['storyboard']['origins'][shot['card_id']]['sources'][0]['card_id'] == source
        assert get(canvas) == final and len(receipts) == 2


@pytest.mark.parametrize('timing', ['before', 'after'])
def test_organization(timing):
    from .test_organization_apply import run_organization
    run_organization(cancel=False, timing=timing, edit=False)


@pytest.mark.parametrize('timing', ['before', 'after'])
def test_changed(timing):
    from .test_organization_apply import run_organization
    run_organization(cancel=False, timing=timing)


@pytest.mark.parametrize('timing', ['before', 'after'])
def test_repair(timing):
    from .test_chapter_storyboard import backfill
    backfill('repair', timing)


def delivery_api():
    """在真实交付回执落库前后单次中断请求，不替换服务或事务。"""
    from sqlalchemy import event
    from sqlalchemy.orm import Session
    from app.main import app
    from app.models.generation_canvas import CanvasSaveReceipt
    from app.services.chapters.canvases import DELIVERY_RECEIPT

    armed = True

    @event.listens_for(Session, 'after_flush')
    def flushed(session, _context):
        nonlocal armed
        if armed and any(isinstance(row, CanvasSaveReceipt) and row.request_id == DELIVERY_RECEIPT
                         for row in session.new):
            armed = False
            if os.environ['INTERRUPT_DELIVERY'] == 'before':
                raise RuntimeError('interrupted before delivery commit')
            session.info['interrupt_response'] = True

    @event.listens_for(Session, 'after_commit')
    def committed(session):
        if not session.in_nested_transaction() and session.info.pop('interrupt_response', False):
            raise RuntimeError('interrupted after delivery commit')

    return app


@pytest.mark.parametrize('timing', ['before', 'after'])
def test_delivery(timing):
    from .test_chapter_storyboard import selected_storyboards
    selected_storyboards(None, timing)
