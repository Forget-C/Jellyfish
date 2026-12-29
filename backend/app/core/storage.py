"""统一的对象存储封装（目前以 S3 兼容为主）。

设计目标：
- 提供上传 / 下载 / 列表 / 详情 等基础能力；
- 尽量不绑定具体云厂商，只依赖 S3 兼容协议；
- 在 FastAPI 异步环境下，避免阻塞事件循环：通过 anyio 在线程池中调用 boto3。
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from contextlib import closing, contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from ipaddress import ip_address
from re import fullmatch
from shutil import copyfileobj
from tempfile import TemporaryFile
from typing import Any, BinaryIO
from urllib.parse import urlparse

from anyio import to_thread
import boto3
from boto3.exceptions import Boto3Error
from botocore.client import Config as BotoConfig
from botocore.exceptions import BotoCoreError, ClientError

from app.config import settings
from app.core.contracts.storage import StorageBackend, StorageFailure, StorageFileInfo, StoredFileMissing
from app.core.identity import TenantMembership
from app.core.tenant_storage import scoped_key
from app.core.oss_delivery import OssDeliveryClient


PROVIDER_MEDIA_URL_TTL = 3600
_PROVIDER_MEDIA_FORMATS = {
    "video/mp4": ("video/mp4", "mp4"),
    "video/quicktime": ("video/quicktime", "mov"),
    "audio/mpeg": ("audio/mpeg", "mp3"),
    "audio/wav": ("audio/wav", "wav"),
    "audio/x-wav": ("audio/wav", "wav"),
}

@dataclass
class StoredFileInfo:
    """文件基础信息（供调用方在路由层自行封装为 Pydantic schema）。"""

    key: str
    url: str
    size: int | None = None
    content_type: str | None = None
    etag: str | None = None
    extra: dict[str, Any] | None = None


def _resolve_s3_addressing_style() -> str:
    """为本地 MinIO 与云端 S3 端点选择兼容的 bucket 寻址方式。"""
    configured = settings.s3_addressing_style
    if configured != "auto":
        return configured

    endpoint = settings.s3_endpoint_url or ""
    hostname = urlparse(endpoint).hostname
    if hostname in {"localhost", "127.0.0.1", "::1"}:
        return "path"
    return "virtual"


def _build_s3_client():
    if not settings.s3_bucket_name:
        raise RuntimeError("S3 未配置：请在配置中设置 s3_bucket_name 等必要字段")

    client = boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint_url,
        region_name=settings.s3_region_name,
        aws_access_key_id=settings.s3_access_key_id,
        aws_secret_access_key=settings.s3_secret_access_key,
        config=BotoConfig(s3={"addressing_style": _resolve_s3_addressing_style()}),
    )
    return client


def _normalize_key(key: str) -> str:
    key = key.lstrip("/")
    base = settings.s3_base_path.strip().strip("/")
    if base:
        return f"{base}/{key}"
    return key


def _require_provider_endpoint(endpoint: str) -> None:
    parsed = urlparse(endpoint)
    hostname = (parsed.hostname or "").rstrip(".")
    try:
        is_public = ip_address(hostname).is_global
    except ValueError:
        is_public = "." in hostname and not hostname.endswith((".localhost", ".local", ".internal"))
    if parsed.scheme != "https" or not is_public:
        raise StorageFailure("供应商需要公网可达的 S3 HTTPS 端点，请配置公网内部端点或外部桶")


def _provider_signing_client(
    *, endpoint: str | None, region: str | None,
    access_key: str | None, secret_key: str | None, addressing_style: str,
):
    if endpoint:
        _require_provider_endpoint(endpoint)
    session = boto3.Session(aws_access_key_id=access_key, aws_secret_access_key=secret_key)
    credentials = session.get_credentials()
    if credentials is None:
        raise StorageFailure("S3 签名凭据未配置")
    frozen = credentials.get_frozen_credentials()
    if frozen.token:
        # botocore does not expose the expiration alongside frozen credentials.
        expiry = getattr(credentials, "_expiry_time", None)
        if not expiry or expiry < datetime.now(timezone.utc) + timedelta(seconds=PROVIDER_MEDIA_URL_TTL):
            raise StorageFailure("S3 临时签名凭据的剩余有效期须至少为一小时")
    return session.client(
        "s3", endpoint_url=endpoint, region_name=region,
        aws_access_key_id=frozen.access_key, aws_secret_access_key=frozen.secret_key,
        aws_session_token=frozen.token,
        config=BotoConfig(signature_version="s3v4", s3={"addressing_style": addressing_style}),
    )


def _presign_provider_get(client, *, bucket: str, key: str) -> str:
    url = client.generate_presigned_url(
        "get_object", Params={"Bucket": bucket, "Key": key}, ExpiresIn=PROVIDER_MEDIA_URL_TTL,
    )
    _require_provider_endpoint(url)
    return url


def _external_object_exists(client, bucket: str, key: str, *, digest: str, mime: str, size: int) -> bool:
    try:
        info = client.head_object(Bucket=bucket, Key=key)
    except ClientError as error:
        if error.response.get("Error", {}).get("Code") in {"404", "NoSuchKey", "NotFound"}:
            return False
        raise
    if (info.get("Metadata", {}).get("sha256"), info.get("ContentType"), info.get("ContentLength")) != (
        digest, mime, size,
    ):
        raise StorageFailure("外部 S3 副本的摘要、媒体类型或大小与原文件不一致")
    # 旧目录可能有同名对象，元数据相符仍需核实实际内容。
    with closing(client.get_object(Bucket=bucket, Key=key)["Body"]) as body:
        actual = sha256()
        while chunk := body.read(1024 * 1024):
            actual.update(chunk)
        if actual.hexdigest() != digest:
            raise StorageFailure("交付副本内容与原文件不一致")
    return True


def _external_object_key(membership: TenantMembership, digest: str, extension: str) -> str:
    basename = scoped_key(membership, f"provider-references/v1/sha256/{digest[:2]}/{digest}.{extension}", delivery=True)
    prefix = settings.s3_external_base_path.strip().strip("/")
    return f"{prefix}/{basename}" if prefix else basename


def _write_external_object(client, bucket: str, key: str, *, digest: str, mime: str, size: int, data) -> None:
    for _ in range(3):
        data.seek(0)
        try:
            client.put_object(
                Bucket=bucket, Key=key, IfNoneMatch="*", Body=data, ContentLength=size,
                ContentType=mime, Metadata={"sha256": digest},
            )
            return
        except ClientError as error:
            code = error.response.get("Error", {}).get("Code")
            if code not in {"412", "PreconditionFailed", "ConditionalRequestConflict"}:
                raise
            if _external_object_exists(client, bucket, key, digest=digest, mime=mime, size=size):
                return
    raise StorageFailure("外部 S3 对象写入冲突，请重试素材准备")


def _deliver_external_media(membership, client, bucket: str, source_bucket: str, source_key: str, content_type: str | None, expected_hash: str | None) -> str:
    source = _build_s3_client()
    info = source.head_object(Bucket=source_bucket, Key=source_key)
    source_type = info.get("ContentType", "").partition(";")[0].strip().lower()
    if source_type in {"", "application/octet-stream"} and content_type:
        source_type = content_type
    if source_type not in _PROVIDER_MEDIA_FORMATS:
        raise StorageFailure("原文件缺少支持的媒体类型，无法交付到外部 S3")
    mime, extension = _PROVIDER_MEDIA_FORMATS[source_type]
    size = info["ContentLength"]
    known_hash = info.get("Metadata", {}).get("sha256", "")
    matches = fullmatch(r"[a-fA-F0-9]{64}", known_hash)
    original = source.get_object(Bucket=source_bucket, Key=source_key, IfMatch=info["ETag"])
    with closing(original["Body"]) as body, TemporaryFile() as data:
        sha = sha256()
        for chunk in body.iter_chunks(1024 * 1024):
            sha.update(chunk)
            data.write(chunk)
        digest = sha.hexdigest()
        if data.tell() != size or (matches and digest != known_hash.lower()) or (expected_hash and digest != expected_hash.lower()):
            raise StorageFailure("原文件字节与存储元数据不一致")
        key = _external_object_key(membership, digest, extension)
        if not _external_object_exists(client, bucket, key, digest=digest, mime=mime, size=size):
            _write_external_object(client, bucket, key, digest=digest, mime=mime, size=size, data=data)
        return key


def _delivery_client():
    """供应商不得使用原件桶地址。"""
    external_bucket = settings.s3_external_bucket_name.strip()
    if not external_bucket or external_bucket == settings.s3_bucket_name:
        raise StorageFailure("须配置独立的交付桶 S3_EXTERNAL_BUCKET_NAME")
    external_secret = settings.s3_external_secret_access_key.get_secret_value()
    if bool(settings.s3_external_access_key_id) != bool(external_secret):
        raise StorageFailure("外部 S3 访问密钥和私钥须成对配置")
    if settings.s3_external_driver == "oss":
        client = OssDeliveryClient(
            endpoint=settings.s3_external_endpoint_url, region=settings.s3_external_region_name,
            access_key=settings.s3_external_access_key_id, secret_key=external_secret,
            addressing_style=settings.s3_external_addressing_style,
        )
    else:
        client = _provider_signing_client(
            endpoint=settings.s3_external_endpoint_url or None, region=settings.s3_external_region_name or None,
            access_key=settings.s3_external_access_key_id or None, secret_key=external_secret or None,
            addressing_style=settings.s3_external_addressing_style or "auto",
        )
    return client, external_bucket


async def prepare_provider_media_url(
    *, key: str, membership: TenantMembership, authorize: Callable[[], Awaitable[None]],
    content_type: str | None = None, expected_hash: str | None = None,
) -> str:
    """准备租户内专用副本，复制前及签发前按原任务核实素材和资格。"""
    bucket = settings.s3_bucket_name
    if not bucket:
        raise StorageFailure("内部 S3 桶未配置")

    source_key = _normalize_key(scoped_key(membership, key))
    await authorize()
    try:
        client, target = await to_thread.run_sync(_delivery_client)
        delivery_key = await to_thread.run_sync(
            _deliver_external_media, membership, client, target, bucket, source_key, content_type, expected_hash,
        )
    except ClientError as error:
        status = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
        operation = error.operation_name
        raise StorageFailure(f"S3 素材交付失败（{operation}，HTTP {status}）") from None
    except (BotoCoreError, Boto3Error, OSError, ValueError) as error:
        raise StorageFailure(f"S3 素材交付或签名失败（{type(error).__name__}）") from None
    await authorize()
    try:
        return _presign_provider_get(client, bucket=target, key=delivery_key)
    except (BotoCoreError, Boto3Error, OSError, ValueError) as error:
        raise StorageFailure(f"S3 签名失败（{type(error).__name__}）") from None


def _build_public_url(key: str) -> str:
    key = _normalize_key(key)
    if settings.s3_public_base_url:
        base = settings.s3_public_base_url.rstrip("/")
        return f"{base}/{key}"
    # fallback：使用标准 S3 URL 形式；具体可根据实际厂商调整
    if not settings.s3_bucket_name:
        raise RuntimeError("S3 未配置：缺少 s3_bucket_name")
    endpoint = settings.s3_endpoint_url.rstrip("/") if settings.s3_endpoint_url else ""
    if endpoint:
        return f"{endpoint}/{settings.s3_bucket_name}/{key}"
    # 若未配置 endpoint，则退回最基础的 path 形式
    return f"/{settings.s3_bucket_name}/{key}"


def init_storage() -> None:
    """初始化对象存储（例如创建 bucket）。

    说明：
    - 若 bucket 已存在则直接返回；
    - 若无权限/配置错误会抛出异常，便于在部署时尽早失败；
    - 对于部分 S3 兼容服务（MinIO 等），CreateBucket 的参数可能不同，这里尽量兼容常见情形。
    """
    client = _build_s3_client()
    bucket = settings.s3_bucket_name
    if not bucket:
        raise RuntimeError("S3 未配置：缺少 s3_bucket_name")

    try:
        client.head_bucket(Bucket=bucket)
        return
    except ClientError as e:
        code = str(e.response.get("Error", {}).get("Code", ""))
        # 常见不存在：404 / NoSuchBucket / NotFound
        if code not in {"404", "NoSuchBucket", "NotFound"}:
            raise

    params: dict[str, Any] = {"Bucket": bucket}
    region = settings.s3_region_name
    # AWS S3 在 us-east-1 不需要 LocationConstraint，其他 region 需要
    if region and region != "us-east-1":
        params["CreateBucketConfiguration"] = {"LocationConstraint": region}

    try:
        client.create_bucket(**params)
    except ClientError as e:
        # 可能出现并发创建或服务端返回已存在
        code = str(e.response.get("Error", {}).get("Code", ""))
        if code in {"BucketAlreadyOwnedByYou", "BucketAlreadyExists"}:
            return
        raise

    # 再次确认 bucket 可用
    client.head_bucket(Bucket=bucket)


async def upload_file(
    *,
    key: str,
    data: bytes | BinaryIO,
    content_type: str | None = None,
    extra_args: dict[str, Any] | None = None,
) -> StoredFileInfo:
    """上传文件到 S3。

    参数：
    - key：逻辑 key（不需要带 base_path，会自动拼接）；
    - data：字节内容或类文件对象；
    - content_type：MIME 类型，例如 image/png；
    - extra_args：透传给 boto3 的 ExtraArgs；默认不设置对象 ACL，以兼容禁用 ACL 的 S3 bucket。
    """

    client = _build_s3_client()
    bucket = settings.s3_bucket_name
    if bucket is None:
        raise RuntimeError("S3 未配置：缺少 s3_bucket_name")

    s3_key = _normalize_key(key)
    extra = extra_args.copy() if extra_args else {}
    if content_type and "ContentType" not in extra:
        extra["ContentType"] = content_type

    def _upload():
        if isinstance(data, (bytes, bytearray)):
            return client.put_object(Bucket=bucket, Key=s3_key, Body=data, **extra)
        return client.upload_fileobj(data, bucket, s3_key, ExtraArgs=extra)  # type: ignore[arg-type]

    result = await to_thread.run_sync(_upload)

    etag = None
    if isinstance(result, dict):
        etag = result.get("ETag")

    url = _build_public_url(key)
    return StoredFileInfo(key=s3_key, url=url, etag=etag)


async def download_file(*, key: str, max_bytes: int | None = None) -> bytes:
    """读取整个对象，或只读取调用方指定的字节数。"""
    client = _build_s3_client()
    bucket = settings.s3_bucket_name
    if bucket is None:
        raise RuntimeError("S3 未配置：缺少 s3_bucket_name")

    s3_key = _normalize_key(key)

    def _download() -> bytes:
        obj = client.get_object(Bucket=bucket, Key=s3_key)
        body = obj["Body"]
        if max_bytes is None:
            return body.read()
        try:
            return body.read(max_bytes)
        finally:
            body.close()

    return await to_thread.run_sync(_download)


async def copy_file_to(*, key: str, target: BinaryIO) -> None:
    """Copy an S3 object without holding its full content in memory."""
    client = _build_s3_client()
    bucket = settings.s3_bucket_name
    if bucket is None:
        raise RuntimeError("S3 未配置：缺少 s3_bucket_name")
    s3_key = _normalize_key(key)

    def _copy() -> None:
        response = client.get_object(Bucket=bucket, Key=s3_key)
        with closing(response["Body"]) as body:
            copyfileobj(body, target, length=1024 * 1024)

    await to_thread.run_sync(_copy)


async def get_file_info(*, key: str) -> StoredFileInfo:
    """获取文件元信息（不下载内容）。"""
    client = _build_s3_client()
    bucket = settings.s3_bucket_name
    if bucket is None:
        raise RuntimeError("S3 未配置：缺少 s3_bucket_name")

    s3_key = _normalize_key(key)

    def _head() -> dict[str, Any]:
        return client.head_object(Bucket=bucket, Key=s3_key)  # type: ignore[no-any-return]

    meta = await to_thread.run_sync(_head)

    size = int(meta["ContentLength"]) if meta.get("ContentLength") is not None else None
    content_type = meta.get("ContentType")
    etag = meta.get("ETag")

    url = _build_public_url(key)
    return StoredFileInfo(
        key=s3_key,
        url=url,
        size=size,
        content_type=content_type,
        etag=etag,
        extra={k: v for k, v in meta.items() if k not in {"ContentLength", "ContentType", "ETag"}},
    )


async def list_files_page(
    *, prefix: str, cursor: str | None = None, limit: int = 100,
) -> tuple[list[StoredFileInfo], str | None]:
    """分页列出逻辑 key；限制单批工作量，返回值可直接交给下载或删除方法。"""
    if not 1 <= limit <= 1000:
        raise ValueError("object page limit must be between 1 and 1000")
    client = _build_s3_client()
    bucket = settings.s3_bucket_name
    base = settings.s3_base_path.strip().strip("/")
    normalized_prefix = _normalize_key(prefix)

    def _list() -> dict[str, Any]:
        """在线程池中查询一页对象，透传供应商的不透明游标。"""
        params = dict(Bucket=bucket, Prefix=normalized_prefix, MaxKeys=limit)
        if cursor:
            params["ContinuationToken"] = cursor
        return client.list_objects_v2(**params)

    response = await to_thread.run_sync(_list)
    results = []
    for item in response.get("Contents", []):
        key = item["Key"]
        if not key.startswith(normalized_prefix):
            raise ValueError("storage returned an object outside requested prefix")
        logical_key = key[len(base) + 1:] if base else key
        results.append(StoredFileInfo(
            key=logical_key, url=_build_public_url(logical_key), size=int(item.get("Size") or 0),
            extra={"LastModified": item.get("LastModified")},
        ))
    next_cursor = response.get("NextContinuationToken") if response.get("IsTruncated") else None
    if response.get("IsTruncated") and not next_cursor:
        raise ValueError("storage pagination cursor missing")
    return results, next_cursor


async def delete_file(*, key: str) -> None:
    """删除文件。"""
    client = _build_s3_client()
    bucket = settings.s3_bucket_name
    if bucket is None:
        raise RuntimeError("S3 未配置：缺少 s3_bucket_name")

    s3_key = _normalize_key(key)

    def _delete() -> None:
        client.delete_object(Bucket=bucket, Key=s3_key)

    await to_thread.run_sync(_delete)


@contextmanager
def _storage_errors(*, missing_file: str | None = None):
    """在适配器处把 S3 异常转换为文件后端的操作结果。"""
    try:
        yield
    except ClientError as error:
        code = str(error.response.get("Error", {}).get("Code"))
        if missing_file is not None and code in {"NoSuchKey", "NotFound", "404"}:
            raise StoredFileMissing(missing_file) from error
        raise StorageFailure(str(error)) from error
    except (BotoCoreError, Boto3Error) as error:
        raise StorageFailure(str(error)) from error


class S3StorageBackend:
    """适配现有 S3 传输，让调用方使用逻辑 key 和类型化元数据。"""

    async def upload_file(
        self, *, key: str, data: bytes | BinaryIO, content_type: str | None = None,
        sha256: str | None = None,
    ) -> None:
        """上传到现有 S3 命名空间并按需保存 SHA-256。"""
        with _storage_errors():
            if sha256 is None:
                await upload_file(key=key, data=data, content_type=content_type)
            else:
                await upload_file(
                    key=key, data=data, content_type=content_type,
                    extra_args={"Metadata": {"sha256": sha256}},
                )

    async def download_file(self, *, key: str, max_bytes: int | None = None) -> bytes:
        """读取完整文件或指定上限内的字节。"""
        with _storage_errors(missing_file=key):
            if max_bytes is None:
                return await download_file(key=key)
            return await download_file(key=key, max_bytes=max_bytes)

    async def copy_file_to(self, *, key: str, target: BinaryIO) -> None:
        with _storage_errors(missing_file=key):
            await copy_file_to(key=key, target=target)

    async def get_file_info(self, *, key: str) -> StorageFileInfo:
        """将 S3 物理 key 保留为存储诊断值。"""
        with _storage_errors(missing_file=key):
            info = await get_file_info(key=key)
        extra = info.extra or {}
        return StorageFileInfo(
            key=key.lstrip("/"), url=info.url, size=info.size, content_type=info.content_type,
            sha256=extra.get("Metadata", {}).get("sha256"), last_modified=extra.get("LastModified"),
            etag=info.etag, diagnostic_key=info.key,
        )

    async def list_files_page(
        self, *, prefix: str, cursor: str | None = None, limit: int = 100,
    ) -> tuple[list[StorageFileInfo], str | None]:
        """列出 S3 命名空间内的逻辑 key。"""
        with _storage_errors():
            items, next_cursor = await list_files_page(prefix=prefix, cursor=cursor, limit=limit)
        return [
            StorageFileInfo(key=item.key, url=item.url, size=item.size,
                            last_modified=(item.extra or {}).get("LastModified"))
            for item in items
        ], next_cursor

    async def delete_file(self, *, key: str) -> None:
        """移除指定逻辑 key 的对象。"""
        with _storage_errors():
            await delete_file(key=key)

    def get_file_url(self, key: str) -> str:
        """获取当前 S3 设置下文件的访问地址。"""
        return _build_public_url(key)


storage_backend: StorageBackend = S3StorageBackend()
