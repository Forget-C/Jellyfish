"""隔离浏览器联验的可信主体和项目权限装配。仅在本机临时库和桶上启动。

复验 fileMedia.mysql.mjs 前，准备无 .env 的独立工作树、后端依赖、前端依赖、
Playwright Chromium 和支持 libvpx 的 FFmpeg。下列命令使用空闲回环端口，
从仓库根目录运行，各进程继承同一组变量。用完后仅停止本次启动的进程和容器。

    export SYNTH_GRANTS="$(mktemp -d /tmp/t03.XXXXXX)/grants.json"
    echo '{}' > "$SYNTH_GRANTS"
    export DATABASE_URL=mysql+aiomysql://synth:synth@127.0.0.1:33203/synth
    export S3_ENDPOINT_URL=http://127.0.0.1:39203 S3_REGION_NAME=us-east-1
    export S3_ACCESS_KEY_ID=synthuser S3_SECRET_ACCESS_KEY=synthpass S3_BUCKET_NAME=synth-files
    export VITE_BACKEND_URL=http://127.0.0.1:51203 CORS_ORIGINS=http://127.0.0.1:41203 MCP_ENABLED=false
    docker run --rm -d -p 127.0.0.1:33203:3306 -e MYSQL_ROOT_PASSWORD=synthroot -e MYSQL_USER=synth -e MYSQL_PASSWORD=synth -e MYSQL_DATABASE=synth mysql:8.0.39
    docker run --rm -d -p 127.0.0.1:39203:9000 -e MINIO_ROOT_USER=synthuser -e MINIO_ROOT_PASSWORD=synthpass cgr.dev/chainguard/minio:latest server /data
    # 待两个临时容器就绪后执行迁移与建桶
    (cd backend && uv run python -m app.scripts.migrate_database && uv run python init_storage.py)
    (cd backend && uv run uvicorn tests.support.file_media_access:browser_app --factory --host 127.0.0.1 --port 51203) &
    pnpm --dir front exec vite --host 127.0.0.1 --port 41203 --strictPort &
    # 确认本次两个进程已成功监听
    S12A_FRONT="$CORS_ORIGINS" S12A_API="$VITE_BACKEND_URL" node front/tests/fileMedia.mysql.mjs

其他公开 API 联验可复用 browser_app。X-Synth-Tenant 默认 default，另有 other。
X-Synth-User 默认 admin，普通成员为 reader 或 operator。授权文件按租户、成员、
项目 ID 嵌套映射到 read、operate 或 none。缺省无权，用同目录原子替换切换授权。
可选的顶层 tenant_admins 按租户列出临时管理员，供撤权前后使用同一主体。
"""

import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import Request

from app.api.identity import get_identity_provider
from app.api.permissions import get_permission_policy
from app.config import settings
from app.core.identity import InvalidMembership, Principal, TenantMembership, UserIdentity
from app.core.permissions import ProjectAccess, ProjectPermissionPolicy
from app.main import create_app


class BrowserIdentity:
    """测试客户端只可在预置的两个租户与三种身份之间切换。"""

    def __init__(self, request: Request):
        self.tenant = request.headers.get("X-Synth-Tenant", "default")
        self.user = request.headers.get("X-Synth-User", "admin")

    async def current(self):
        return await self.resolve(tenant_id=self.tenant, user_id=self.user)

    async def resolve(self, *, tenant_id, user_id):
        if tenant_id not in ("default", "other") or user_id not in ("admin", "reader", "operator"):
            raise InvalidMembership
        grants = json.loads(Path(os.environ["SYNTH_GRANTS"]).read_text(encoding="utf-8"))
        admins = grants.get("tenant_admins", {}).get(tenant_id, [])
        return Principal(
            user=UserIdentity(user_id=user_id, display_name=user_id.title()),
            membership=TenantMembership(tenant_id=tenant_id, is_tenant_admin=user_id == "admin" or user_id in admins),
        )


class BrowserPolicy(ProjectPermissionPolicy):
    """每次按隔离目录中的最新授权配置决策，业务数据仍由正式接口读写。"""

    def __init__(self, path: Path):
        self.path = path

    async def access_for(self, principal, project_id):
        if principal.membership.is_tenant_admin:
            return ProjectAccess.OPERATE
        grants = json.loads(self.path.read_text(encoding="utf-8"))
        projects = grants.get(principal.membership.tenant_id, {}).get(principal.user.user_id, {})
        return ProjectAccess(projects.get(project_id or "", "none"))


def browser_app():
    """只在显式设置临时授权文件的本机 MySQL、MinIO 联验中替换身份依赖。"""
    db = urlsplit(settings.database_url)
    storage = urlsplit(settings.s3_endpoint_url or "")
    path = Path(os.environ["SYNTH_GRANTS"])
    if not (db.scheme == "mysql+aiomysql" and db.hostname == storage.hostname == "127.0.0.1"
            and db.path == "/synth" and settings.s3_bucket_name == "synth-files" and path.is_file()
            and not settings.mcp_enabled):
        raise RuntimeError("必须使用隔离测试库和本地测试桶")
    app = create_app()
    policy = BrowserPolicy(path)
    app.dependency_overrides[get_identity_provider] = BrowserIdentity
    app.dependency_overrides[get_permission_policy] = lambda: policy
    return app
