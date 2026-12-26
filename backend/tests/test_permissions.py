"""业务授权契约只给出资源资格，不能替代操作本身的约束。"""

import pytest

from app.api.identity import get_identity_provider
from app.core.identity import Principal, TenantMembership, UserIdentity


def member(tenant, user, admin=False):
    return Principal(
        user=UserIdentity(user_id=user, display_name=user),
        membership=TenantMembership(tenant_id=tenant, is_tenant_admin=admin),
    )


async def test_builtin_policy_accepts_only_its_own_binding():
    from app.api.permissions import get_permission_policy
    from app.core.permissions import PermissionResource

    policy = get_permission_policy()
    admin = await get_identity_provider().current()
    chapter = PermissionResource(kind="chapter", tenant_id="default", project_id="p", resource_id="c")
    assert await policy.allows(admin, "read", chapter)
    assert not await policy.allows(admin, "grant", chapter)
    assert not await policy.allows(member("default", "invented", True), "read", chapter)
    assert not await policy.allows(None, "read", chapter)
    assert not await policy.allows(admin, "read", {"tenant_id": "default"})


async def test_resource_shape_and_creation():
    from app.api.permissions import get_permission_policy
    from app.core.permissions import PermissionResource

    admin = await get_identity_provider().current()
    policy = get_permission_policy()
    for fields in [
        dict(kind="chapter", resource_id="c"),
        dict(kind="chapter", project_id="p"),
        dict(kind="project", resource_id="q", project_id="p"),
        dict(kind="project", resource_id=" ", project_id=" "),
        dict(kind="story", resource_id="s", project_id="p", body="fake"),
        dict(kind="new_project", project_id="p"),
        dict(kind="system"),
    ]:
        with pytest.raises(ValueError):
            PermissionResource(tenant_id="default", **fields)
    new = PermissionResource(kind="new_project", tenant_id="default")
    assert await policy.allows(admin, "create", new)
    assert not await policy.allows(admin, "update", new)
    parent = PermissionResource(kind="project", resource_id="p", project_id="p", tenant_id="default")
    assert await policy.allows(admin, "create", parent)


async def test_controlled_membership_and_project_access():
    from app.core.permissions import (
        PermissionResource, PermissionUnavailable, ProjectAccess, ProjectPermissionPolicy,
    )

    admin_a = member("A", "same", True)
    reader_b = member("B", "same")
    admin_b = member("B", "owner", True)
    reader = member("A", "reader")
    editor = member("A", "editor")
    denied = member("A", "guest")

    class Controlled(ProjectPermissionPolicy):
        async def access_for(self, principal, project_id):
            if project_id == "offline":
                raise PermissionUnavailable
            if principal in (admin_a, admin_b):
                return ProjectAccess.OPERATE
            if project_id == "p":
                if principal in (reader, reader_b):
                    return ProjectAccess.READ
                if principal == editor:
                    return ProjectAccess.OPERATE
            return ProjectAccess.NONE

    policy = Controlled()
    for kind in ("project", "story", "chapter", "draft", "task"):
        target = PermissionResource(kind=kind, tenant_id="A", resource_id="p", project_id="p")
        for action in ("read", "create", "update", "delete", "execute", "cancel"):
            for principal in (admin_a, editor):
                assert await policy.allows(principal, action, target)
            for principal in (admin_b, reader_b, denied, member("A", "reader", True), None):
                assert not await policy.allows(principal, action, target)
            assert await policy.allows(reader, action, target) is (action == "read")

    other = PermissionResource(kind="chapter", tenant_id="B", project_id="p", resource_id="c")
    assert not await policy.allows(admin_a, "read", other)
    assert await policy.allows(admin_b, "update", other)
    assert await policy.allows(reader_b, "read", other)
    assert not await policy.allows(reader_b, "update", other)
    assert not await policy.allows(admin_b, "unknown", other)
    new = PermissionResource(kind="new_project", tenant_id="A")
    assert not await policy.allows(editor, "create", new)
    offline = PermissionResource(kind="chapter", tenant_id="A", project_id="offline", resource_id="c")
    with pytest.raises(PermissionUnavailable):
        await policy.allows(reader, "read", offline)


async def test_library_generation_binds_the_actual_tenant_admin():
    from app.api.permissions import get_permission_policy
    from app.core.permissions import PermissionResource

    policy = get_permission_policy()
    admin = await get_identity_provider().current()
    library = PermissionResource(kind="asset_library", tenant_id="default")
    with pytest.raises(ValueError):
        PermissionResource(kind="asset_library", tenant_id="default", project_id="p")
    for action in ("create", "execute"):
        assert await policy.allows(admin, action, library)
        assert not await policy.allows(member("default", "invented", True), action, library)
        assert not await policy.allows(member("another", "admin", True), action, library)
