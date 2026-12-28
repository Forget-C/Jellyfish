"""受控任务的隔离 API。在存储 SDK 边界使用内存或测试进程共享的临时目录。"""
from io import BytesIO

from app.config import settings
from app.core import storage
from app.main import app


class ImageBucket:
    def __init__(self):
        self.images = {}

    def upload_fileobj(self, data, bucket, key, ExtraArgs):
        assert ExtraArgs['ContentType'] == 'image/png'
        self.images[key] = data.read()

    def put_object(self, *, Bucket, Key, Body, ContentType):
        self.upload_fileobj(BytesIO(Body), Bucket, Key, dict(ContentType=ContentType))

    def get_object(self, *, Bucket, Key):
        return dict(Body=BytesIO(self.images[Key]))

    def head_object(self, *, Bucket, Key):
        return dict(ContentLength=len(self.images[Key]), ContentType='image/png')


def image_api():
    """仅由隔离 uvicorn 子进程装配，导入测试模块不修改存储配置。"""
    bucket = ImageBucket()
    settings.s3_bucket_name = 'isolated-images'
    storage._build_s3_client = lambda: bucket
    return app


class SharedImages:
    """仅由临时 HOME 下的 API 和 Worker 共享合成文件。"""

    @staticmethod
    def path(key):
        from hashlib import sha256
        from pathlib import Path
        return Path.home() / sha256(key.encode()).hexdigest()

    def put_object(self, *, Bucket, Key, Body, ContentType, **kwargs):
        self.path(Key).write_bytes(Body if isinstance(Body, bytes) else Body.read())

    def upload_fileobj(self, data, bucket, key, ExtraArgs):
        self.path(key).write_bytes(data.read())

    def head_object(self, *, Bucket, Key):
        from botocore.exceptions import ClientError
        if not self.path(Key).exists():
            raise ClientError({'Error': {'Code': '404'}}, 'HeadObject')
        return dict(ContentLength=self.path(Key).stat().st_size, ContentType='image/png')

    def get_object(self, *, Bucket, Key):
        return dict(Body=BytesIO(self.path(Key).read_bytes()), **self.head_object(Bucket=Bucket, Key=Key))


def shared_api():
    settings.s3_bucket_name = 'isolated-images'
    storage._build_s3_client = SharedImages
    return app


if __name__ == '__main__':
    import asyncio
    from app.task_worker import main

    shared_api()
    asyncio.run(main())
