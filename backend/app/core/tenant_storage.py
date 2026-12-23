"""限定 StorageBackend 的逻辑目录，保留单用户部署的既有对象位置。"""

from dataclasses import dataclass, replace
from typing import BinaryIO, Protocol

from app.core.contracts.storage import StorageBackend, StorageFailure, StorageFileInfo


class StorageScope(Protocol):
    """用户成员或受限维护会话提供目录归属，不为维护任务构造用户。"""

    @property
    def tenant_id(self) -> str:
        """当前租户的稳定标识。"""



_LEGACY_DIRECTORIES = ("files/", "generated/", "previews/")
_DELIVERY_DIRECTORIES = ("provider-references/v1/sha256/",)
_INTERNAL_DIRECTORIES = (*_LEGACY_DIRECTORIES, "cache/", "temporary/")


def scoped_key(membership: StorageScope, key: str, *, delivery: bool = False, listing: bool = False) -> str:
    """仅存储适配层使用，按可信成员解析内部或交付目录。"""
    allowed = _DELIVERY_DIRECTORIES if delivery else _INTERNAL_DIRECTORIES
    path = key.removesuffix("/") if listing else key
    if (
        not key.startswith(allowed)
        or not path.isprintable()
        or any(char in path for char in "\\%?#")
        or any(part in {"", ".", ".."} for part in path.split("/"))
    ):
        raise StorageFailure("对象路径不在允许范围内")
    if membership.tenant_id == "default" and (delivery or key.startswith(_LEGACY_DIRECTORIES)):
        return key
    # 将任意合法租户标识编码为单个目录段，避免斜杠和相对路径改变范围。
    segment = bytes(membership.tenant_id, "utf-8").hex()
    return f"tenants/{segment}/{key}"


@dataclass(frozen=True)
class TenantStorageBackend:
    """由访问层绑定可信成员。对象读写仍需调用方核实业务权限。"""

    _backend: StorageBackend
    _membership: StorageScope
    delivery: bool = False

    def _key(self, key: str, *, listing: bool = False) -> str:
        return scoped_key(self._membership, key, delivery=self.delivery, listing=listing)

    async def upload_file(
        self, *, key: str, data: bytes | BinaryIO, content_type: str | None = None,
        sha256: str | None = None,
    ) -> None:
        await self._backend.upload_file(
            key=self._key(key), data=data, content_type=content_type, sha256=sha256,
        )

    async def download_file(self, *, key: str, max_bytes: int | None = None) -> bytes:
        return await self._backend.download_file(key=self._key(key), max_bytes=max_bytes)

    async def copy_file_to(self, *, key: str, target: BinaryIO) -> None:
        await self._backend.copy_file_to(key=self._key(key), target=target)

    async def get_file_info(self, *, key: str) -> StorageFileInfo:
        return replace(await self._backend.get_file_info(key=self._key(key)), key=key)

    async def delete_file(self, *, key: str) -> None:
        await self._backend.delete_file(key=self._key(key))

    def get_file_url(self, key: str) -> str:
        return self._backend.get_file_url(self._key(key))

    async def list_files_page(
        self, *, prefix: str, cursor: str | None = None, limit: int = 100,
    ) -> tuple[list[StorageFileInfo], str | None]:
        """仅枚举明确目录，按原逻辑 key 返回，游标由存储提供方处理。"""
        physical_prefix = self._key(prefix, listing=True)
        items, next_cursor = await self._backend.list_files_page(
            prefix=physical_prefix, cursor=cursor, limit=limit,
        )
        page = []
        for item in items:
            if not item.key.startswith(physical_prefix):
                raise StorageFailure("存储返回了范围外的对象")
            key = prefix + item.key.removeprefix(physical_prefix)
            if self._key(key) != item.key:
                raise StorageFailure("存储对象路径不一致")
            page.append(replace(item, key=key))
        return page, next_cursor
