"""业务文件服务和文件元数据仓储的接口。"""

from dataclasses import dataclass, field
from datetime import datetime
from typing import BinaryIO, Protocol, TypedDict

from app.models.types import FileType


class FileUploadError(ValueError):
    """上传请求没有提供有效文件。"""


class FileNotFound(LookupError):
    """请求的文件、内容或关联目标不存在。"""


class FileDeleted(LookupError):
    """文件已申请删除或已删除。"""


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
class FileListQuery:
    """文件目录的查询范围、排序和分页。"""

    q: str | None = None
    order: str | None = None
    is_desc: bool = False
    page: int = 1
    page_size: int = 10
    project_id: str | None = None
    file_type: FileType | None = None
    chapter_title: str | None = None


@dataclass(frozen=True)
class FileView:
    """供业务调用方展示的文件信息及访问地址。"""

    id: str
    type: FileType
    name: str
    thumbnail: str
    tags: list[str]
    deleted: bool


@dataclass(frozen=True)
class FileUsageRecord:
    """文件详情关联的已登记用途。"""

    id: int
    file_id: str
    project_id: str | None
    chapter_id: str | None
    usage_kind: str
    source_ref: str


@dataclass(frozen=True)
class FileUsageUpdate:
    """通过文件更新请求登记或修改一条用途。"""

    project_id: str
    chapter_id: str | None
    usage_kind: str
    source_ref: str | None


class FilePatch(TypedDict, total=False):
    """只写入请求明确提供的可修改字段。"""

    name: str | None
    tags: list[str] | None


@dataclass(frozen=True)
class FileStorageInfo:
    """保留存储详情所需的兼容诊断字段。"""

    key: str
    url: str
    size: int | None
    content_type: str | None
    etag: str | None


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

    async def get(self, file_id: str, *, for_update: bool = False) -> FileRecord | None:
        """查询文件，必要时取得行锁。"""

    async def list_files(self, query: FileListQuery) -> tuple[list[FileRecord], int]:
        """查询未删除的文件，返回当前页及符合条件的记录总数。"""

    async def get_with_usages(self, file_id: str) -> tuple[FileRecord, list[FileUsageRecord]] | None:
        """读取文件记录及其已登记的用途。"""

    async def update(self, file_id: str, changes: FilePatch) -> FileRecord:
        """在持有文件行锁的事务中更新业务字段。"""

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

    async def upload_file(self, request: FileUpload) -> FileView:
        """上传文件并登记文件身份和可选用途。"""

    async def download_file(self, file_id: str, byte_range: str | None = None) -> FileDownload:
        """读取指定文件的完整内容或单段字节。"""

    async def list_files(self, query: FileListQuery) -> tuple[list[FileView], int]:
        """查询可见文件，返回当前页和总数。"""

    async def get_file(self, file_id: str) -> tuple[FileView, list[FileUsageRecord]]:
        """读取文件信息和已有用途，包含已删除文件。"""

    async def update_file(
        self, file_id: str, changes: FilePatch, *, usage: FileUsageUpdate | None = None,
    ) -> FileView:
        """更新文件信息，并在同一事务登记可选用途。"""

    async def get_storage_info(self, file_id: str) -> FileStorageInfo:
        """查询可用文件的存储诊断信息。"""
