"""媒体执行准备、文件收取和业务交付；网络等待始终位于数据库事务之外。"""

from __future__ import annotations

import base64
import hashlib
import mimetypes
import subprocess
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from tempfile import NamedTemporaryFile, SpooledTemporaryFile
from typing import cast, get_args

import anyio
import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core import storage
from app.core.contracts.file_service import GeneratedOutputSource, InvalidGeneratedOutput
from app.core.contracts.generation import APPEARANCE_IMAGE_TARGETS, FrozenGenerationConfig, GenerationTargetKind, ResolvedGenerationSnapshot
from app.core.contracts.media import ImageMediaInput, VideoMediaInput
from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.core.contracts.provider import ProviderConfig, ProviderKey
from app.core.contracts.storage import StorageBackend, StorageFailure, StoredFileMissing
from app.core.tenant_access import TenantAccess
from app.core.contracts.provider_media import CanvasProviderVideoInput, MediaResult, ProviderImageInput, ProviderImageReference, ProviderVideoFrames, ProviderVideoInput, ProviderVideoSubject
from app.core.integrations.media_provider import ProviderDataError
from app.core.integrations.model_capabilities import require_media_operation
from app.core.integrations.image_capabilities import prepare_image_options
from app.core.integrations.video_capabilities import validate_video_declaration
from app.models.llm import ModelCategoryKey
from app.models.task import Task, TaskInput, TaskOutput
from app.models.studio_prompts_files_timeline import FileItem
from app.services.directing.media import probe_duration
from app.services.generation.task_snapshot import restore_snapshot
from app.services.generation.publishers import AssetImagePublisher
from app.services.llm.task_execution import frozen_model_basis, resolve_task_model_execution
from app.services.studio.file_access import file_condition
from app.services.studio.files import build_file_service, read_generated_image
from app.services.studio.file_scope import project_private_file_ids, requires_private_file_filter


class MediaSourceRequired(Exception):
    """本地尚无完整原件，需要重新查询已受理任务的下载位置。"""


class MediaPreparationFailed(ProviderDataError):
    """已采用的素材未能准备完成；尚未提交供应商任务。"""


class MediaTrackingInterrupted(ProviderDataError):
    """The submitted task remains a remote fact, but local tracking cannot continue."""

    def __init__(self, reason: str):
        super().__init__(f"{reason}，本地跟踪中断，远端任务可能仍在执行")


async def restore_media_config(
    sessions: async_sessionmaker[AsyncSession], task: Task, *, tracking: bool = False,
) -> ProviderConfig:
    """校验固定路由并取得执行或轮询所需的当前凭据。"""
    try:
        frozen = FrozenGenerationConfig.model_validate(task.input_snapshot.get('execution_config'))
        if frozen.provider_key not in get_args(ProviderKey) or not frozen.base_url:
            raise ValueError("invalid media route")
    except ValueError as error:
        # 校验异常可能带原始凭据，只向任务记录写入固定摘要。
        raise ProviderDataError("媒体任务缺少有效的供应商配置快照，请重新提交") from error
    provider = cast(ProviderKey, frozen.provider_key)
    basis = frozen_model_basis(frozen)
    category = ModelCategoryKey.image if task.kind == "image_generation" else ModelCategoryKey.video
    async with sessions() as db:
        try:
            config = await resolve_task_model_execution(db, basis, category, verify_model=not tracking)
        except ProviderDataError as error:
            reasons = {
                "task_provider_unavailable": "供应商配置不可用",
                "task_provider_route_changed": "供应商类型已变化",
                "task_provider_endpoint_changed": "供应商服务地址已变化",
                "task_model_unavailable": "模型配置不可用",
                "task_model_binding_changed": "模型归属或类别已变化",
                "task_model_name_changed": "模型型号已变化",
            }
            reason = reasons.get(str(error), "任务执行配置不可用")
            if tracking:
                raise MediaTrackingInterrupted(reason) from error
            raise ProviderDataError(reason) from error
    return ProviderConfig(provider=provider, api_key=config.api_key, base_url=config.base_url, api_secret=config.api_secret)


