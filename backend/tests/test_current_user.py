"""当前用户的公开接口不得信任客户端身份参数。"""
import pytest


def test_default_user_is_server_bound(client):
    response = client.get("/api/v1/users/me?tenant_id=other&user_id=other")
    assert response.status_code == 200
    assert response.json()["data"] == {
        "user_id": "admin", "tenant_id": "default",
        "display_name": "Admin", "is_tenant_admin": True,
    }
    assert response.headers["cache-control"] == "no-store"


async def test_resolve_requires_exact_original_pair():
    from app.core.identity import SingleUserIdentityProvider, UnknownUser, InvalidMembership

    provider = SingleUserIdentityProvider()
    assert await provider.resolve(tenant_id="default", user_id="admin") == await provider.current()
    with pytest.raises(UnknownUser):
        await provider.resolve(tenant_id="default", user_id="other")
    with pytest.raises(InvalidMembership):
        await provider.resolve(tenant_id="other", user_id="admin")


@pytest.mark.parametrize("user_id", ["", " ", "a\tb", "a" * 65, None, 1])
def test_invalid_user_id(user_id):
    from app.core.identity import UserIdentity

    with pytest.raises(ValueError):
        UserIdentity(user_id=user_id, display_name="Member")


@pytest.mark.parametrize(("error", "status"), [
    ("MissingIdentity", 401), ("UnknownUser", 401), ("InvalidMembership", 403),
    ("IdentityUnavailable", 503),
])
def test_identity_failure_cannot_grant_admin(error, status):
    from fastapi.testclient import TestClient
    from app.api.identity import get_identity_provider
    from app.core import identity
    from app.main import create_app

    class Unverified:
        async def current(self):
            raise getattr(identity, error)

    app = create_app()
    app.dependency_overrides[get_identity_provider] = Unverified
    response = TestClient(app, raise_server_exceptions=False).get("/api/v1/users/me")
    assert response.status_code == status
    assert response.json()["data"] is None
