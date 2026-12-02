"""正式入口只保留场次生产；旧镜头旁路不能重新提交或修改采用。"""
import re

import pytest
from pydantic import ValidationError
from app.core.contracts.generation import GenerationTarget
from app.main import app
from app.services.task_service import TASK_KINDS


@pytest.mark.parametrize(('method', 'relative_path'), [
    ('GET', '/video-models/{model_id}/reference-capabilities'),
    ('GET', '/sequences/{sequence_id}'),
    ('POST', '/sequences/{sequence_id}/sources/resolve'),
    ('POST', '/sequences/{sequence_id}/revisions'),
    ('POST', '/sequences/{sequence_id}/revisions/{revision_id}/confirm'),
    ('POST', '/sequences/{sequence_id}/design'),
    ('POST', '/sequences/{sequence_id}/design/apply'),
    ('POST', '/sequences/{sequence_id}/compile'),
    ('POST', '/sequences/{sequence_id}/prompts/{prompt_id}/review'),
    ('POST', '/sequences/{sequence_id}/review/apply'),
    ('POST', '/sequences/{sequence_id}/shoot'),
    ('PUT', '/sequences/{sequence_id}/takes/{take_id}'),
    ('GET', '/sequences/{sequence_id}/takes/{take_id}/media'),
    ('GET', '/sequences/{sequence_id}/takes/{take_id}/thumbnail'),
    ('POST', '/sequences/{sequence_id}/reviews/{review_id}/resolve'),
    ('GET', '/tasks/{task_id}'),
    ('GET', '/styles'),
    ('POST', '/styles'),
    ('POST', '/styles/{revision_id}/confirm'),
    ('POST', '/sequences/{sequence_id}/images'),
    ('GET', '/assets'),
    ('POST', '/sequences/{sequence_id}/assets'),
    ('POST', '/sequences/{sequence_id}/takes/{take_id}/frame'),
    ('POST', '/sequences/{sequence_id}/batches/prepare'),
    ('GET', '/sequences/{sequence_id}/batches'),
    ('POST', '/sequences/{sequence_id}/batches/{batch_id}/submit'),
    ('POST', '/sequences/{sequence_id}/regroup'),
    ('GET', '/sequences/{sequence_id}/continuity'),
    ('POST', '/sequences/{sequence_id}/cut-frames'),
    ('POST', '/sequences/{sequence_id}/seam-reviews'),
    ('GET', '/sequences/{sequence_id}/feedback'),
    ('POST', '/sequences/{sequence_id}/feedback'),
    ('POST', '/sequences/{sequence_id}/feedback/{revision_id}/confirm'),
    ('GET', '/sequences/{sequence_id}/ledger'),
    ('POST', '/sequences/{sequence_id}/knowledge/{revision_id}/style'),
    ('POST', '/sequences/{sequence_id}/repairs/{revision_id}/plan'),
    ('POST', '/sequences/{sequence_id}/review-revisions'),
    ('POST', '/sequences/{sequence_id}/review-revisions/apply'),
    ('GET', '/sequences/{sequence_id}/review-revisions/fields'),
    ('POST', '/sequences/{sequence_id}/review-revisions/preview'),
])
def test_legacy_production_operations_are_unrouted(client, method, relative_path):
    """ADR 0025 退役公开契约，原地址无法读取或写入固定生产记录。"""
    path = '/api/v1/studio/projects/{project_id}/directing' + relative_path
    assert method.lower() not in app.openapi()['paths'].get(path, {})
    url = re.sub(r'\{[^}]+\}', 'retired', path)
    assert client.request(method, url, follow_redirects=False).status_code == 404


