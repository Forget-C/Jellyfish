"""方案编辑权与方案内容分开更新。每次取得编辑权使用新的窗口凭据。"""
from time import time
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.orm.attributes import flag_modified

from app.core.tenant_access import TenantAsyncSession
from app.models.studio_projects import ShootingPlan
from app.schemas.studio.shooting_plans import PlanEditorRead, PlanEditorRequest

LEASE_SECONDS = 30


def new_editor(db: TenantAsyncSession, token: UUID) -> dict:
    """编辑权绑定当前主体。公开的版本号与私有窗口凭据独立。"""
    user = db.access.principal.user
    return dict(user=user.user_id, name=user.display_name, token=token.hex,
                version=uuid4().hex, until=time() + LEASE_SECONDS)


def _owns(db, editor, token):
    return bool(editor and token and editor['user'] == db.access.principal.user.user_id
                and editor['token'] == token.hex and editor['until'] > time())


def require_editor(db: TenantAsyncSession, plan: ShootingPlan, token: UUID) -> None:
    """调用方先锁章，编辑权过期或移交后不能凭相同内容修订继续提交。"""
    if not _owns(db, plan.editor, token):
        raise HTTPException(409, "方案编辑权已变化，请重新核对")


async def edit(db: TenantAsyncSession, chapter_id: str, plan_id: str, body: PlanEditorRequest) -> PlanEditorRead:
    """持章锁按所见版本移交。失效的续期和释放绝不能重新取得编辑权。"""
    plan = await db.get(ShootingPlan, (chapter_id, plan_id), with_for_update=True)
    if not plan:
        raise HTTPException(404, "找不到该拍摄方案")
    current = plan.editor if plan.editor and plan.editor['until'] > time() else None
    owned = _owns(db, current, body.edit_token)
    opening = body.action == 'open' and (not current or _owns(db, current, body.previous_token))
    taking = body.action == 'takeover' and current and body.expected and body.expected.hex == current['version']
    if owned and body.action == 'release':
        plan.editor = None
    elif owned:
        plan.editor = dict(current, until=time() + LEASE_SECONDS)
    elif opening or taking:
        plan.editor = new_editor(db, body.edit_token)
    else:
        return PlanEditorRead(version=current and current['version'], owner=current and current['name'], writable=False)
    # 续期、释放和接管均不改变内容修订和方案列表顺序。
    flag_modified(plan, "updated_at")
    await db.flush()
    return PlanEditorRead(version=plan.editor and plan.editor['version'], owner=plan.editor and plan.editor['name'],
                          writable=plan.editor is not None)
