"""受控任务的隔离 API。只在外部对象存储 SDK 边界保留进程内 PNG 字节。"""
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
