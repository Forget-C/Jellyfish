"""Describe and accept free canvas uploads over one scoped HTTP capability."""
from base64 import urlsafe_b64decode, urlsafe_b64encode
from hmac import compare_digest, digest
from time import time
from typing import Literal

from fastapi import HTTPException
from mcp.server.fastmcp import Context, FastMCP
from pydantic import BaseModel, ValidationError
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException
from starlette.requests import ClientDisconnect, Request
from starlette.responses import JSONResponse

from app.canvas_mcp.tools import CanvasRef, canvas_session, mcp_session
from app.core.identity import Principal
from app.schemas.canvas_files import CanvasUploadRequest
from app.services.generation_canvas.file_upload import lookup_upload, save_upload, validate_upload_type
from app.services.generation_canvas.store import CanvasStore


UPLOAD_PATH = '/mcp/uploads'
UPLOAD_ROUTE_NAME = 'canvas_mcp_upload'
_UPLOAD_FIELD = 'file'
_UPLOAD_HEADER = 'X-Jellyfish-Upload-Token'
_EXPIRY_SECONDS = 15 * 60
_MULTIPART_OVERHEAD = 16 * 1024


class CanvasUploadPending(BaseModel):
    """Send one multipart file to the supplied path with these headers."""

    kind: Literal['pending'] = 'pending'
    upload_path: str
    method: Literal['POST'] = 'POST'
    file_field: Literal['file'] = _UPLOAD_FIELD
    headers: dict[str, str]
    expires_in_seconds: int = _EXPIRY_SECONDS


class CanvasUploadComplete(BaseModel):
    """The stable file identity usable on a content card."""

    kind: Literal['complete'] = 'complete'
    file_id: str


class _UploadTicket(BaseModel):
    tenant_id: str
    user_id: str
    canvas_id: str
    upload: CanvasUploadRequest
    expires_at: int


class _BoundedUploadRequest(Request):
    def __init__(self, request: Request, size: int):
        super().__init__(request.scope, request.receive)
        self._limit = size + _MULTIPART_OVERHEAD

    async def stream(self):
        received = 0
        try:
            async for chunk in super().stream():
                received += len(chunk)
                if received > self._limit:
                    raise MultiPartException('Upload exceeds the declared content length')
                yield chunk
        except ClientDisconnect as error:
            # Starlette closes partially spooled files when multipart parsing fails.
            raise MultiPartException('Upload interrupted') from error


class CanvasUploadEndpoint:
    """Sign the exact prepared metadata and verify it before reading multipart bytes."""

    def __init__(self, secret: str):
        self._signing_key = digest(secret.encode(), b'jellyfish-canvas-upload', 'sha256')

    def issue(self, canvas_id: str, upload: CanvasUploadRequest, principal: Principal) -> str:
        ticket = _UploadTicket(
            tenant_id=principal.membership.tenant_id, user_id=principal.user.user_id,
            canvas_id=canvas_id, upload=upload, expires_at=int(time()) + _EXPIRY_SECONDS,
        )
        text = urlsafe_b64encode(ticket.model_dump_json().encode())
        return f'{text.decode()}.{digest(self._signing_key, text, "sha256").hex()}'

    def _verify(self, token: str) -> _UploadTicket:
        text, _, signature = token.partition('.')
        expected = digest(self._signing_key, text.encode(), 'sha256').hex()
        if not compare_digest(expected.encode(), signature.encode()):
            raise HTTPException(401, 'Invalid canvas upload token')
        try:
            ticket = _UploadTicket.model_validate_json(urlsafe_b64decode(text))
        except (ValidationError, ValueError) as error:
            raise HTTPException(401, 'Invalid canvas upload token') from error
        if ticket.expires_at <= time():
            raise HTTPException(401, 'Canvas upload token expired')
        return ticket

    async def receive(self, request: Request) -> JSONResponse:
        ticket = self._verify(request.headers.get(_UPLOAD_HEADER, ''))
        bounded = _BoundedUploadRequest(request, ticket.upload.size_bytes)
        async with bounded.form(max_files=1, max_fields=0) as form:
            upload = form.get(_UPLOAD_FIELD)
            if not isinstance(upload, UploadFile):
                raise HTTPException(422, 'A multipart file is required')
            async with mcp_session() as db:
                principal = db.access.principal
                if (ticket.tenant_id, ticket.user_id) != (principal.membership.tenant_id, principal.user.user_id):
                    raise HTTPException(403, 'Canvas upload scope changed')
                if ticket.expires_at <= time():
                    raise HTTPException(401, 'Canvas upload token expired')
                file_id = await save_upload(db, ticket.canvas_id, ticket.upload, data=upload.file, size=upload.size)
        return JSONResponse(CanvasUploadComplete(file_id=file_id).model_dump(), headers={'Cache-Control': 'no-store'})


def register(server: FastMCP, endpoint: CanvasUploadEndpoint) -> None:
    """Expose upload preparation and retry lookup."""

    @server.tool()
    async def canvas_prepare_upload(
        canvas_ref: CanvasRef, upload: CanvasUploadRequest, ctx: Context,
    ) -> CanvasUploadPending | CanvasUploadComplete:
        """Prepare local media upload to a free canvas. Reuse the same request to find a completed upload."""
        async with canvas_session() as db:
            principal = db.access.principal
            validate_upload_type(upload)
            await CanvasStore(db, None).ensure_access(canvas_ref.canvas_id)
            existing = await lookup_upload(db, canvas_ref.canvas_id, upload)
        if existing is not None:
            return CanvasUploadComplete(file_id=existing)
        request = ctx.request_context.request
        return CanvasUploadPending(
            upload_path=request.url_for(UPLOAD_ROUTE_NAME).path,
            headers={_UPLOAD_HEADER: endpoint.issue(canvas_ref.canvas_id, upload, principal)},
        )
