"""对象存储连接配置测试。"""

from urllib.parse import parse_qs, urlsplit

import boto3
import pytest
from botocore.stub import Stubber
from pydantic import SecretStr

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
async def test_provider_media_signs_original_get_for_one_hour(signed_bucket, monkeypatch):
    _stub_internal_head(monkeypatch, "files/clip 十.mp4")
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


@pytest.mark.asyncio
async def test_partial_external_settings_do_not_fall_back_to_internal_signed_url(signed_bucket, monkeypatch):
    monkeypatch.setattr(settings, "s3_external_endpoint_url", "https://external.example.test")
    with pytest.raises(StorageFailure, match="S3_EXTERNAL_BUCKET_NAME"):
        await storage.prepare_provider_media_url(key="files/clip.mp4")


@pytest.mark.asyncio
async def test_external_access_denied_never_falls_back_or_uploads(signed_bucket, monkeypatch):
    monkeypatch.setattr(settings, "s3_external_bucket_name", "delivery")
    monkeypatch.setattr(settings, "s3_external_endpoint_url", "https://external.example.test")
    monkeypatch.setattr(settings, "s3_external_access_key_id", "external-test-key")
    monkeypatch.setattr(settings, "s3_external_secret_access_key", SecretStr("external-test-secret"))
    monkeypatch.setattr(settings, "s3_external_base_path", "deploy")
    client_factory = boto3.Session.client
    sources = []

    def client(session, service_name, **options):
        adapter = client_factory(session, service_name, **options)
        stub = Stubber(adapter)
        if options["endpoint_url"] == settings.s3_external_endpoint_url:
            assert options["aws_access_key_id"] == "external-test-key"
            stub.add_client_error(
                "head_object", "AccessDenied", "raw secret response", http_status_code=403,
                expected_params={
                    "Bucket": "delivery",
                    "Key": "deploy/provider-references/v1/sha256/ba/ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad.mp4",
                },
            )
        else:
            stub.add_response("head_object", {
                "ContentLength": 3, "ContentType": "video/mp4",
                "Metadata": {"sha256": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"},
            }, {"Bucket": "originals", "Key": "project/files/clip.mp4"})
        stub.activate()
        sources.append(stub)
        return adapter

    monkeypatch.setattr(boto3.Session, "client", client)
    with pytest.raises(StorageFailure, match="HeadObject，HTTP 403") as error:
        await storage.prepare_provider_media_url(key="files/clip.mp4")
    assert "raw secret response" not in str(error.value)
    for stub in sources:
        stub.assert_no_pending_responses()



def _stub_internal_head(monkeypatch, key, *, exists=True):
    client_factory = boto3.Session.client

    def client(session, service_name, **options):
        adapter = client_factory(session, service_name, **options)
        stub = Stubber(adapter)
        params = {"Bucket": "originals", "Key": f"project/{key}"}
        if exists:
            stub.add_response("head_object", {"ContentLength": 3, "ContentType": "video/mp4"}, params)
        else:
            stub.add_client_error("head_object", "404", "Not Found", http_status_code=404, expected_params=params)
        stub.activate()
        return adapter

    monkeypatch.setattr(boto3.Session, "client", client)


@pytest.mark.asyncio
async def test_provider_media_refuses_missing_internal_original(signed_bucket, monkeypatch):
    _stub_internal_head(monkeypatch, "files/clip.mp4", exists=False)
    with pytest.raises(StorageFailure, match="HeadObject，HTTP 404"):
        await storage.prepare_provider_media_url(key="files/clip.mp4")