async def load_media_inputs(db: AsyncSession, task: Task, *, archiving: bool = False) -> tuple[ResolvedGenerationSnapshot, dict[str, FileItem]]:
    """在首次执行或显式重试前校验输入文件，并重建完整生成输入。"""
    if task.target_type == "actor_portrait" and not archiving:
        from app.services.studio.portrait_delivery import portrait_input_available
        if not await portrait_input_available(db, task):
            raise ProviderDataError("portrait_target_unavailable")
    relations = list(await db.scalars(select(TaskInput).where(TaskInput.task_id == task.id)))
    file_ids = {item.file_id for item in relations}
    # MCP 受理后的关联可能已改变，实际取材和每次签发前重查。
    if requires_private_file_filter(task) and await project_private_file_ids(db, file_ids):
        raise ProviderDataError("input_file_missing")
    files = list(await db.scalars(select(FileItem).where(
        FileItem.id.in_(file_ids), await file_condition(db),
    ))) if relations else []
    by_id = {file.id: file for file in files}
    if any(item.file_id not in by_id for item in relations):
        raise ProviderDataError("input_file_missing")
    if any(file.deleted_at is not None or file.delete_requested_at is not None for file in files):
        raise ProviderDataError("input_file_deleted")
    if task.target_type in APPEARANCE_IMAGE_TARGETS:
        from app.services.studio.asset_access import require_candidate_reference
        for file_id in sorted(file_ids):
            try:
                await require_candidate_reference(db, task.project_id, file_id)
            except HTTPException as exc:
                raise ProviderDataError("input_file_missing") from exc
    snapshot = restore_snapshot(task, [(item, by_id[item.file_id]) for item in relations])
    return snapshot, by_id


_REFERENCE_VIDEO_MAX_BYTES = 300 * 1024 * 1024


async def _reference_video_duration(file: FileItem, backend: StorageBackend) -> int:
    """Use trusted recorded duration or probe the seekable local copy."""
    if file.duration_ms is not None:
        return file.duration_ms
    with NamedTemporaryFile() as target:
        await backend.copy_file_to(key=file.storage_key, target=target)
        if not 0 < target.tell() <= _REFERENCE_VIDEO_MAX_BYTES:
            raise ValueError("参考视频单段大小必须在 300 MB 以内")
        target.flush()
        return await anyio.to_thread.run_sync(lambda: probe_duration(target, mov_path=target.name))


async def _validate_reference_video_files(model: str | None, files: list[FileItem], backend: StorageBackend) -> dict[str, str]:
    """Check local format, size and single/combined duration before signing."""
    limit = 20_000 if model == "kling-4.0-flash" else 30_000
    total_duration = 0
    types = {}
    for file in files:
        try:
            mime = file.content_type
            if not mime or mime == "application/octet-stream":
                mime = mimetypes.guess_type(file.storage_key)[0]
            if mime not in {"video/mp4", "video/quicktime"}:
                raise ValueError("参考视频需要 MP4 或 MOV 格式")
            size = file.size_bytes
            if size is None:
                size = (await backend.get_file_info(key=file.storage_key)).size
            if size is None or not 0 < size <= _REFERENCE_VIDEO_MAX_BYTES:
                raise ValueError("参考视频单段大小必须在 300 MB 以内")
            try:
                duration = await _reference_video_duration(file, backend)
            except (subprocess.SubprocessError, OSError, KeyError, TypeError) as error:
                raise ValueError("无法读取参考视频时长") from error
            if not 3000 <= duration <= limit:
                raise ValueError(f"参考视频单段时长须在 3 至 {limit // 1000} 秒之间")
            total_duration += duration
            types[file.id] = mime
        except (StorageFailure, ValueError) as error:
            raise MediaPreparationFailed(f"视频素材准备失败（{file.name}）：{error}") from None
    if total_duration > limit:
        raise MediaPreparationFailed(f"参考视频总时长不能超过 {limit // 1000} 秒")
    return types


