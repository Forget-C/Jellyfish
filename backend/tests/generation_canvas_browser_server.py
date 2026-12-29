"""生成画布真实页面的隔离 HTTP 后端。"""
import asyncio
import os
from pathlib import Path
import uvicorn
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool
from app.core.db import Base
from app.dependencies import get_db
from app.main import app
from app.models.llm import Model, ModelSettings, Provider
from app.models.studio import Project

from tests.isolated_mysql import isolated_mysql_url, require_separate_mysql_database

if os.environ.get('CANVAS_ASSISTANT_CONTINUATION_ONLY') or os.environ.get('CANVAS_ASSISTANT_PARAMETER_ONLY', '').startswith('partial'):
    from datetime import datetime, timedelta
    from app.services.chat import execution_budget
    from app.services.generation_canvas import assistant_checkpoint

    clock = Path(os.environ['CANVAS_BROWSER_DATABASE']).with_name('elapsed')

    def elapsed():
        return int(clock.read_text()) if clock.exists() else 0

    class LeaseClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.now(tz) + timedelta(seconds=elapsed())

    assistant_checkpoint.datetime = LeaseClock
    execution_budget.monotonic = elapsed

# 页面切换会取消旧 SSE 连接，不让 SQLite 回收中的连接被其他轮次复用。
location_test = os.environ.get('CANVAS_ASSISTANT_LOCATION_ONLY')
if mysql_target := os.environ.get('CANVAS_ASSISTANT_MYSQL_URL'):
    target = isolated_mysql_url(mysql_target)
    require_separate_mysql_database(target)
    engine = create_async_engine(target, isolation_level='READ COMMITTED')
else:
    engine = create_async_engine('sqlite+aiosqlite:///' + os.environ['CANVAS_BROWSER_DATABASE'],
                             **({'poolclass': NullPool} if location_test or os.environ.get('CANVAS_ASSISTANT_REFRESH_ONLY') else {}))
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
            # 非 ASCII 请求头使真实 HTTP 客户端在预占后、本地构建请求时失败。
            unsent = os.environ.get('CANVAS_ASSISTANT_DISPATCH_ONLY') == 'unsent'
            db.add(Provider(tenant_id='default', id='browser-assistant-provider', provider_key='openai', name='画布助手测试',
                            base_url=provider_url, api_key='未发' if unsent else 'browser-test-key'))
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
            db.add(ModelSettings(id=1, tenant_id='default', default_text_model_id='browser-assistant-model',
                                 default_video_model_id='original-video-generator'
                                 if os.environ.get('CANVAS_ASSISTANT_VIDEO_COMPLETION') else None))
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


def configure_location_identities():
    """仅定位专项在隔离进程中提供两个额外身份。"""
    from fastapi import Header
    from app.api.identity import get_identity_provider
    from app.api.permissions import get_permission_policy
    from app.core.identity import Principal, SingleUserIdentityProvider, TenantMembership, UserIdentity
    from app.core.permissions import ProjectAccess, SingleUserPermissionPolicy

    class LocationIdentity(SingleUserIdentityProvider):
        def __init__(self, subject: str = Header('', alias='X-Canvas-Test-Subject')):
            self.subject = subject

        async def current(self):
            if self.subject not in ('denied', 'foreign'):
                return await super().current()
            foreign = self.subject == 'foreign'
            return Principal(user=UserIdentity(user_id=self.subject, display_name=self.subject),
                             membership=TenantMembership(tenant_id='other' if foreign else 'default',
                                                         is_tenant_admin=foreign))

    class LocationPermissions(SingleUserPermissionPolicy):
        async def access_for(self, principal, project_id):
            if principal.membership.tenant_id == 'other' and project_id is None:
                return ProjectAccess.OPERATE
            return await super().access_for(principal, project_id)

    app.dependency_overrides[get_identity_provider] = LocationIdentity
    app.dependency_overrides[get_permission_policy] = LocationPermissions


if __name__ == '__main__':
    if location_test:
        configure_location_identities()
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
