"""对象存储连接配置测试。"""

from types import SimpleNamespace
from unittest.mock import Mock
from io import BytesIO

import alibabacloud_oss_v2 as oss
import boto3
import pytest
from botocore.response import StreamingBody
from botocore.stub import Stubber
from pydantic import SecretStr

from app.config import settings
from app.core import storage
from app.core.identity import TenantMembership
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
    for name, field in type(settings).model_fields.items():
        if name.startswith("s3_external_"):
            monkeypatch.setattr(settings, name, field.default)
    monkeypatch.setattr(settings, "s3_bucket_name", "originals")
    monkeypatch.setattr(settings, "s3_endpoint_url", "https://s3.example.com")
    monkeypatch.setattr(settings, "s3_region_name", "us-east-1")
    monkeypatch.setattr(settings, "s3_access_key_id", "access")
    monkeypatch.setattr(settings, "s3_secret_access_key", "secret")
    monkeypatch.setattr(settings, "s3_addressing_style", "path")
    monkeypatch.setattr(settings, "s3_base_path", "project")
    monkeypatch.setattr(settings, "s3_public_base_url", "https://media.example.com")


async def prepare(**kwargs):
    async def authorize():
        """已核实的受控任务。"""
    return await storage.prepare_provider_media_url(
        membership=TenantMembership(tenant_id="default", is_tenant_admin=True), authorize=authorize, **kwargs,
    )


@pytest.mark.parametrize("bucket", ["", "originals"])
@pytest.mark.asyncio
async def test_provider_media_requires_separate_bucket(signed_bucket, monkeypatch, bucket):
    monkeypatch.setattr(settings, "s3_external_bucket_name", bucket)
    with pytest.raises(StorageFailure, match="S3_EXTERNAL_BUCKET_NAME"):
        await prepare(key="files/clip.mp4")


@pytest.mark.parametrize("endpoint", ["http://rustfs:9000", "https://127.0.0.1", "https://192.168.1.20"])
@pytest.mark.asyncio
async def test_private_s3_cannot_be_used_for_provider_delivery(signed_bucket, monkeypatch, endpoint):
    monkeypatch.setattr(settings, "s3_external_bucket_name", "delivery")
    monkeypatch.setattr(settings, "s3_external_endpoint_url", endpoint)
    with pytest.raises(StorageFailure, match="公网"):
        await prepare(key="files/clip.mp4")


@pytest.mark.asyncio
async def test_provider_rejects_session_credentials_with_unknown_lifetime(signed_bucket, monkeypatch):
    monkeypatch.setattr(settings, "s3_external_bucket_name", "delivery")
    monkeypatch.setattr(settings, "s3_access_key_id", None)
    monkeypatch.setattr(settings, "s3_secret_access_key", None)
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "temporary-key")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "temporary-secret")
    monkeypatch.setenv("AWS_SESSION_TOKEN", "temporary-token")
    with pytest.raises(StorageFailure, match="有效期须至少为一小时") as failure:
        await prepare(key="files/clip.mp4")
    assert "temporary-" not in str(failure.value)


@pytest.mark.asyncio
async def test_partial_external_settings_do_not_fall_back_to_internal_signed_url(signed_bucket, monkeypatch):
    monkeypatch.setattr(settings, "s3_external_endpoint_url", "https://external.example.test")
    with pytest.raises(StorageFailure, match="S3_EXTERNAL_BUCKET_NAME"):
        await prepare(key="files/clip.mp4")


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
                "ContentLength": 3, "ContentType": "video/mp4", "ETag": "tag",
                "Metadata": {"sha256": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"},
            }, {"Bucket": "originals", "Key": "project/files/clip.mp4"})
            stub.add_response("get_object", {"Body": StreamingBody(BytesIO(b"abc"), 3)}, {"Bucket": "originals", "Key": "project/files/clip.mp4", "IfMatch": "tag"})
        stub.activate()
        sources.append(stub)
        return adapter

    monkeypatch.setattr(boto3.Session, "client", client)
    with pytest.raises(StorageFailure, match="HeadObject，HTTP 403") as error:
        await prepare(key="files/clip.mp4")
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
    monkeypatch.setattr(settings, "s3_external_bucket_name", "delivery")
    monkeypatch.setattr(settings, "s3_external_access_key_id", "external")
    monkeypatch.setattr(settings, "s3_external_secret_access_key", SecretStr("secret"))
    _stub_internal_head(monkeypatch, "files/clip.mp4", exists=False)
    with pytest.raises(StorageFailure, match="HeadObject，HTTP 404"):
        await prepare(key="files/clip.mp4")