async def build_media_input(
    task: Task, snapshot: ResolvedGenerationSnapshot, files: dict[str, FileItem], *,
    access: TenantAccess, authorize: Callable[[], Awaitable[None]] | None = None,
) -> ProviderImageInput | ProviderVideoInput:
    """下载输入文件并构造执行期契约，调用方必须已退出数据库会话。"""
    backend = access.storage
    urls = {}
    media = snapshot.media
    references = list(media.reference_videos) if isinstance(media, VideoMediaInput) else []
    if isinstance(media, VideoMediaInput) and media.base_video:
        references.append(media.base_video)
    signed_types = await _validate_reference_video_files(
        task.input_snapshot.get("model_name"), [files[ref.file_id] for ref in references], backend,
    )
    for file in files.values():
        if file.id in signed_types:
            try:
                if authorize is None:
                    raise StorageFailure("缺少素材交付授权")
                urls[file.id] = await storage.prepare_provider_media_url(
                    membership=access.principal.membership, key=file.storage_key,
                    authorize=authorize, content_type=signed_types[file.id], expected_hash=file.content_hash,
                )
            except StorageFailure as error:
                raise MediaPreparationFailed(f"视频素材准备失败（{file.name}）：{error}") from None
            continue
        content = await backend.download_file(key=file.storage_key)
        if not content:
            raise ProviderDataError("input_file_empty")
        content_type = file.content_type
        if not content_type or content_type == "application/octet-stream":
            content_type = mimetypes.guess_type(file.storage_key)[0]
            if not content_type:
                content_type = (await backend.get_file_info(key=file.storage_key)).content_type
        if not content_type or not content_type.startswith(f"{file.type}/"):
            raise ProviderDataError("input_file_type_mismatch")
        urls[file.id] = f"data:{content_type};base64,{base64.b64encode(content).decode('ascii')}"
    model_name = task.input_snapshot.get("model_name")
    if not model_name:
        raise ProviderDataError("model_name_missing")
    operation = snapshot.operation_input
    if task.kind == "image_generation":
        media = snapshot.media
        if media is not None and not isinstance(media, ImageMediaInput):
            raise ProviderDataError("image_references_invalid")
        image = ProviderImageInput(
            prompt=snapshot.execution_prompt, model=model_name, n=operation.count,
            target_ratio=operation.target_ratio, resolution_profile=operation.resolution_profile,
            size=operation.size, seed=operation.seed, watermark=operation.watermark,
            purpose="asset_image" if snapshot.canonical_target.kind in (
                GenerationTargetKind.asset_image_slot, *APPEARANCE_IMAGE_TARGETS,
            ) else "video_reference",
            images=[ProviderImageReference(image_url=urls[ref.file_id]) for ref in sorted(media.references, key=lambda ref: ref.ordinal)] if media else [],
        )
        if snapshot.execution_config:
            profile = ModelCapabilityProfile.model_validate(snapshot.execution_config.capability_profile or {})
            key = snapshot.execution_config.provider_key
            effective = require_media_operation(key, model_name, profile, "image_generation")
            return prepare_image_options(key, image, effective.image_modes)
        return image
    media = snapshot.media
    if media is not None and not isinstance(media, VideoMediaInput):
        raise ProviderDataError("video_references_invalid")
    frames = ProviderVideoFrames()
    subjects = []
    if media:
        frames = ProviderVideoFrames(
            first_frame=urls[media.frames.first.file_id] if media.frames.first else None,
            last_frame=urls[media.frames.last.file_id] if media.frames.last else None,
            key_frames=[urls[ref.file_id] for ref in sorted(media.frames.keys, key=lambda ref: ref.ordinal)],
        )
        for subject in media.subjects:
            refs = sorted(subject.media, key=lambda ref: ref.ordinal)
            subjects.append(ProviderVideoSubject(name=subject.name,
                images=[urls[ref.file_id] for ref in refs if ref.media_kind == "image"],
                videos=[urls[ref.file_id] for ref in refs if ref.media_kind == "video"],
            ))
    canvas_submission = task.target_type == "canvas_node"
    video_input = CanvasProviderVideoInput if canvas_submission else ProviderVideoInput
    video = video_input(prompt=snapshot.execution_prompt, model=model_name, ratio=operation.ratio,
                               seconds=operation.seconds, seed=operation.seed, resolution=operation.resolution,
                               base_video=urls[media.base_video.file_id] if media and media.base_video else None,
                               reference_videos=[urls[r.file_id] for r in sorted(media.reference_videos, key=lambda r: r.ordinal)] if media else [],
                               reference_images=[urls[r.file_id] for r in sorted(media.reference_images, key=lambda r: r.ordinal)] if media else [],
                               audio=operation.audio, frame_references=frames, subject_references=subjects)
    config = snapshot.execution_config
    if config:
        profile = ModelCapabilityProfile.model_validate(config.capability_profile or {})
        video_profile = ModelCapabilityProfile() if canvas_submission else profile
        effective = require_media_operation(config.provider_key, model_name, video_profile, "video_generation")
        validate_video_declaration(config.provider_key, video, effective.video_modes, canvas_submission=canvas_submission)
    return video


