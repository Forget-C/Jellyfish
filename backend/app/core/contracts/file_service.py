"""业务文件服务和文件元数据仓储的接口。"""

from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
from datetime import datetime
from typing import BinaryIO, Protocol

from app.models.types import FileType


class FileUploadError(ValueError):
    """上传请求没有提供有效文件。"""


class FileNotFound(LookupError):
    """请求的文件、内容或关联目标不存在。"""


class FileDeleted(LookupError):
    """文件已申请删除或已删除。"""


class InvalidGeneratedOutput(ValueError):
    """生成产物的内容或文件元数据无效。"""


class InvalidFileRange(ValueError):
    """请求的字节区间不符合当前文件的长度。"""

    def __init__(self, message: str, total_size: int):
        super().__init__(message)
        self.total_size = total_size


@dataclass(frozen=True)
class FileRecord:
    """数据库持有的业务文件身份、元数据和删除状态。"""

    id: str
    type: FileType
    name: str
    storage_key: str
    content_type: str
    size_bytes: int | None = None
    content_hash: str | None = None
    duration_ms: int | None = None
    tags: list[str] = field(default_factory=list)
    thumbnail_key: str | None = None
    is_project_cover: bool = False
    delete_requested_at: datetime | None = None
    deleted_at: datetime | None = None


@dataclass(frozen=True)
class FileUpload:
    """待上传的内容及可选业务关联。"""

    filename: str | None
    data: BinaryIO
    content_type: str | None = None
    size: int | None = None
    name: str | None = None
    project_id: str | None = None
    chapter_id: str | None = None
    usage_kind: str | None = None
    source_ref: str | None = None
    file_id: str | None = None


@dataclass(frozen=True)
class GeneratedOutputSource:
    """延迟获得的完整文件流及其元数据，流在来源上下文中有效。"""

    data: BinaryIO
    size: int
    content_type: str
    sha256: str


@dataclass(frozen=True)
class FileByteRange:
    """单段读取的位置和文件总长度。"""

    start: int
    end: int
    total: int


@dataclass(frozen=True)
class FileDownload:
    """文件读取结果，供调用方组织 HTTP 响应。"""

    content: bytes
    filename: str
    content_type: str
    byte_range: FileByteRange | None = None


class FileMetadataRepository(Protocol):
    """仓储使用调用方的事务。"""

    async def generated_output_state(self, task_id: str, ordinal: int) -> tuple[bool, bool]:
        """返回是否已经登记输出，以及是否需要测量时长。"""

    async def register_generated_output(self, task_id: str, ordinal: int, file_id: str) -> None:
        """委托任务服务登记已保存文件，不能交付时登记删除请求。"""

    async def get(self, file_id: str, *, for_update: bool = False) -> FileRecord | None:
        """查询文件，必要时取得行锁。"""

    async def add(self, record: FileRecord) -> None:
        """登记已完整存储的文件。"""

    async def project_exists(self, project_id: str) -> bool:
        """检查上传关联的项目。"""

    async def record_usage(
        self, file_id: str, *, project_id: str, chapter_id: str | None, usage_kind: str,
        source_ref: str | None,
    ) -> None:
        """在文件登记事务中委托业务服务记录用途。"""


class FileService(Protocol):
    """通过业务文件身份访问记录和字节。"""

    async def store_generated_output(
        self, task_id: str, ordinal: int, kind: str,
        open_source: Callable[[], AbstractAsyncContextManager[GeneratedOutputSource]],
    ) -> None:
        """恢复或保存产物，只有字节缺失时才打开来源。"""

    async def upload_file(self, request: FileUpload) -> FileRecord:
        """上传文件并登记文件身份和可选用途。"""

    async def download_file(self, file_id: str, byte_range: str | None = None) -> FileDownload:
        """读取指定文件的完整内容或单段字节。"""
