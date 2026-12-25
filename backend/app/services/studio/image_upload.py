"""校验浏览器可读取的上传图片。"""
from io import BytesIO

from anyio import to_thread
from fastapi import HTTPException
from PIL import Image

from app.core.contracts.storage import StorageFailure

MAX_IMAGE_BYTES = 20 * 1024 * 1024
MAX_IMAGE_PIXELS = 40_000_000
IMAGE_FORMATS = {
    "JPEG": ("jpg", "image/jpeg"),
    "PNG": ("png", "image/png"),
    "GIF": ("gif", "image/gif"),
    "WEBP": ("webp", "image/webp"),
}


def image_format(data: bytes, label: str = "图片") -> tuple[str, str]:
    """限制图片解码开销并确认浏览器能读取该格式。"""
    try:
        with Image.open(BytesIO(data), formats=tuple(IMAGE_FORMATS)) as image:
            if image.width * image.height > MAX_IMAGE_PIXELS:
                raise HTTPException(422, f"{label}不能超过 4000 万像素")
            detected = IMAGE_FORMATS[image.format]
            image.verify()
        with Image.open(BytesIO(data), formats=tuple(IMAGE_FORMATS)) as image:
            image.load()
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as exc:
        raise HTTPException(422, "请选择可读取的 JPG、PNG、WebP 或 GIF 图片") from exc
    return detected


async def require_readable_image(storage, item, label):
    """按已核实归属的不可变存储键读取并解码原件。"""
    try:
        data = await storage.download_file(key=item.storage_key, max_bytes=MAX_IMAGE_BYTES + 1)
    except StorageFailure as exc:
        raise HTTPException(409, f"{label}不可用，请重新核对") from exc
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, f"{label}不能超过 20 MB")
    if item.size_bytes is not None and len(data) != item.size_bytes:
        raise HTTPException(409, f"{label}不完整，请重新核对")
    await to_thread.run_sync(image_format, data, label)
