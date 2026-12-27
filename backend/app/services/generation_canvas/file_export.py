"""Prepare an exact set of canvas originals for native browser download."""

from dataclasses import asdict, dataclass
from hashlib import file_digest, sha256
from mimetypes import guess_extension
from os import utime
from pathlib import Path
import json
import re
from shutil import rmtree
from tempfile import gettempdir
from time import time
from typing import BinaryIO
from uuid import uuid4
from zipfile import ZipFile

from anyio import to_thread
from fastapi import HTTPException
from sqlalchemy import select

from app.core.identity import IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser
from app.core.permissions import PermissionUnavailable
from app.core.tenant_access import TenantAsyncSession
from app.core.contracts.storage import StorageFailure
from app.models.studio import FileItem
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.files import canvas_file_origins
from app.services.generation_canvas.store import CanvasStore
from app.services.studio.file_access import file_condition
from app.services.studio.file_scope import FREE_CANVAS_MCP
from app.services.studio.project_access import require_project

CANVAS_EXPORT_EXPIRY_SECONDS = 15 * 60
_STALE_WORK_SECONDS = 24 * 60 * 60
_ARCHIVE_NAME = '画布文件.zip'


@dataclass(frozen=True)
class PreparedDownload:
    folder: Path
    name: str
    media_type: str

    @property
    def path(self) -> Path:
        return self.folder / 'content'


@dataclass(frozen=True)
class ExportOriginal:
    id: str
    name: str
    key: str
    media_type: str
    created_at: str
    canvas_created_at: str
    content_hash: str | None


def _export_root() -> Path:
    root = Path(gettempdir()) / 'jellyfish-canvas-exports'
    root.mkdir(mode=0o700, exist_ok=True)
    return root


def _scope_key(db: TenantAsyncSession, project_id: str, canvas_id: str) -> str:
    """只在原租户、原发起人及原画布范围内定位一次性下载。"""
    principal = db.access.principal
    scope = [principal.membership.tenant_id, principal.user.user_id, project_id, canvas_id]
    return sha256(json.dumps(scope).encode()).hexdigest()


def _remove_expired(root: Path) -> None:
    now = time()
    for folder in root.iterdir():
        try:
            # An independent request may still be building or streaming a large export.
            expiry = _STALE_WORK_SECONDS if folder.suffix in {'.part', '.download'} else CANVAS_EXPORT_EXPIRY_SECONDS
            if now - folder.stat().st_mtime > expiry:
                rmtree(folder, ignore_errors=True)
        except FileNotFoundError:
            continue


def _export_name(media: ExportOriginal, used: set[str]) -> str:
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f\x7f]', '_', media.name).strip(' .')
    extension = Path(media.key).suffix
    if not re.fullmatch(r'\.[A-Za-z0-9]{1,12}', extension):
        extension = guess_extension(media.media_type) or ''
    if extension and name.casefold().endswith(extension.casefold()):
        name = name[:-len(extension)]
    stem = name.strip(' .')[:120] or media.id
    candidate = stem + extension
    suffix = 2
    while candidate.casefold() in used:
        candidate = f'{stem} ({suffix}){extension}'
        suffix += 1
    used.add(candidate.casefold())
    return candidate


def _unavailable(file_id: str, name: str) -> HTTPException:
    return diagnostic('CANVAS_EXPORT_FILE_UNAVAILABLE', f'无法读取原件：{name}',
                      {'file_id': file_id, 'file_name': name}, status=409, blocks=[])


async def _scoped_originals(db: TenantAsyncSession, project_id: str, canvas_id: str,
                            file_ids: list[str]) -> list[ExportOriginal]:
    canvas = await CanvasStore(db, project_id).get(canvas_id)
    origins = await canvas_file_origins(db, canvas, include_external=True)
    if any(file_id not in origins for file_id in file_ids):
        raise diagnostic('CANVAS_EXPORT_SCOPE', '所选文件中有文件不属于当前画布', {}, status=404, blocks=[])

    visible = await file_condition(db)
    records = {}
    for offset in range(0, len(file_ids), 1000):
        rows = await db.scalars(select(FileItem).where(visible, FileItem.id.in_(file_ids[offset:offset + 1000])))
        records.update({file.id: file for file in rows})
    originals = []
    for file_id in file_ids:
        file = records.get(file_id)
        if file is None:
            raise diagnostic('CANVAS_EXPORT_SCOPE', '所选文件中有文件不属于当前画布', {}, status=404, blocks=[])
        if file.deleted_at or file.delete_requested_at:
            raise _unavailable(file_id, file.name)
        originals.append(ExportOriginal(file.id, file.name, file.storage_key, file.content_type,
                                        file.created_at.isoformat(), canvas.created_at.isoformat(), file.content_hash))
    return originals


class _DigestWriter:
    """导出与领取均按实际字节校验，兼容旧对象没有元数据摘要的情形。"""

    def __init__(self, target: BinaryIO | None):
        self.target = target
        self.digest = sha256()

    def write(self, data: bytes) -> int:
        self.digest.update(data)
        return self.target.write(data) if self.target is not None else len(data)


