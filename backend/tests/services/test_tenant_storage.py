"""在专属测试桶内验证真实存储契约，禁止连接非本机存储。"""

import os
from io import BytesIO
from urllib.parse import urlsplit
from uuid import uuid4

import pytest

from app.config import settings
from app.core.identity import TenantMembership
from app.core.storage import storage_backend
from app.core.tenant_storage import TenantStorageBackend
from app.core.contracts.storage import StorageFailure, StoredFileMissing

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


@pytest.fixture
def bucket(monkeypatch):
    if os.environ.get("JELLYFISH_TEST_STORAGE") != "1" or urlsplit(
        settings.s3_endpoint_url or ""
    ).hostname not in {"127.0.0.1", "localhost", "::1"}:
        pytest.skip("Requires an isolated local S3 test bucket")
    monkeypatch.setattr(settings, "s3_base_path", f"validation/{uuid4().hex}")
    return storage_backend


def scoped(bucket, tenant):
    return TenantStorageBackend(bucket, TenantMembership(tenant_id=tenant, is_tenant_admin=False))


@pytest.mark.parametrize("directory", ["files", "generated", "previews", "cache", "temporary"])
async def test_same_key_separate_objects(bucket, directory):
    a, b = scoped(bucket, "A"), scoped(bucket, "B")
    key = f"{directory}/sample"
    try:
        await a.upload_file(key=key, data=b"same")
        with pytest.raises(StoredFileMissing):
            await b.download_file(key=key)
        await b.upload_file(key=key, data=b"same")
        assert a.get_file_url(key) != b.get_file_url(key)
        assert (await b.get_file_info(key=key)).key == key
        await b.delete_file(key=key)
        target = BytesIO()
        await a.copy_file_to(key=key, target=target)
        assert target.getvalue() == b"same"
        assert await a.download_file(key=key, max_bytes=2) == b"sa"
    finally:
        for backend in (a, b):
            await backend.delete_file(key=key)


@pytest.mark.parametrize("directory", ["files", "generated", "previews"])
async def test_old_locations_and_logical_pages(bucket, directory):
    default, other = scoped(bucket, "default"), scoped(bucket, "../default")
    prefix = f"{directory}/"
    key = prefix + "a"
    try:
        await bucket.upload_file(key=key, data=b"old")
        assert await default.download_file(key=key) == b"old"
        with pytest.raises(StoredFileMissing):
            await other.download_file(key=key)
        await other.upload_file(key=key, data=b"other")
        await default.upload_file(key=prefix + "b", data=b"new")
        page, cursor = await default.list_files_page(prefix=prefix, limit=1)
        assert [item.key for item in page] == [key] and cursor
        page, end = await default.list_files_page(prefix=prefix, cursor=cursor)
        assert [item.key for item in page] == [prefix + "b"] and end is None
        page, end = await other.list_files_page(prefix=prefix)
        assert [item.key for item in page] == [key] and end is None
        assert await bucket.download_file(key=key) == b"old"
    finally:
        await bucket.delete_file(key=key)
        await other.delete_file(key=key)
        await default.delete_file(key=prefix + "b")


@pytest.mark.parametrize("key", [
    "", "/", "/files/a", "files", "files/", "files//a", "files/../generated/a",
    "files/./a", "files/%2e%2e/a", "files/..\\a", "files/a?x", "files/a#x",
    "files/a\x00", "files-sibling/a", "provider-references/v1/sha256/a", "tenants/41/files/a",
])
async def test_unsafe_keys_never_resolve(key):
    for tenant in ("default", "A"):
        with pytest.raises(StorageFailure):
            scoped(storage_backend, tenant).get_file_url(key)


async def test_maintenance_cannot_scan_unknown_directories(bucket):
    default = scoped(bucket, "default")
    for prefix in ("", "/", "files-neighbor/", "files/../", "unregistered/", "tenants/"):
        with pytest.raises(StorageFailure):
            await default.list_files_page(prefix=prefix)
    key = "files-neighbor/sample"
    try:
        await bucket.upload_file(key=key, data=b"protected")
        with pytest.raises(StorageFailure):
            await default.delete_file(key=key)
        assert await bucket.download_file(key=key) == b"protected"
    finally:
        await bucket.delete_file(key=key)


async def test_delivery_uses_only_dedicated_prefix(bucket):
    def delivery(tenant):
        membership = TenantMembership(tenant_id=tenant, is_tenant_admin=False)
        return TenantStorageBackend(bucket, membership, delivery=True)

    default, other = delivery("default"), delivery("B")
    key = f"provider-references/v1/sha256/aa/{'a' * 64}.mp4"
    try:
        await bucket.upload_file(key=key, data=b"old")
        assert await default.download_file(key=key) == b"old"
        with pytest.raises(StoredFileMissing):
            await other.download_file(key=key)
        await other.upload_file(key=key, data=b"old")
        assert default.get_file_url(key) != other.get_file_url(key)
        for prefix in ("files/", "provider-references/", "provider-references/v1/sha256-x/"):
            with pytest.raises(StorageFailure):
                await default.list_files_page(prefix=prefix)
    finally:
        await bucket.delete_file(key=key)
        await other.delete_file(key=key)
