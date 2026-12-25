"""可信入口解析的主体与数据访问层核实的目标之间的资源权限。"""

from abc import ABC, abstractmethod
from enum import Enum
from typing import Literal, Protocol, Self, get_args

from pydantic import BaseModel, Field, ValidationError, model_validator

from app.core.identity import Principal, SingleUserIdentityProvider

Action = Literal["read", "create", "update", "delete", "execute", "cancel"]


class PermissionResource(BaseModel, frozen=True, extra="forbid", revalidate_instances="always"):
    """只由业务通过真实父链构造。创建下级时传已有父级。"""

    kind: Literal["project", "story", "chapter", "draft", "task", "new_project", "asset_library"]
    tenant_id: str = Field(pattern=r"^\S+$")
    project_id: str | None = Field(default=None, pattern=r"^\S+$")
    resource_id: str | None = Field(default=None, pattern=r"^\S+$")

    @model_validator(mode="after")
    def check_target(self) -> Self:
        """已有对象必须指明真实项目。租户下的新建项目尚无对象标识。"""
        if self.kind in {"new_project", "asset_library"}:
            if self.resource_id or self.project_id:
                raise ValueError("租户级操作无需项目或对象编号")
        elif not self.resource_id or not self.project_id:
            raise ValueError("项目内资源缺少归属或标识")
        elif self.kind == "project" and self.resource_id != self.project_id:
            raise ValueError("项目标识不一致")
        return self


class PermissionPolicy(Protocol):
    """只决策资源权限，不授予编辑权、操作批准或额外预算。"""

    async def allows(self, principal: Principal, action: Action, resource: PermissionResource) -> bool:
        """明确拒绝返回 False，暂时无法核实抛出 PermissionUnavailable。"""


class PermissionUnavailable(Exception):
    """权限服务暂时不可用，不能当作允许或已撤权。"""


class ProjectAccess(Enum):
    """操作资格包含读取资格。"""

    NONE = "none"
    READ = "read"
    OPERATE = "operate"


class ProjectPermissionPolicy(ABC):
    """按项目授予资格。实际目标仍保留在策略接口，供需细分的实现使用。"""

    @abstractmethod
    async def access_for(self, principal: Principal, project_id: str | None) -> ProjectAccess:
        """按可信成员核实资格。项目为空时专指租户内创建项目的资格。"""

    async def allows(self, principal: Principal, action: Action, resource: PermissionResource) -> bool:
        """资源须来自可信查询，策略只能验证标识和范围的一致性。"""
        if not isinstance(principal, Principal) or not isinstance(resource, PermissionResource):
            return False
        try:
            target = PermissionResource.model_validate(resource)
        except ValidationError:
            return False
        if action not in get_args(Action) or principal.membership.tenant_id != target.tenant_id:
            return False
        if target.kind == "new_project" and action != "create":
            return False
        if target.kind == "asset_library":
            return principal.membership.is_tenant_admin and action in {"create", "execute", "cancel"}
        access = await self.access_for(principal, target.project_id)
        return access is ProjectAccess.OPERATE or (access is ProjectAccess.READ and action == "read")


class SingleUserPermissionPolicy(ProjectPermissionPolicy):
    """仅允许正式部署的唯一绑定在本租户内操作。"""

    async def allows(self, principal: Principal, action: Action, resource: PermissionResource) -> bool:
        """租户级操作不经过项目资格查询，也须核对唯一绑定。"""
        if isinstance(resource, PermissionResource) and resource.kind == "asset_library":
            if principal != await SingleUserIdentityProvider().current():
                return False
        return await super().allows(principal, action, resource)

    async def access_for(self, principal: Principal, project_id: str | None) -> ProjectAccess:
        """核对完整绑定，不信任单独的管理员标记。"""
        if principal == await SingleUserIdentityProvider().current():
            return ProjectAccess.OPERATE
        return ProjectAccess.NONE
