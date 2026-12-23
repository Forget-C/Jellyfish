"""请求入口独立装配资源权限策略。"""

from app.core.permissions import PermissionPolicy, SingleUserPermissionPolicy


def get_permission_policy() -> PermissionPolicy:
    """受控环境可以单独替换策略。"""
    return SingleUserPermissionPolicy()
