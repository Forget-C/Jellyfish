"""FastAPI 身份依赖，隔离环境可注入可信提供方。"""

from fastapi import Depends, HTTPException

from app.core.identity import (
    IdentityProvider, IdentityUnavailable, InvalidMembership, MissingIdentity,
    Principal, SingleUserIdentityProvider, UnknownUser,
)


def get_identity_provider() -> IdentityProvider:
    """在请求入口装配正式实现。"""
    return SingleUserIdentityProvider()


async def current_principal(provider: IdentityProvider = Depends(get_identity_provider)) -> Principal:
    """同一请求内复用已核实主体。"""
    try:
        return await provider.current()
    except MissingIdentity as exc:
        raise HTTPException(401, "缺少当前身份") from exc
    except UnknownUser as exc:
        raise HTTPException(401, "当前身份无效") from exc
    except InvalidMembership as exc:
        raise HTTPException(403, "当前成员资格无效") from exc
    except IdentityUnavailable as exc:
        raise HTTPException(503, "暂时无法核实身份") from exc