@pytest.mark.asyncio
async def test_oss_delivery_rejects_bucket_endpoint_and_path_addressing(signed_bucket, monkeypatch):
    monkeypatch.setattr(settings, "s3_external_driver", "oss")
    monkeypatch.setattr(settings, "s3_external_bucket_name", "delivery")
    monkeypatch.setattr(settings, "s3_external_region_name", "cn-beijing")
    monkeypatch.setattr(settings, "s3_external_endpoint_url", "https://delivery.oss-cn-beijing.aliyuncs.com")
    monkeypatch.setattr(settings, "s3_external_addressing_style", "path")
    with pytest.raises(StorageFailure, match="区域端点"):
        await prepare(key="files/clip.mp4")
    monkeypatch.setattr(settings, "s3_external_endpoint_url", "https://oss-cn-beijing.aliyuncs.com")
    with pytest.raises(StorageFailure, match="virtual"):
        await prepare(key="files/clip.mp4")


@pytest.mark.parametrize("scenario", ["hit", "revoked", "conflict", "enabled", "suspended", "denied", "empty"])
@pytest.mark.asyncio
async def test_oss_provider_media_delivery(signed_bucket, monkeypatch, scenario):
    """The public delivery operation checks versioning only on writes and reuses a matching winner."""
    digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    key = f"deploy/provider-references/v1/sha256/ba/{digest}.mp4"
    for field, value in {
        "driver": "oss", "bucket_name": "delivery", "region_name": "cn-beijing",
        "endpoint_url": "https://oss-cn-beijing.aliyuncs.com", "addressing_style": "virtual",
        "access_key_id": "test-access", "secret_access_key": SecretStr("test-secret"),
        "base_path": "deploy",
    }.items():
        monkeypatch.setattr(settings, f"s3_external_{field}", value)

    original = Mock()
    original.head_object.return_value = {
        "ContentLength": 3, "ContentType": "video/mp4", "Metadata": {"sha256": digest}, "ETag": '"etag"',
    }
    original.get_object.return_value = {"Body": SimpleNamespace(
        iter_chunks=lambda _: iter([b"abc"]), close=lambda: None,
    )}
    monkeypatch.setattr(storage, "_build_s3_client", lambda: original)
    native = Mock()
    native.get_object.return_value = SimpleNamespace(body=BytesIO(b"abc"))
    exists = SimpleNamespace(content_length=3, content_type="video/mp4", metadata={"sha256": digest})
    def service_error(status_code, code):
        return oss.exceptions.ServiceError(
            status_code=status_code, code=code, request_id="test",
            message="", ec="", timestamp="", request_target="",
        )

    missing = service_error(404, "NoSuchKey")
    native.head_object.side_effect = [exists] if scenario in {"hit", "revoked"} else [missing, exists]
    status = {"enabled": "Enabled", "suspended": "Suspended"}.get(scenario)
    native.get_bucket_versioning.return_value = SimpleNamespace(
        status_code=200, version_status=status, headers={"Content-Length": "0" if scenario == "empty" else "50"},
    )
    if scenario == "denied":
        native.get_bucket_versioning.side_effect = service_error(403, "AccessDenied")
    native.put_object.side_effect = oss.exceptions.OperationError(
        name="PutObject", error=service_error(409, "FileAlreadyExists"),
    )
    native.presign.return_value = SimpleNamespace(url=f"https://delivery.oss-cn-beijing.aliyuncs.com/{key}")
    monkeypatch.setattr(oss, "Client", lambda _: native)
    if scenario == "revoked":
        # 已有交付副本也必须在签发前重新核对资格。
        allowed = True

        def revoke_during_read(*args, **kwargs):
            nonlocal allowed
            allowed = False
            return SimpleNamespace(body=BytesIO(b"abc"))

        async def authorize():
            if not allowed:
                raise PermissionError("reference revoked")

        native.get_object.side_effect = revoke_during_read
        with pytest.raises(PermissionError, match="reference revoked"):
            await storage.prepare_provider_media_url(
                key="files/clip.mp4", membership=TenantMembership(tenant_id="default", is_tenant_admin=False),
                authorize=authorize,
            )
        native.presign.assert_not_called()
        native.put_object.assert_not_called()
    elif scenario in {"hit", "conflict"}:
        assert (await prepare(key="files/clip.mp4")).endswith(key)
        assert native.presign.call_args.kwargs["expires"].total_seconds() == 3600
        assert native.get_bucket_versioning.call_count == native.put_object.call_count == (scenario == "conflict")
        if scenario == "conflict":
            request = native.put_object.call_args.args[0]
            assert (request.key, request.forbid_overwrite, request.metadata) == (key, True, {"sha256": digest})
            assert native.head_object.call_count == 2
    else:
        with pytest.raises(StorageFailure, match="Disabled|GetBucketVersioning"):
            await prepare(key="files/clip.mp4")
        native.put_object.assert_not_called()
        native.presign.assert_not_called()
