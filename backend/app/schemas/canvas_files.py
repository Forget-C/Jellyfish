"""Metadata returned by the canvas media browser."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.models.types import FileType
from app.schemas.common import PaginatedData


class CanvasFileSource(BaseModel):
    card_id: str
    name: str
    deleted: bool


CanvasFileUsageFilter = Literal['in_use', 'unused']
CanvasFileUsageReason = Literal[
    'current_output', 'card_content', 'selection', 'reference_image', 'adopted_input',
    'first_frame', 'last_frame', 'key_frame', 'subject_reference', 'ordinary_reference',
]


class CanvasFileUsage(BaseModel):
    card_id: str
    name: str
    reasons: list[CanvasFileUsageReason]


class CanvasFileRead(BaseModel):
    file_id: str
    name: str
    media_type: FileType
    created_at: datetime
    thumbnail: str | None = None
    sources: list[CanvasFileSource]
    used_by: list[CanvasFileUsage]


class CanvasFilePage(PaginatedData[CanvasFileRead]):
    sources: list[CanvasFileSource]


class CanvasFileSelection(BaseModel):
    file_ids: list[str]


CanvasFileId = Annotated[str, Field(min_length=1, max_length=64)]


class CanvasFileExportRequest(BaseModel):
    file_ids: list[CanvasFileId] = Field(min_length=1)


class CanvasFileExportReady(BaseModel):
    download_path: str


class CanvasUploadRequest(BaseModel):
    """Local media identity agreed before the client sends its bytes."""

    request_id: Annotated[str, Field(min_length=1, max_length=64)]
    filename: Annotated[str, Field(min_length=1, max_length=255, pattern=r'^[^/\\\x00-\x1f]+$')]
    media_type: FileType
    size_bytes: Annotated[int, Field(gt=0)]
    sha256: Annotated[str, Field(pattern=r'^[a-f0-9]{64}$')]
