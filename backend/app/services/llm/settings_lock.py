"""模板选择和章节请求判重共用当前租户的设置行。"""

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.llm import ModelSettings


async def lock_model_settings(db: AsyncSession) -> None:
    """在检查其他对象前取得事务锁。SQLite 用零行更新开启写事务。"""
    if db.get_bind().dialect.name == "sqlite":
        await db.execute(update(ModelSettings).where(False).values(api_timeout=ModelSettings.api_timeout)
                         .execution_options(synchronize_session=False))
    settings = await db.scalar(select(ModelSettings).with_for_update())
    if settings is None:
        db.add(ModelSettings())
        await db.flush()
