"""在业务事务内绑定提交标识、发起人和原始输入。"""
from hashlib import sha256
import json

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.tenant_access import request_initiator
from app.models.studio_assets import PersonReceipt


async def claim_person_request(db, key, *inputs):
    """调用方先核权。唯一键仲裁跨目标竞争，失败时随业务操作一起回滚。"""
    user = request_initiator(db)
    digest = sha256(json.dumps([user, key, *inputs], sort_keys=True).encode()).hexdigest()
    query = select(PersonReceipt).where(PersonReceipt.request_id == key).with_for_update()
    receipt = await db.scalar(query)
    if receipt is None:
        receipt = PersonReceipt(request_id=key, fingerprint=digest)
        # SQLite 默认在首次 DML 前没有外层事务，释放首个保存点会提前提交。
        if db.get_bind().dialect.name == "sqlite":
            db.add(receipt)
            await db.flush()
            return receipt, False
        try:
            async with db.begin_nested():
                db.add(receipt)
                await db.flush()
            return receipt, False
        except IntegrityError:
            receipt = await db.scalar(query)
            if receipt is None:
                raise
    if receipt.fingerprint != digest:
        raise HTTPException(409, "该提交标识已用于其他内容")
    return receipt, True