def _content_digest(path: Path) -> str:
    with path.open('rb') as content:
        return file_digest(content, 'sha256').hexdigest()


async def _write_original(db: TenantAsyncSession, original: ExportOriginal, target: BinaryIO | None = None) -> str:
    writer = _DigestWriter(target)
    try:
        await db.access.storage.copy_file_to(key=original.key, target=writer)
        return writer.digest.hexdigest()
    except (StorageFailure, OSError) as exc:
        raise _unavailable(original.id, original.name) from exc


async def _recheck_export(db: TenantAsyncSession, project_id: str, canvas_id: str,
                          originals: list[ExportOriginal]) -> None:
    """存储传输期间不持有数据库事务。发布及领取前重查成员资格和原始目标。"""
    try:
        await db.access.verify_member()
    except (InvalidMembership, MissingIdentity, UnknownUser) as exc:
        raise HTTPException(404, '下载已失效，请重新导出') from exc
    except IdentityUnavailable as exc:
        raise PermissionUnavailable from exc
    if project_id:
        await require_project(db, project_id, 'read')
    current = await _scoped_originals(db, project_id, canvas_id, [item.id for item in originals])
    if current != originals:
        raise HTTPException(404, '下载已失效，请重新导出')


async def prepare_canvas_export(db: TenantAsyncSession, project_id: str, canvas_id: str, file_ids: list[str],
                                *, mcp_scope: str | None = None) -> str:
    """Publish a token only after all the originally selected bytes have been read."""
    originals = await _scoped_originals(db, project_id, canvas_id, list(dict.fromkeys(file_ids)))
    await db.rollback()
    root = _export_root()
    await to_thread.run_sync(_remove_expired, root)
    download_id = uuid4().hex
    prefix = f'{_scope_key(db, project_id, canvas_id)}-{download_id}'
    building = root / f'{prefix}.part'
    ready = root / prefix
    building.mkdir(mode=0o700)
    try:
        target = building / 'content'
        names: set[str] = set()
        digests = []
        if len(originals) == 1:
            original = originals[0]
            name = _export_name(original, names)
            media_type = original.media_type
            with target.open('wb') as content:
                digests.append(await _write_original(db, original, content))
        else:
            name = _ARCHIVE_NAME
            media_type = 'application/zip'
            with ZipFile(target, 'w') as archive:
                for original in originals:
                    with archive.open(_export_name(original, names), 'w', force_zip64=True) as entry:
                        digests.append(await _write_original(db, original, entry))
        checksum = digests[0] if len(originals) == 1 else await to_thread.run_sync(_content_digest, target)
        await _recheck_export(db, project_id, canvas_id, originals)
        manifest = dict(name=name, media_type=media_type, mcp=mcp_scope,
                        originals=[asdict(item) for item in originals], digests=digests, checksum=checksum,
                        expires=time() + CANVAS_EXPORT_EXPIRY_SECONDS)
        (building / 'metadata.json').write_text(json.dumps(manifest), encoding='utf-8')
        utime(building)
        building.rename(ready)
    finally:
        rmtree(building, ignore_errors=True)
    return download_id


async def claim_canvas_export(db: TenantAsyncSession, project_id: str, canvas_id: str,
                              download_id: str, *, mcp_scope: str | None = None) -> PreparedDownload:
    """重查当前项目、画布及原件，核对后通过原子改名确保只交付一次。"""
    if not re.fullmatch(r'[a-f0-9]{32}', download_id):
        raise HTTPException(404, '下载已失效，请重新导出')
    ready = _export_root() / f'{_scope_key(db, project_id, canvas_id)}-{download_id}'
    claimed = ready.with_suffix('.download')
    try:
        manifest = json.loads((ready / 'metadata.json').read_text(encoding='utf-8'))
        if time() >= manifest['expires']:
            raise FileNotFoundError
        if manifest['mcp']:
            if manifest['mcp'] != mcp_scope:
                raise FileNotFoundError
            db.info[FREE_CANVAS_MCP] = True
        ids = [item['id'] for item in manifest['originals']]
        originals = await _scoped_originals(db, project_id, canvas_id, ids)
        if [asdict(item) for item in originals] != manifest['originals']:
            raise FileNotFoundError
        await db.rollback()
        for item, digest in zip(originals, manifest['digests'], strict=True):
            if await _write_original(db, item) != digest:
                raise FileNotFoundError
        if await to_thread.run_sync(_content_digest, ready / 'content') != manifest['checksum']:
            raise FileNotFoundError
        await _recheck_export(db, project_id, canvas_id, originals)
        if time() >= manifest['expires']:
            raise FileNotFoundError
        download = PreparedDownload(claimed, manifest['name'], manifest['media_type'])
        ready.rename(claimed)
        utime(claimed)
    except (OSError, ValueError, KeyError, TypeError, HTTPException) as exc:
        raise HTTPException(404, '下载已失效，请重新导出') from exc
    return download


def release_canvas_export(download: PreparedDownload) -> None:
    rmtree(download.folder, ignore_errors=True)
