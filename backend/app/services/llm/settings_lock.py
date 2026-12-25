"""模板选择和章节请求判重共用当前租户的设置行。"""

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.llm import ModelSettings


async def ensure_model_settings(db: AsyncSession, *, lock: bool = False) -> ModelSettings:
    """只回滚并发首建的唯一键冲突，设置和其余业务仍由调用者统一提交。"""
    query = select(ModelSettings)
    if not lock:
        current = await db.scalar(query)
        if current is not None:
            return current
    sqlite = db.get_bind().dialect.name == "sqlite"
    if sqlite:
        # 在 SAVEPOINT 前开启真正的写事务，避免释放保存点时提前提交。
        await db.execute(update(ModelSettings).where(False).values(api_timeout=ModelSettings.api_timeout)
                         .execution_options(synchronize_session=False))
    if lock:
        query = query.with_for_update()
    if sqlite or lock:
        current = await db.scalar(query)
        if current is not None:
            return current
    try:
        async with db.begin_nested():
            current = ModelSettings()
            db.add(current)
            await db.flush()
    except IntegrityError as exc:
        if "uq_model_settings_tenant" not in str(exc.orig):
            raise
        current = await db.scalar(query)
        if current is None:
            raise
    return current


async def lock_model_settings(db: AsyncSession) -> None:
    """在检查其他对象前取得本租户的事务锁。"""
    await ensure_model_settings(db, lock=True)
