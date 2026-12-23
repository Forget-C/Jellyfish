"""OSS implementation of the shared delivery storage operations."""

from contextlib import contextmanager
from datetime import timedelta
from re import fullmatch
from xml.etree.ElementTree import ParseError

import alibabacloud_oss_v2 as oss
from botocore.exceptions import ClientError

from app.core.contracts.storage import StorageFailure


@contextmanager
def _oss_operation(operation: str):
    """Expose only known missing-object and create-conflict outcomes to the shared flow."""
    try:
        yield
    except ParseError:
        raise StorageFailure(f"OSS 返回无法识别的响应（{operation}）") from None
    except oss.exceptions.BaseError as error:
        detail = error.unwrap() if isinstance(error, oss.exceptions.OperationError) else error
        if not isinstance(detail, oss.exceptions.ServiceError):
            raise StorageFailure(f"OSS 素材交付失败（{operation}）") from None
        status = getattr(detail, "status_code", 0)
        code = getattr(detail, "code", None)
        if operation == "PutObject" and (status, code) == (409, "FileAlreadyExists"):
            code = "PreconditionFailed"
        elif operation == "HeadObject" and status == 404 and code in {"NoSuchKey", "NotFound", "404"}:
            code = "NoSuchKey"
        elif operation == "GetBucketVersioning" and status == 403:
            raise StorageFailure("OSS 交付桶需要 oss:GetBucketVersioning 权限") from None
        else:
            raise StorageFailure(f"OSS 素材交付失败（{operation}，HTTP {status}）") from None
        raise ClientError(
            {"Error": {"Code": code}, "ResponseMetadata": {"HTTPStatusCode": status}}, operation,
        ) from None


class OssDeliveryClient:
    """Provide the same narrow client operations as the S3 delivery flow."""

    def __init__(self, *, endpoint: str, region: str, access_key: str, secret_key: str, addressing_style: str):
        if (
            not fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)+", region)
            or endpoint.rstrip("/") != f"https://oss-{region}.aliyuncs.com"
        ):
            raise StorageFailure("OSS 交付桶需要与区域匹配的公网 HTTPS 区域端点，请移除端点中的桶名")
        if addressing_style != "virtual":
            raise StorageFailure("OSS 交付桶要求 S3_EXTERNAL_ADDRESSING_STYLE=virtual")
        if not access_key or not secret_key:
            raise StorageFailure("OSS 交付桶需要配置访问密钥和私钥")
        self.client = oss.Client(oss.config.Config(
            region=region, endpoint=endpoint.rstrip("/"),
            credentials_provider=oss.credentials.StaticCredentialsProvider(access_key, secret_key),
            retry_max_attempts=1,
        ))

    # Match the keyword names used by the shared boto3 client operations.
    # pylint: disable=invalid-name
    def head_object(self, *, Bucket, Key):
        """Return the metadata used by the shared content validation."""
        with _oss_operation("HeadObject"):
            result = self.client.head_object(oss.HeadObjectRequest(bucket=Bucket, key=Key))
        return {
            "ContentLength": result.content_length, "ContentType": result.content_type,
            "Metadata": result.metadata or {},
        }

    def get_object(self, *, Bucket, Key):
        """在复用旧对象前以流方式核对副本摘要。"""
        with _oss_operation("GetObject"):
            result = self.client.get_object(oss.GetObjectRequest(bucket=Bucket, key=Key))
        return {"Body": result.body}

    def put_object(self, *, Bucket, Key, IfNoneMatch, Body, ContentLength, ContentType, Metadata):
        """Check the bucket immediately before each create-only request."""
        if IfNoneMatch != "*":
            raise StorageFailure("OSS 交付对象仅支持防覆盖写入")
        with _oss_operation("GetBucketVersioning"):
            version = self.client.get_bucket_versioning(oss.GetBucketVersioningRequest(bucket=Bucket))
        length = version.headers.get("Content-Length", "")
        if version.status_code != 200 or not length.isdecimal() or int(length) == 0:
            raise StorageFailure("OSS 返回无法识别的响应（GetBucketVersioning）")
        if version.version_status is not None:
            raise StorageFailure("OSS 交付桶的版本控制必须为 Disabled，才能保证防覆盖写入")
        with _oss_operation("PutObject"):
            self.client.put_object(oss.PutObjectRequest(
                bucket=Bucket, key=Key, body=Body, content_length=ContentLength,
                content_type=ContentType, metadata=Metadata, forbid_overwrite=True,
            ))

    def generate_presigned_url(self, operation, *, Params, ExpiresIn):
        """Sign the actual OSS HTTPS GET URL with the shared validity period."""
        if operation != "get_object":
            raise StorageFailure("OSS 素材交付仅支持签发 GET 链接")
        with _oss_operation("PresignGetObject"):
            return self.client.presign(
                oss.GetObjectRequest(bucket=Params["Bucket"], key=Params["Key"]),
                expires=timedelta(seconds=ExpiresIn),
            ).url
