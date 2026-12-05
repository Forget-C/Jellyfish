"""Prepare an exact set of canvas originals for native browser download."""

from dataclasses import dataclass
from hashlib import sha256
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
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import storage
from app.core.contracts.storage import StorageFailure
from app.models.studio import FileItem
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.files import canvas_file_origins
from app.services.generation_canvas.store import CanvasStore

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


def _export_root() -> Path:
    root = Path(gettempdir()) / 'jellyfish-canvas-exports'
    root.mkdir(mode=0o700, exist_ok=True)
    return root


def _scope_key(project_id: str, canvas_id: str) -> str:
    return sha256(json.dumps([project_id, canvas_id]).encode()).hexdigest()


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


async def _scoped_originals(db: AsyncSession, project_id: str, canvas_id: str,
                            file_ids: list[str]) -> list[ExportOriginal]:
    canvas = await CanvasStore(db, project_id).get(canvas_id)
    origins = await canvas_file_origins(db, canvas)
    if any(file_id not in origins for file_id in file_ids):
        raise diagnostic('CANVAS_EXPORT_SCOPE', '所选文件中有文件不属于当前画布', {}, status=404, blocks=[])

    records = {}
    for offset in range(0, len(file_ids), 1000):
        rows = await db.scalars(select(FileItem).where(FileItem.id.in_(file_ids[offset:offset + 1000])))
        records.update({file.id: file for file in rows})
    originals = []
    for file_id in file_ids:
        file = records.get(file_id)
        if file is None or file.deleted_at or file.delete_requested_at:
            raise _unavailable(file_id, file.name if file else file_id)
        originals.append(ExportOriginal(file.id, file.name, file.storage_key, file.content_type))
    return originals


async def _write_original(original: ExportOriginal, target: BinaryIO) -> None:
    try:
        await storage.storage_backend.copy_file_to(key=original.key, target=target)
    except (StorageFailure, OSError) as exc:
        raise _unavailable(original.id, original.name) from exc


async def prepare_canvas_export(db: AsyncSession, project_id: str, canvas_id: str, file_ids: list[str]) -> str:
    """Publish a token only after all the originally selected bytes have been read."""
    originals = await _scoped_originals(db, project_id, canvas_id, list(dict.fromkeys(file_ids)))
    await db.rollback()
    root = _export_root()
    await to_thread.run_sync(_remove_expired, root)
    download_id = uuid4().hex
    prefix = f'{_scope_key(project_id, canvas_id)}-{download_id}'
    building = root / f'{prefix}.part'
    ready = root / prefix
    building.mkdir(mode=0o700)
    try:
        target = building / 'content'
        names: set[str] = set()
        if len(originals) == 1:
            original = originals[0]
            name = _export_name(original, names)
            media_type = original.media_type
            with target.open('wb') as content:
                await _write_original(original, content)
        else:
            name = _ARCHIVE_NAME
            media_type = 'application/zip'
            with ZipFile(target, 'w') as archive:
                for original in originals:
                    with archive.open(_export_name(original, names), 'w', force_zip64=True) as entry:
                        await _write_original(original, entry)
        (building / 'metadata.json').write_text(json.dumps([name, media_type]), encoding='utf-8')
        utime(building)
        building.rename(ready)
    finally:
        rmtree(building, ignore_errors=True)
    return download_id


async def claim_canvas_export(db: AsyncSession, project_id: str, canvas_id: str,
                              download_id: str) -> PreparedDownload:
    await CanvasStore(db, project_id).get(canvas_id)
    if not re.fullmatch(r'[a-f0-9]{32}', download_id):
        raise HTTPException(404, '下载已失效，请重新导出')
    root = _export_root()
    ready = root / f'{_scope_key(project_id, canvas_id)}-{download_id}'
    claimed = ready.with_suffix('.download')
    try:
        if time() - ready.stat().st_mtime >= CANVAS_EXPORT_EXPIRY_SECONDS:
            raise FileNotFoundError
        ready.rename(claimed)
        utime(claimed)
        name, media_type = json.loads((claimed / 'metadata.json').read_text(encoding='utf-8'))
    except FileNotFoundError as exc:
        raise HTTPException(404, '下载已失效，请重新导出') from exc
    return PreparedDownload(claimed, name, media_type)


def release_canvas_export(download: PreparedDownload) -> None:
    rmtree(download.folder, ignore_errors=True)