async def retained_appearance(storage_backend: StorageBackend, task_id: str) -> MediaResult | None:
    """上传已完成但登记前中断时，核实同租户、原任务第一个输出的留存字节。"""
    key = f"generated/{task_id}/0"
    try:
        info = await storage_backend.get_file_info(key=key)
        data = await read_generated_image(storage_backend, key, info.size, info.sha256)
    except (StoredFileMissing, InvalidGeneratedOutput):
        # 仅跳过已确认缺失或损坏的留存，权限和存储故障仍向上传递。
        return None
    return MediaResult(b64_json=base64.b64encode(data).decode("ascii"))


@asynccontextmanager
async def _authorized_download(client, output, authorize):
    """每次重定向都重新核权，沿用 HTTPX 的跳转地址与跨域请求头处理。"""
    request = client.build_request("GET", output.url, headers=output.headers)
    for _ in range(client.max_redirects + 1):
        await authorize()
        response = await client.send(request, stream=True, follow_redirects=False)
        try:
            if response.next_request is None:
                yield response
                return
            request = response.next_request
        finally:
            await response.aclose()
    raise ProviderDataError("provider_output_too_many_redirects")


@asynccontextmanager
async def _open_media_output(
    client: httpx.AsyncClient, kind: str, output: MediaResult | None, authorize: Callable[[], Awaitable[None]],
) -> AsyncIterator[GeneratedOutputSource]:
    """按需读取供应商内容并同时计算 SHA-256，保留可重读的二进制流。"""
    content_type = "image/png" if kind == "image_generation" else "video/mp4"
    with SpooledTemporaryFile(max_size=8 * 1024 * 1024) as target:
        digest = hashlib.sha256()
        size = 0
        if output is None:
            raise MediaSourceRequired
        if output.b64_json:
            content = base64.b64decode(output.b64_json, validate=True)
            target.write(content)
            digest.update(content)
            size = len(content)
        elif output.url:
            async with _authorized_download(client, output, authorize) as response:
                response.raise_for_status()
                content_type = response.headers.get("content-type", content_type).split(";", 1)[0]
                async for chunk in response.aiter_bytes():
                    target.write(chunk)
                    digest.update(chunk)
                    size += len(chunk)
        else:
            raise ProviderDataError("provider_output_data_missing")
        target.seek(0)
        yield GeneratedOutputSource(target, size, content_type, digest.hexdigest())


async def store_media_output(
    sessions: async_sessionmaker[AsyncSession], client: httpx.AsyncClient, *,
    task_id: str, ordinal: int, kind: str, output: MediaResult | None, authorize: Callable[[], Awaitable[None]],
    verify_image: bool = False,
) -> None:
    """将供应商内容来源交给文件服务，保持现有任务错误语义。"""
    try:
        async with sessions() as db:
            await build_file_service(db).store_generated_output(
                task_id, ordinal, kind, lambda: _open_media_output(client, kind, output, authorize), authorize=authorize,
                verify_image=verify_image,
            )
    except InvalidGeneratedOutput as error:
        raise ProviderDataError(str(error)) from error


async def _portrait_files(db, task_id, *, lock):
    """收取和发布分别读取同一任务的不可变文件身份。"""
    from app.services.studio.files import require_available_file

    result = await db.get(TaskOutput, (task_id, 0), with_for_update=lock, populate_existing=True)
    if not result:
        raise ProviderDataError("output_file_missing")
    inputs = set(await db.scalars(select(TaskInput.file_id).where(TaskInput.task_id == task_id)))
    return [await require_available_file(db, file_id=file_id, expected_type="image", lock=lock)
            for file_id in [result.file_id, *sorted(inputs)]]


async def prepare_portrait_files(access: TenantAccess, task_id: str):
    """归档完成后释放读取事务，再检查存储和解码。交付时仅复核登记与版本。"""
    from app.services.studio.character_looks import verify_image_storage
    from app.services.studio.image_upload import image_format

    def versions(files):
        return [(item.id, item.storage_key, item.size_bytes, item.content_hash) for item in files]

    async with access.session() as db:
        archived = await _portrait_files(db, task_id, lock=False)
        expected = versions(archived)
    output, *references = archived
    inputs_available = True
    try:
        for item in references:
            await verify_image_storage(access.storage, item)
    except HTTPException as error:
        if error.status_code != 409:
            raise
        inputs_available = False
    data = await access.storage.download_file(key=output.storage_key)
    if len(data) != output.size_bytes or (output.content_hash and hashlib.sha256(data).hexdigest() != output.content_hash):
        raise ProviderDataError("stored_output_incomplete")
    await anyio.to_thread.run_sync(image_format, data)

    async def verify(db, task):
        if task.id != task_id or versions(await _portrait_files(db, task.id, lock=True)) != expected:
            raise ProviderDataError("stored_output_changed")
        return inputs_available

    return verify


