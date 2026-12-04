"""文件字节和存储元数据的后端接口。"""

from dataclasses import dataclass
from datetime import datetime
from typing import BinaryIO, Protocol


class StorageFailure(RuntimeError):
    """文件后端无法完成操作。"""


class StoredFileMissing(StorageFailure):
    """逻辑 key 对应的文件已不存在。"""


@dataclass(frozen=True)
class StorageFileInfo:
    """文件逻辑 key 及后端可提供的元数据。"""

    key: str
    url: str
    size: int | None = None
    content_type: str | None = None
    sha256: str | None = None
    last_modified: datetime | None = None
    etag: str | None = None
    diagnostic_key: str | None = None


class StorageBackend(Protocol):
    """各操作接收逻辑 key，物理前缀由适配器处理。"""

    async def upload_file(
        self, *, key: str, data: bytes | BinaryIO, content_type: str | None = None,
        sha256: str | None = None,
    ) -> None:
        """完整写入字节，可同时保存 MIME 和内容哈希。"""

    async def download_file(self, *, key: str, max_bytes: int | None = None) -> bytes:
        """读取文件或其前 max_bytes 字节。"""

    async def copy_file_to(self, *, key: str, target: BinaryIO) -> None:
        """Copy original bytes to a caller-owned binary stream with bounded reads."""

    async def get_file_info(self, *, key: str) -> StorageFileInfo:
        """查询文件元数据，无需加载字节。"""

    async def list_files_page(
        self, *, prefix: str, cursor: str | None = None, limit: int = 100,
    ) -> tuple[list[StorageFileInfo], str | None]:
        """按逻辑前缀分页，返回条目和下一页的不透明游标。"""

    async def delete_file(self, *, key: str) -> None:
        """幂等删除逻辑 key 对应的文件。"""

    def get_file_url(self, key: str) -> str:
        """生成文件的访问地址。"""
