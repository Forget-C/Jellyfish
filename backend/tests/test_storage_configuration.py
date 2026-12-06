"""对象存储连接配置测试。"""

from urllib.parse import parse_qs, urlsplit

import pytest

from app.config import settings
from app.core import storage
from app.core.contracts.storage import StorageFailure
from app.core.storage import _resolve_s3_addressing_style


def test_local_s3_endpoint_uses_path_addressing(monkeypatch) -> None:
    """本地 MinIO 不依赖 bucket 子域名，自动模式应使用 path 寻址。"""
    monkeypatch.setattr(settings, "s3_addressing_style", "auto")
    monkeypatch.setattr(settings, "s3_endpoint_url", "http://127.0.0.1:9000")

    assert _resolve_s3_addressing_style() == "path"


def test_explicit_s3_addressing_style_overrides_auto_detection(monkeypatch) -> None:
    """供应商已知寻址要求时，显式配置必须优先于 endpoint 推断。"""
    monkeypatch.setattr(settings, "s3_addressing_style", "virtual")
    monkeypatch.setattr(settings, "s3_endpoint_url", "http://127.0.0.1:9000")

    assert _resolve_s3_addressing_style() == "virtual"


@pytest.fixture
def signed_bucket(monkeypatch):
    monkeypatch.setattr(settings, "s3_bucket_name", "originals")
    monkeypatch.setattr(settings, "s3_endpoint_url", "https://s3.example.com")
    monkeypatch.setattr(settings, "s3_region_name", "us-east-1")
    monkeypatch.setattr(settings, "s3_access_key_id", "access")
    monkeypatch.setattr(settings, "s3_secret_access_key", "secret")
    monkeypatch.setattr(settings, "s3_addressing_style", "path")
    monkeypatch.setattr(settings, "s3_base_path", "project")
    monkeypatch.setattr(settings, "s3_public_base_url", "https://media.example.com")


@pytest.mark.asyncio
async def test_provider_media_signs_original_get_for_one_hour(signed_bucket):
    url = await storage.prepare_provider_media_url(key="files/clip 十.mp4")
    parsed = urlsplit(url)
    assert parsed.scheme == "https"
    assert parsed.netloc == "s3.example.com"
    assert parsed.path == "/originals/project/files/clip%20%E5%8D%81.mp4"
    query = parse_qs(parsed.query)
    assert query["X-Amz-Expires"] == ["3600"]
    assert query["X-Amz-SignedHeaders"] == ["host"]
    assert query["X-Amz-Signature"]


@pytest.mark.parametrize("endpoint", ["http://rustfs:9000", "https://127.0.0.1", "https://192.168.1.20"])
@pytest.mark.asyncio
async def test_private_s3_cannot_be_used_for_provider_delivery(signed_bucket, monkeypatch, endpoint):
    monkeypatch.setattr(settings, "s3_endpoint_url", endpoint)
    with pytest.raises(StorageFailure, match="公网"):
        await storage.prepare_provider_media_url(key="files/clip.mp4")


@pytest.mark.asyncio
async def test_provider_rejects_session_credentials_with_unknown_lifetime(signed_bucket, monkeypatch):
    monkeypatch.setattr(settings, "s3_access_key_id", None)
    monkeypatch.setattr(settings, "s3_secret_access_key", None)
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "temporary-key")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "temporary-secret")
    monkeypatch.setenv("AWS_SESSION_TOKEN", "temporary-token")
    with pytest.raises(StorageFailure, match="有效期须至少为一小时") as failure:
        await storage.prepare_provider_media_url(key="files/clip.mp4")
    assert "temporary-" not in str(failure.value)
