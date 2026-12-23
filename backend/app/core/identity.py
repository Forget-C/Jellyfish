"""不可变用户及其当前租户成员身份。"""

from typing import Annotated, Protocol

from pydantic import BaseModel, Field

UserId = Annotated[str, Field(strict=True, min_length=1, max_length=64, pattern=r"^\S+$")]


class UserIdentity(BaseModel, frozen=True):
    """用户信息不包含跨租户的管理标志。"""

    user_id: UserId
    display_name: str = Field(pattern=r"\S")


class TenantMembership(BaseModel, frozen=True):
    """当前用户在单个租户的成员资格。"""

    tenant_id: str = Field(strict=True, pattern=r"^\S+$")
    is_tenant_admin: bool = Field(strict=True)


class Principal(BaseModel, frozen=True):
    """一次访问中已核实的用户及成员资格。"""

    user: UserIdentity
    membership: TenantMembership


class MissingIdentity(Exception):
    """当前入口缺少可信身份。"""


class IdentityUnavailable(Exception):
    """身份服务暂时无法核实。"""


class UnknownUser(Exception):
    """原用户无效。"""


class InvalidMembership(Exception):
    """原租户成员资格无效。"""


class IdentityProvider(Protocol):
    """仅从可信上下文或持久化的原绑定取得有效主体。"""

    async def current(self) -> Principal:
        """解析当前可信入口。"""

    async def resolve(self, *, tenant_id: str, user_id: UserId) -> Principal:
        """按原租户和用户恢复，不能自动更换成员。"""


class SingleUserIdentityProvider:
    """单用户部署唯一的代码绑定。"""

    async def current(self) -> Principal:
        """普通入口不接受身份参数。"""
        return Principal(
            user=UserIdentity(user_id="admin", display_name="Admin"),
            membership=TenantMembership(tenant_id="default", is_tenant_admin=True),
        )

    async def resolve(self, *, tenant_id: str, user_id: UserId) -> Principal:
        """仅承认唯一内置绑定。"""
        principal = await self.current()
        if principal.user.user_id != user_id:
            raise UnknownUser
        if principal.membership.tenant_id != tenant_id:
            raise InvalidMembership
        return principal
