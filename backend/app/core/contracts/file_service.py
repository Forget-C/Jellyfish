"""业务文件服务和文件元数据仓储的接口。"""

from collections.abc import Awaitable, Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
from datetime import datetime
from typing import BinaryIO, Literal, Protocol, TypedDict

from app.models.types import FileType


class FileUploadError(ValueError):
    """上传请求没有提供有效文件。"""


class FileNotFound(LookupError):
    """请求的文件、内容或关联目标不存在。"""


class FileDeleted(LookupError):
    """文件已申请删除或已删除。"""


class FileConflict(ValueError):
    """文件归属或使用状态阻止当前操作。"""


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
    width: int | None = None
    height: int | None = None
    delete_storage_failed: bool = False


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
    position_ids: set[str] | None = None
    delete_storage_failed: bool = False


@dataclass(frozen=True)
class FileView:
    """供业务调用方展示的文件信息及访问地址。"""

    id: str
    type: FileType
    name: str
    thumbnail: str
    tags: list[str]
    deleted: bool
    width: int | None = None
    height: int | None = None
    deletion_status: Literal["pending", "deleted"] | None = None
    delete_storage_failed: bool = False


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


@dataclass(frozen=True)
class PendingFileDeletion:
    """已受理文件及引用其任一对象的文件 ID（包含自身）。"""

    id: str
    reference_ids: tuple[str, ...]
    keys: tuple[str, ...]


class FileMetadataRepository(Protocol):
    """仓储使用调用方的事务。"""

    async def generated_output_state(self, task_id: str, ordinal: int) -> tuple[bool, str | None]:
        """返回是否已登记输出及待登记任务的实际目标类型。"""

    async def register_generated_output(self, task_id: str, ordinal: int, file_id: str) -> None:
        """委托任务服务登记已保存文件，失去执行资格则回滚当前登记。"""

    async def get(self, file_id: str, *, for_update: bool = False) -> FileRecord | None:
        """查询文件，必要时取得行锁。"""

    async def list_files(self, query: FileListQuery) -> tuple[list[FileRecord], int]:
        """查询未删除的文件，返回当前页及符合条件的记录总数。"""

    async def get_with_usages(self, file_id: str) -> tuple[FileRecord, list[FileUsageRecord]] | None:
        """读取文件记录及其已登记的用途。"""

    async def update(self, file_id: str, changes: FilePatch) -> FileRecord:
        """在持有文件行锁的事务中更新业务字段。"""

    async def add(self, record: FileRecord, *, upload: FileUpload | None = None) -> None:
        """登记已完整存储的文件。"""

    async def project_exists(self, project_id: str) -> bool:
        """检查上传关联的项目。"""

    async def record_usage(
        self, file_id: str, *, project_id: str, chapter_id: str | None, usage_kind: str,
        source_ref: str | None,
    ) -> None:
        """在文件登记事务中委托业务服务记录用途。"""

    async def require_unreferenced(
        self, record: FileRecord, *, project_id: str | None = None, ignored_usage_ids: tuple[int, ...] = (),
    ) -> None:
        """移除只检查本项目的其他引用；永久删除检查租户内全部引用。"""

    async def mark_delete_requested(self, file_id: str, at: datetime) -> None:
        """登记已通过引用检查的删除请求。"""

    async def upload_retention_ids(self, file_id: str, project_id: str) -> tuple[int, ...]:
        """读取指定项目持有的上传保留关系。"""

    async def remove_upload_retention(self, usage_ids: tuple[int, ...]) -> None:
        """移除已经校验过的一组上传保留关系。"""

    async def list_pending_deletions(self, *, after_id: str, limit: int) -> list[PendingFileDeletion]:
        """按文件 ID 分页读取已申请、未完成的删除记录。"""

    async def deletion_keys(self, item: PendingFileDeletion) -> tuple[tuple[str, ...], dict[str, int | None]] | None:
        """复核引用并给出本件应清理的对象，已完成或无法核实返回 None。"""

    async def record_deletion_sizes(self, file_id: str, sizes: dict[str, int | None]) -> None:
        """在发出 DELETE 前持久化长度，重启时只按键覆盖，不累加。"""

    async def mark_delete_storage_failed(self, file_id: str) -> None:
        """记录未完成的存储操作，不保存供应商错误。"""

    async def mark_deleted(self, file_id: str, at: datetime) -> None:
        """条件更新尚待记账的记录，保留文件及历史关系。"""

    async def has_registered_key(self, key: str) -> bool:
        """检查逻辑 key 是否已登记为原件或缩略图。"""

    async def has_active_task(self, task_id: str) -> bool:
        """检查任务是否还可能登记生成产物。"""


class FileService(Protocol):
    """通过业务文件身份访问记录和字节。"""

    async def store_generated_output(
        self, task_id: str, ordinal: int, kind: str,
        open_source: Callable[[], AbstractAsyncContextManager[GeneratedOutputSource]],
        *, authorize: Callable[[], Awaitable[None]], verify_image: bool = False,
    ) -> None:
        """恢复或保存产物，只有字节缺失时才打开来源。"""

    async def upload_file(self, request: FileUpload) -> FileView:
        """上传文件并登记文件身份和可选用途。"""

    async def download_file(
        self, file_id: str, byte_range: str | None = None, *, thumbnail: bool = False,
    ) -> FileDownload:
        """读取获准的原件或其登记缩略图，支持单段字节。"""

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

    async def request_delete(self, file_id: str) -> None:
        """检查归属和引用并登记删除请求。"""

    async def release_upload_retention(self, file_id: str, project_id: str) -> None:
        """释放指定项目的上传保留关系。"""

    async def cleanup_once(
        self, *, after_id: str, limit: int,
        lock_objects: Callable[[tuple[str, ...]], AbstractAsyncContextManager[bool]],
    ) -> str:
        """处理一页已登记删除并返回下一轮的起点。"""

    async def cleanup_orphans_once(
        self, *, prefix: str, cursor: str | None, limit: int, on_deleted: Callable[[str], None],
    ) -> str | None:
        """扫描已获授权的前缀并返回续页游标，每次删除成功后即时通知调用方。"""
