"""生成画布真实页面的隔离 HTTP 后端。"""
import asyncio
import os
from pathlib import Path
import uvicorn
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from app.core.db import Base
from app.dependencies import get_db
from app.main import app
from app.models.llm import Model, ModelSettings, Provider
from app.models.studio import Project

from tests.isolated_mysql import isolated_mysql_url, require_separate_mysql_database

if mysql_target := os.environ.get('CANVAS_ASSISTANT_MYSQL_URL'):
    target = isolated_mysql_url(mysql_target)
    require_separate_mysql_database(target)
    engine = create_async_engine(target, isolation_level='READ COMMITTED')
else:
    engine = create_async_engine('sqlite+aiosqlite:///' + os.environ['CANVAS_BROWSER_DATABASE'])
sessions = async_sessionmaker(engine, expire_on_commit=False)


async def database():
    """与生产依赖一致，允许选帧服务先提交、再读取或更新画布。"""
    async with sessions() as db:
        try:
            yield db
            await db.commit()
        except Exception:
            await db.rollback()
            raise


async def prepare():
    """仅在隔离测试库准备两个空项目。"""
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async with sessions.begin() as db:
        db.add(Project(tenant_id='default', id='canvas-project', name='独立画布项目', style='真人都市'))
        db.add(Project(tenant_id='default', id='other-project', name='其他项目', style='真人都市'))
        if provider_url := os.environ.get('CANVAS_BROWSER_ASSISTANT_PROVIDER'):
            db.add(Provider(tenant_id='default', id='browser-assistant-provider', provider_key='openai', name='画布助手测试',
                            base_url=provider_url, api_key='browser-test-key'))
            await db.flush()
            db.add(Model(id='browser-assistant-model', name='browser-assistant-model', category='text',
                         provider_id='browser-assistant-provider',
                         capability_profile={'tool_calling': True, 'tool_results': False,
                                             'image_inputs': bool(os.environ.get('CANVAS_BROWSER_MEDIA_STORAGE'))}))
            db.add(Model(id='browser-tool-model', name='browser-tool-model', category='text',
                         provider_id='browser-assistant-provider',
                         capability_profile={'tool_calling': {'declaration': 'supported'}}))
            db.add(Model(id='original-video-generator', name='sora-2', category='video',
                         provider_id='browser-assistant-provider'))
            if os.environ.get('CANVAS_BROWSER_ASSISTANT_REVIEW'):
                db.add(Provider(tenant_id='default', id='browser-review-provider', provider_key='aliyun_bailian', name='审看测试',
                                base_url=provider_url, api_key='browser-test-key'))
                await db.flush()
                db.add(Model(id='browser-review-model', name='qwen3.8-omni-flash', category='text',
                             provider_id='browser-review-provider', capability_profile={
                                 field: {'declaration': 'supported'} for field in
                                 ('video_inputs', 'audio_inputs', 'tool_calling')
                             }))
            await db.flush()
            db.add(ModelSettings(id=1, tenant_id='default', default_text_model_id='browser-assistant-model'))
    await engine.dispose()


def configure_media_storage():
    "Share an isolated on-disk object fixture across API and real Worker processes."
    if os.environ.get('CANVAS_BROWSER_MEDIA_STORAGE'):
        from hashlib import sha256
        from botocore.exceptions import ClientError
        from app.core import storage
        media_dir = Path(os.environ['CANVAS_BROWSER_MEDIA_STORAGE'])
        media_dir.mkdir(parents=True, exist_ok=True)
        def file_path(key):
            return media_dir / sha256(key.encode()).hexdigest()
        async def upload_file(*, key, data, **kwargs):
            """只替换外部对象存储 I/O，保留真实文件路由及服务。"""
            path = file_path(key)
            path.write_bytes(data.read())
            path.with_suffix('.mime').write_text(kwargs.get('content_type') or 'application/octet-stream')
        async def download_file(*, key, max_bytes=None):
            with file_path(key).open('rb') as stream:
                return stream.read(max_bytes)
        async def get_file_info(*, key):
            path = file_path(key)
            if not path.is_file():
                raise ClientError({'Error': {'Code': 'NoSuchKey'}}, 'HeadObject')
            return storage.StoredFileInfo(
                key=key, url='unused', size=path.stat().st_size,
                content_type=path.with_suffix('.mime').read_text(),
            )
        storage.upload_file = upload_file
        storage.download_file = download_file
        storage.get_file_info = get_file_info


def configure_approval_gate(filename):
    """Pause real execution after the approval has committed in the browser fixture."""
    from app.services.generation_canvas import assistant_versioned_approval

    gate = Path(filename)
    execute = assistant_versioned_approval.execute_assistant_edit_request

    async def execute_when_released(*args):
        async with asyncio.timeout(20):
            while gate.exists():
                await asyncio.sleep(.05)
        return await execute(*args)

    assistant_versioned_approval.execute_assistant_edit_request = execute_when_released


if __name__ == '__main__':
    if os.environ.get('CANVAS_ASSISTANT_BUDGET_ONLY'):
        from app.services.generation_canvas import assistant, assistant_checkpoint
        assistant.MODEL_DEADLINE_SECONDS = 5
        assistant.TURN_LEASE_SECONDS = 1
        assistant_checkpoint.LEASE_HEARTBEAT_SECONDS = .1
    configure_media_storage()
    if approval_gate := os.environ.get('CANVAS_BROWSER_APPROVAL_GATE'):
        configure_approval_gate(approval_gate)
    asyncio.run(prepare())
    app.dependency_overrides[get_db] = database
    # A proxied canvas event stream can outlive the browser during test teardown.
    uvicorn.run(app, host='127.0.0.1', port=int(os.environ.get('CANVAS_BROWSER_PORT', '8271')),
                timeout_graceful_shutdown=5)