async def prepare_portrait_delivery(access: TenantAccess, task_id: str):
    """自动交付与补交都只能发布至原任务指定的目标。"""
    verify = await prepare_portrait_files(access, task_id)

    async def publish(db, task):
        if not await verify(db, task):
            # 提供方已有结果。与成员失效一样保留归档，只拒绝写入造型。
            artifact = await db.get(TaskOutput, (task.id, 0))
            if artifact.delivery_status is None:
                artifact.delivery_status = "conflicted"
                artifact.delivery_reason = "reference_unavailable"
            return
        if task.target_type == "actor_portrait":
            from app.services.studio.portrait_delivery import publish_portrait
            await publish_portrait(db, task, await db.get(TaskOutput, (task.id, 0)))
        else:
            await deliver_media(db, task)

    return publish


async def deliver_media(db: AsyncSession, task: Task) -> None:
    """仅在 TaskService.finish 持有任务锁的事务中进行业务 CAS 发布。"""
    relations = (await db.execute(select(TaskInput, FileItem).join(FileItem, FileItem.id == TaskInput.file_id)
                                 .where(TaskInput.task_id == task.id))).all()
    snapshot = restore_snapshot(task, relations)
    outputs = list(await db.scalars(select(TaskOutput).where(TaskOutput.task_id == task.id)))
    if snapshot.canonical_target.kind == GenerationTargetKind.canvas_node:
        # Formal ResultSet/current publication is part of TaskService's terminal canvas fact hook.
        for output in outputs:
            output.delivery_status = 'published'
            output.delivery_reason = 'canvas_history'
        return
    if snapshot.canonical_target.kind == GenerationTargetKind.directing_unit:
        from app.services.directing.store import DirectingStore

        store = DirectingStore(db, task.project_id)
        for output in outputs:
            await store.register_take(prompt_revision_id=snapshot.prompt_revision_id, task_id=task.id,
                                      output_ordinal=output.ordinal, delivery_task=task)
            output.delivery_status = "published"
            output.delivery_reason = "candidate_take"
        return
    if snapshot.canonical_target.kind == GenerationTargetKind.directing_image:
        from app.services.directing.store import DirectingStore
        from app.services.studio.file_usages import upsert_file_usage

        store = DirectingStore(db, task.project_id)
        design = await store.revision(task.target_id, kind="design", confirmed=True)
        sequence = await store.sequence(design.sequence_id)
        for output in outputs:
            await upsert_file_usage(db, file_id=output.file_id, project_id=task.project_id, chapter_id=sequence.chapter_id,
                usage_kind="directing_reference", source_ref="image-task:" + task.id)
            output.delivery_status = "published"
            output.delivery_reason = "candidate_reference"
        return
    if snapshot.canonical_target.kind in (
        GenerationTargetKind.appearance_candidate, GenerationTargetKind.library_appearance_candidate,
    ):
        # 归档由任务输出关系保证，明确采用前不发布到演员。
        for output in outputs:
            output.delivery_status = "skipped"
            output.delivery_reason = "appearance_candidate"
        return
    if task.target_type == "actor_image_slot" and not snapshot.operation_input.save_as_candidate:
        # 旧演员仍可查回成图，原槽位写入另需当前档案更新权。
        from app.services.studio.asset_access import require_portrait_access
        try:
            await require_portrait_access(db, task.project_id)
        except HTTPException as error:
            if error.status_code != 403:
                raise
            for output in outputs:
                if output.delivery_status is None:
                    output.delivery_status = "conflicted"
                    output.delivery_reason = "portrait_delivery_unavailable"
            return
    publishers = {
        GenerationTargetKind.asset_image_slot: AssetImagePublisher,
    }
    publisher = publishers.get(snapshot.canonical_target.kind)
    if publisher is None:
        for output in outputs:
            output.delivery_status = "skipped"
            output.delivery_reason = "experiment_result"
        return
    await publisher().publish_terminal(db, snapshot=snapshot, artifacts=outputs)