@pytest.mark.parametrize('path', [
    '/api/v1/studio/shots', '/api/v1/studio/shot-details',
    '/api/v1/studio/shot-dialog-lines', '/api/v1/studio/shot-frame-images',
    '/api/v1/studio/shot-character-links', '/api/v1/studio/shot-links/actor',
    '/api/v1/script-processing/merge-entities', '/api/v1/script-processing/analyze-variants',
    '/api/v1/studio/generation-tasks/shots/old/video',
    '/api/v1/studio/generation-tasks/shots/old/frames/first',
    '/api/v1/studio/generation-prompts/shots/old/video/render',
    '/api/v1/studio/generation-prompts/shots/old/frames/first/render',
    '/api/v1/script-processing/divide', '/api/v1/script-processing/divide-async',
    '/api/v1/script-processing/extract', '/api/v1/script-processing/extract-async',
    '/api/v1/script-processing/check-consistency', '/api/v1/script-processing/optimize-script',
    '/api/v1/script-processing/simplify-script', '/api/v1/script-processing/analyze-character-portrait',
    '/api/v1/script-processing/analyze-prop-info', '/api/v1/script-processing/analyze-scene-info',
    '/api/v1/script-processing/analyze-costume-info',
])
def test_retired_routes_cannot_mutate(client, path):
    """真实路由匹配拒绝旧地址，测试不会连接数据库或模型。"""
    assert client.post(path, json={}).status_code == 404


@pytest.mark.parametrize('kind', ['shot_video', 'shot_frame_slot', 'shot_detail'])
def test_retired_targets_rejected(kind):
    """移除提交目标，避免未来 Binder 意外恢复镜头旁路。"""
    with pytest.raises(ValidationError):
        GenerationTarget(kind=kind, entity_id='old')


def test_public_contract_and_task_registry_keep_new_flow():
    """新场次、资产和实验室接口仍在，旧拆镜任务不可再创建。"""
    paths = app.openapi()['paths']
    assert not any('/shots' in path or '/shot-details' in path for path in paths)
    assert any('/directing/' in path or '/sequences/' in path for path in paths)
    assert 'post' in paths['/api/v1/studio/chat/sessions/{kind}/{session_id}/turns']
    assert not any('/generation-tasks/labs/' in path for path in paths)
    assert any('/generation-prompts/assets/' in path for path in paths)
    assert not {'script_divide', 'script_extract', 'script_merge', 'script_variant'} & TASK_KINDS


@pytest.mark.parametrize('operation', ['divide', 'extract', 'merge-entities', 'analyze-variants'])
def test_retired_text_operations_rejected(client, operation):
    """图片槽位的公开任务入口拒绝旧文本操作请求。"""
    response = client.post('/api/v1/studio/generation-tasks/actors/retired/slots/1/tasks', json={
        'execution_prompt': '旧流程',
        'operation_input': {'kind': 'script_operation', 'operation': operation, 'source_text': '旧流程'},
    })
    assert response.status_code == 422
    assert response.json()['data'] is None


def test_all_one_shot_creation_paths_are_retired(client):
    """同一生产路由实例拒绝 ADR 0028 的全部旧创建请求。"""
    script = '/api/v1/script-processing'
    chapter = '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}'
    scene = chapter + '/sequences/{sequence_id}'
    old_paths = [
        *(script + '/' + suffix + '-async' for suffix in (
            'check-consistency', 'optimize-script', 'simplify-script', 'analyze-character-portrait',
            'analyze-scene-info', 'analyze-prop-info', 'analyze-costume-info',
        )),
        chapter + '/analyze', chapter + '/shooting-checks',
        scene + '/objects/extractions', scene + '/canvases/{canvas_id}/continuity-check',
    ]
    paths = client.get('/openapi.json').json()['paths']
    assert not [path for path in old_paths if 'post' in paths.get(path, {})]
    responses = {path: client.post(re.sub(r'\{[^}]+\}', 'retired', path), json={}, follow_redirects=False).status_code
                 for path in old_paths}
    assert all(status in {404, 405} for status in responses.values()), responses
    assert 'get' in paths[chapter + '/shooting-checks']
    assert 'get' in paths[scene + '/canvases/{canvas_id}/continuity-check']
    assert 'get' in paths[scene + '/objects/extractions/{task_id}/candidate']
