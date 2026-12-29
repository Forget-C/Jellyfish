"""项目归属、结构校验与原子 CAS 保存集中在此边界。"""
import hashlib
import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import uuid4
from typing import TYPE_CHECKING
from fastapi import HTTPException
from sqlalchemy import LargeBinary, cast, delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from app.services.studio.file_scope import FREE_CANVAS_MCP, project_private_file_ids
from app.services.chapters.explanations import explanation_basis
from app.core.tenant_access import TenantAsyncSession, request_initiator
from app.core.contracts.canvas_catalog import CanvasCatalog
from app.core.contracts.task import TERMINAL_TASK_STATUSES
from app.models.directing import Sequence
from app.models.generation_canvas import CanvasCheckReport, CanvasSaveReceipt, GenerationCanvas
from app.models.studio_projects import ShootingPlan
from app.models.studio import Chapter, FileItem, FileUsage, Project
from app.services.studio.file_access import file_condition
from app.models.task import Task
from app.schemas.generation_canvas import (
    CanvasCompiledInput, CanvasCreate, CanvasDiagnostic, CanvasDocument, CanvasFixedSource, CanvasModelCapability, CanvasRead,
    CanvasSave, CanvasSummary, CanvasSceneAssociation, CreativeBasisCard, ModelCard,
)
from app.services.common import get_or_404
from app.services.generation_canvas.assistant_lifecycle import clear_removed_canvas_assistant_records, require_assistant_idle
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.capabilities import model_capability

if TYPE_CHECKING:
    from app.schemas.canvas_assistant_draft import CanvasDraftSave
    from app.services.directing.storyboard_save import StoryboardSaveEvidence
    from app.services.generation_canvas.document_save import PreparedDocument



trace_canvas_save = None


@dataclass(frozen=True)
class SceneCanvasSeed:
    """场次入口校验后的初始依据与归属，与画布在同一事务内保存。"""

    sequence_id: str | None
    basis: CreativeBasisCard
    fixed_source: CanvasFixedSource
    canvas_id: str | None = None


def free_canvas_scope(db: TenantAsyncSession):
    """首页和画布列表都在排序前精确匹配创建人，管理员可管理本租户的自由画布。"""
    principal = db.access.principal
    if not principal.membership.is_tenant_admin:
        return (cast(GenerationCanvas.owner_user_id, LargeBinary) == principal.user.user_id.encode(),)
    return ()


async def filter_canvas_covers(db: AsyncSession, summaries):
    """封面仅为展示引用，每次读取摘要都按当前文件访问依据核实。"""
    covers = {summary.cover_file_id for summary in summaries if summary.cover_file_id}
    if not covers:
        return
    visible = set(await db.scalars(select(FileItem.id).where(
        FileItem.id.in_(covers), await file_condition(db),
        FileItem.deleted_at.is_(None), FileItem.delete_requested_at.is_(None))))
    if db.info.get(FREE_CANVAS_MCP):
        visible.difference_update(await project_private_file_ids(db, covers))
    for summary in summaries:
        if summary.cover_file_id not in visible:
            summary.cover_file_id = None


class CanvasStore:
    """按真实归属读取，文档写入及回执由调用方事务共同提交。"""
    def __init__(self, db: AsyncSession, project_id: str | None):
        self.db = db
        self.project_id = project_id or None

    def _owner_scope(self):
        return free_canvas_scope(self.db) if self.project_id is None else ()

    async def summaries(self, *, q: str, page: int, page_size: int) -> tuple[list[CanvasSummary], int]:
        """按归属和名称筛选摘要，稳定分页且不读取或排序大文档。"""
        scope = [*self._owner_scope(), GenerationCanvas.project_id == self.project_id,
                 GenerationCanvas.kind == ('scene' if self.project_id else 'free')]
        if q.strip():
            # 名称检索也与排序隔离，避免 JSON 条件使 MySQL 携带文档排序。
            matches = list((await self.db.scalars(select(GenerationCanvas.id).where(*scope,
                GenerationCanvas.document['name'].as_string().contains(q.strip(), autoescape=True)))).all())
            scope.append(GenerationCanvas.id.in_(matches))
        total = await self.db.scalar(select(func.count()).select_from(GenerationCanvas).where(*scope))
        ids = list((await self.db.scalars(select(GenerationCanvas.id).where(*scope)
            .order_by(GenerationCanvas.updated_at.desc(), GenerationCanvas.id.desc())
            .offset((page - 1) * page_size).limit(page_size))).all())
        if not ids:
            return [], total
        # JSON 摘要单独读取，避免 MySQL 将大文档带入排序缓冲。
        rows = (await self.db.execute(select(GenerationCanvas.id, GenerationCanvas.revision, GenerationCanvas.updated_at,
            GenerationCanvas.document['name'].as_string().label('name'),
            GenerationCanvas.document['cover_file_id'].as_string().label('cover_file_id'))
            .where(GenerationCanvas.id.in_(ids)))).all()
        summaries = {row.id: CanvasSummary.model_validate(row._mapping) for row in rows}
        await filter_canvas_covers(self.db, summaries.values())
        return [summaries[canvas_id] for canvas_id in ids if canvas_id in summaries], total

    async def rename(self, canvas_id: str, name: str, expected_revision: int) -> CanvasRead:
        """重命名复用完整保存与 CAS，避免覆盖其他编辑器的新修订。"""
        current = await self.read(canvas_id)
        document = current.document.model_copy(update={'name': name})
        await self.save(canvas_id, CanvasSave(request_id=uuid4().hex, expected_revision=expected_revision,
                                             document=document.model_dump()))
        return await self.read(canvas_id)

    async def list(self) -> list[GenerationCanvas]:
        """列出项目画布，沿用现有项目存在性边界。"""
        if self.project_id is not None:
            await get_or_404(self.db, Project, self.project_id, detail="Project not found")
        # 仅让轻量 ID 参与排序，避免大 JSON 文档耗尽 MySQL 排序缓冲。
        ids = list((await self.db.scalars(select(GenerationCanvas.id).where(
            *self._owner_scope(), GenerationCanvas.project_id == self.project_id, GenerationCanvas.kind != 'creating').order_by(GenerationCanvas.created_at, GenerationCanvas.id))).all())
        return [await self.get(canvas_id) for canvas_id in ids]

    def _canvas_scope(self, canvas_id: str):
        return (GenerationCanvas.id == canvas_id, GenerationCanvas.project_id == self.project_id, *self._owner_scope())

    def _check_canvas_kind(self, kind: str | None) -> None:
        if kind != ('scene' if self.project_id else 'free'):
            raise HTTPException(404, 'Canvas not found')

    async def get(self, canvas_id: str, *, lock: bool = False) -> GenerationCanvas:
        """锁住文档行后再读回执，使同画布的竞争请求按数据库顺序核实。"""
        identity = self._canvas_scope(canvas_id)
        stmt = select(GenerationCanvas).where(*identity)
        if lock:
            if self.db.get_bind().dialect.name == 'sqlite':
                # SQLite ignores FOR UPDATE; acquire its writer lock before
                # reading the mutation basis, without changing the document.
                await self.db.execute(update(GenerationCanvas).where(*identity)
                                      .values(revision=GenerationCanvas.revision, updated_at=GenerationCanvas.updated_at)
                                      .execution_options(synchronize_session=False))
            stmt = stmt.with_for_update().execution_options(populate_existing=True)
        canvas = await self.db.scalar(stmt)
        if canvas is None or canvas.id != canvas_id or canvas.project_id != self.project_id:
            raise HTTPException(404, 'Canvas not found')
        self._check_canvas_kind(canvas.kind)
        if self.db.info.get(FREE_CANVAS_MCP):
            from app.services.generation_canvas.saved_media import collect_media_references, require_external_canvas_media
            await require_external_canvas_media(self.db, collect_media_references(CanvasDocument.model_validate(canvas.document)))
        return canvas

    async def ensure_access(self, canvas_id: str) -> None:
        """Apply the same scope and canvas-kind checks used by reads."""
        row = (await self.db.execute(select(GenerationCanvas.id, GenerationCanvas.project_id, GenerationCanvas.kind)
                                     .where(*self._canvas_scope(canvas_id)))).one_or_none()
        if row is None or row.id != canvas_id or row.project_id != self.project_id:
            raise HTTPException(404, 'Canvas not found')
        self._check_canvas_kind(row.kind)

    async def read(self, canvas_id: str) -> CanvasRead:
        """附带固定依据的新鲜度，普通画布仍只读取自身文档。"""
        canvas = await self.get(canvas_id)
        document = CanvasDocument.model_validate(canvas.document)
        from app.services.generation_canvas.allowed_cards import validate_canvas_cards
        validate_canvas_cards(canvas, document)
        source = document.fixed_source
        source_changed = None
        if source:
            chapter = await self.db.scalar(select(Chapter).where(
                Chapter.id == source.chapter_id, Chapter.project_id == self.project_id))
            source_changed = (chapter is None or hashlib.sha256(chapter.raw_text.encode()).hexdigest() != source.chapter_version
                              or (not source.whole_chapter and source.source_explanations != explanation_basis(chapter)['items']))
        undo_revision = None
        if source and source.shooting_plan_id:
            plan = await self.db.get(ShootingPlan, (source.chapter_id, source.shooting_plan_id))
            if plan and plan.first_delivery and plan.first_delivery["canvas_id"] == canvas.id:
                undo_revision = (plan.delivery_snapshot or {}).get("undo", {}).get("revision")
        return CanvasRead(id=canvas.id, project_id=canvas.project_id, revision=canvas.revision,
                          delivery_undo_revision=undo_revision,
                          document=document, source_changed=source_changed, scene=await self._scene_association(canvas))

    async def catalog(self, canvas_id: str) -> CanvasCatalog:
        """根据已核实的画布种类读取卡片及连接策略。"""
        from app.services.generation_canvas.catalog import canvas_catalog

        canvas = await self.get(canvas_id)
        return canvas_catalog(kind=canvas.kind)

    async def model_capability(self, canvas_id: str, model_id: str) -> CanvasModelCapability:
        """先核实画布范围，再读取模型能力。"""
        await self.get(canvas_id)
        return await model_capability(self.db, model_id)

    async def create_free(self, command: CanvasCreate) -> CanvasRead:
        """从自由画布入口创建并返回可编辑文档。"""
        canvas = await self.create(command.name)
        return CanvasRead(id=canvas.id, revision=canvas.revision, document=CanvasDocument.model_validate(canvas.document))

    async def _scene_association(self, canvas: GenerationCanvas) -> CanvasSceneAssociation | None:
        """只有画布、场次和章节确实同属当前项目时才返回关联。"""
        if not canvas.sequence_id:
            return None
        row = (await self.db.execute(select(Sequence.chapter_id, Sequence.is_current).join(
            Chapter, Chapter.id == Sequence.chapter_id).where(
            Sequence.id == canvas.sequence_id, Chapter.project_id == canvas.project_id))).one_or_none()
        if row is None:
            return None
        return CanvasSceneAssociation(chapter_id=row.chapter_id, sequence_id=canvas.sequence_id, is_current=row.is_current)

    async def create(self, name: str, *, scene: SceneCanvasSeed | None = None, canvas_id: str | None = None) -> GenerationCanvas:
        """建立共同文档和运行事件头，场次入口可提供已校验的固定依据。"""
        if self.project_id is not None:
            await get_or_404(self.db, Project, self.project_id, detail="Project not found")
        canvas_id = scene.canvas_id if scene and scene.canvas_id else canvas_id or uuid4().hex
        document = CanvasDocument(id=canvas_id, project_id=self.project_id, name=name,
                                  cards=[scene.basis] if scene else [],
                                  display_titles=({f'card:{scene.basis.id}': '章节原文'}
                                                  if scene and scene.fixed_source.whole_chapter else {}),
                                  fixed_source=scene.fixed_source if scene else None)
        canvas = GenerationCanvas(id=canvas_id, project_id=self.project_id, owner_user_id=request_initiator(self.db),
                                  sequence_id=scene.sequence_id if scene else None, kind='scene' if self.project_id else 'free',
                                  document=document.model_dump(), revision=0,
                                  card_types={scene.basis.id: scene.basis.type} if scene else {})
        if scene and scene.sequence_id:
            # Scene admission is serialized by the caller. Keep even equal clock readings ordered.
            previous = await self.db.scalar(select(func.max(GenerationCanvas.created_at)).where(
                GenerationCanvas.project_id == self.project_id, GenerationCanvas.sequence_id == scene.sequence_id))
            now = datetime.now(UTC).replace(tzinfo=None)
            canvas.created_at = max(now, previous.replace(tzinfo=None) + timedelta(microseconds=1)) if previous else now
        self.db.add(canvas)
        await self.db.flush()
        from app.models.generation_canvas import CanvasEventHead
        self.db.add(CanvasEventHead(canvas_id=canvas_id))
        await self.db.flush()
        return canvas

    async def read_free_draft(self, canvas_id: str) -> CanvasRead:
        """新建入口允许刷新未落库的草稿。普通详情仍对缺失的画布返回 404。"""
        if await self.db.get(GenerationCanvas, canvas_id) is not None:
            return await self.read(canvas_id)
        return CanvasRead(id=canvas_id, revision=-1, document=CanvasDocument(id=canvas_id, name='未命名画布'))

    async def save_free_draft(self, canvas_id: str, command: 'CanvasDraftSave') -> dict:
        """首次写入与正文校验共用事务；重复提交只接受原请求的回执。"""
        if command.expected_revision != 0:
            raise diagnostic('REVISION_CONFLICT', '新画布必须从初始修订保存', {'canvas_id': canvas_id}, status=409)
        digest = self.command_digest(command.model_dump(exclude={'request_id'}))
        try:
            canvas = await self.create('未命名画布', canvas_id=canvas_id)
        except IntegrityError:
            # 此入口的第一个写操作是插入唯一画布身份。竞争方提交后核实原回执。
            await self.db.rollback()
            await self.get(canvas_id, lock=True)
            receipt = await self.save_receipt(canvas_id, command.request_id, digest)
            if receipt:
                return receipt
            raise diagnostic('REVISION_CONFLICT', '画布已创建，请重新读取', {'canvas_id': canvas_id}, status=409) from None
        from app.services.generation_canvas.assistant_draft import attach_draft_conversation, prepare_draft_approval
        document = await prepare_draft_approval(self, canvas, command)
        write = command.model_copy(update={'document': document}) if document is not None else command
        receipt = await self._write(canvas, write, digest, creating=not (command.start_assistant or bool(command.assistant and command.assistant.turns)),
                                    include_document=document is not None)
        await attach_draft_conversation(self, command, receipt)
        return receipt

    async def save(self, canvas_id: str, command: CanvasSave) -> dict:
        """原回执优先于当前 revision；CAS 与回执在同一外层事务内落库。"""
        canvas = await self.get(canvas_id, lock=True)
        digest = self.command_digest(command.model_dump(exclude={'request_id'}))
        receipt = await self.save_receipt(canvas_id, command.request_id, digest)
        if receipt:
            return receipt
        return await self._write(canvas, command, digest)

    @staticmethod
    def command_digest(body: dict) -> str:
        """Hash a normalized command, independent of its receipt identity."""
        return hashlib.sha256(json.dumps(body, sort_keys=True, separators=(',', ':'),
                                        ensure_ascii=False).encode()).hexdigest()

    async def save_receipt(self, canvas_id: str, request_id: str, digest: str | None = None) -> dict | None:
        """查询已授权画布的回执，重放时同时核实请求摘要。"""
        receipt = await self.db.get(CanvasSaveReceipt, (canvas_id, request_id))
        if receipt and (receipt.initiator_user_id != request_initiator(self.db)
                        or receipt.request_id != request_id or receipt.canvas_id != canvas_id):
            raise diagnostic('IDEMPOTENCY_CONFLICT', '请求身份已被占用', {'canvas_id': canvas_id}, status=409)
        if receipt and digest is not None and receipt.request_hash != digest:
            raise diagnostic('IDEMPOTENCY_CONFLICT', '请求身份已用于其他正文', {'canvas_id': canvas_id}, status=409)
        return receipt.response if receipt else None

    async def lookup_save(self, canvas_id: str, command: 'CanvasDraftSave') -> dict | None:
        """只核对普通保存或草稿首次保存，缺失回执不能证明在途请求未生效。"""
        await self.ensure_access(canvas_id)
        digest = self.command_digest(command.model_dump(exclude={'request_id'}))
        return await self.save_receipt(canvas_id, command.request_id, digest)

    async def record_save_receipt(self, canvas_id: str, request_id: str, digest: str, response: dict) -> None:
        """在已锁定画布的事务内记录可重放结果。"""
        self.db.add(CanvasSaveReceipt(canvas_id=canvas_id, request_id=request_id, request_hash=digest,
                                      initiator_user_id=request_initiator(self.db), response=response))
        await self.db.flush()

    async def prepare_ordinary_document(self, canvas: GenerationCanvas, document: dict) -> 'PreparedDocument':
        """预演和普通保存共用解析、规范化和分镜准入。"""
        from app.services.directing.storyboard_save import require_ordinary_save
        from app.services.generation_canvas.document_save import prepare_document
        prepared = await prepare_document(self.db, self.project_id, canvas, document)
        await require_ordinary_save(self.db, canvas, prepared.previous_document, prepared.document)
        return prepared

    async def save_scene_application(self, canvas: GenerationCanvas, command: CanvasSave, digest: str,
                                     *, chapter_version: str, evidence: 'StoryboardSaveEvidence') -> CanvasRead:
        """Write the checked workbench plan using the ordinary save transaction."""
        result = await self._write(canvas, command, digest, chapter_version=chapter_version, evidence=evidence)
        return CanvasRead.model_validate(result['scene_canvas'])

    async def _sync_plan(self, previous: CanvasDocument, document: CanvasDocument, revision: int) -> None:
        """记录配对画布的主动清空与解除引用决定，改名时同步创作名称。"""
        source = previous.fixed_source
        if not source or not source.shooting_plan_id:
            return
        previous_cards = {card.id: card for card in previous.cards}
        decisions = {}
        for card in document.cards:
            old = previous_cards.get(card.id)
            if not old or card.type not in {"model.image", "model.video"}:
                continue
            if old.prompt.segments and not card.prompt.segments:
                decisions[card.id] = "正文已主动清空，请核对"
            if any(binding not in card.input_bindings for binding in old.input_bindings):
                decisions[card.id] = "已解除输入引用，请核对"
        if previous.name == document.name and not decisions:
            return
        if len(document.name) > 128:
            raise diagnostic('INVALID_CANVAS_NAME', '拍摄方案名称不能超过 128 个字符', {'path': ['name']})
        plan = await self.db.get(ShootingPlan, (source.chapter_id, source.shooting_plan_id), with_for_update=True)
        if not plan or not plan.first_delivery or plan.first_delivery["canvas_id"] != previous.id:
            raise HTTPException(409, "请核对方案与画布对应")
        if decisions:
            snapshot = plan.delivery_snapshot
            plan.delivery_snapshot = dict(snapshot, prompt_decisions={**snapshot.get("prompt_decisions", {}), **decisions})
        if previous.name == document.name:
            return
        plan.name = document.name
        plan.revision += 1
        snapshot = plan.delivery_snapshot
        # 不能让更早的画布编辑，或本次保存夹带的卡片修改，被后续改名掩盖。
        if (revision == snapshot.get("renamed_canvas_revision", plan.first_delivery["canvas_revision"])
                and previous.model_copy(update={"name": document.name}) == document):
            plan.delivery_snapshot = dict(snapshot, renamed_canvas_revision=revision + 1)

    async def _write(self, canvas: GenerationCanvas, command: CanvasSave, digest: str,
                     *, chapter_version: str | None = None, evidence: 'StoryboardSaveEvidence | None' = None,
                     creating: bool = False, include_document: bool = False, receipt_fields: dict | None = None) -> dict:
        canvas_id = canvas.id
        if canvas.revision != command.expected_revision:
            raise diagnostic('REVISION_CONFLICT', '服务端已有新修订，请重新读取', {'canvas_id': canvas_id}, status=409)
        from app.services.generation_canvas.checks import changed_check_connections
        from app.services.generation_canvas.document_save import prepare_document
        from app.services.generation_canvas.saved_media import replace_canvas_content_usages
        if evidence:
            prepared = await prepare_document(self.db, self.project_id, canvas, command.document,
                                             scene_sources=evidence.scene_sources,
                                             restored_continuity=evidence.restored_continuity)
        else:
            prepared = await self.prepare_ordinary_document(canvas, command.document)
        if creating and prepared.document == prepared.previous_document:
            raise diagnostic('EMPTY_CANVAS', '请先添加画布内容或修改设置', {'canvas_id': canvas_id})
        if canvas.sequence_id and prepared.document.name != prepared.previous_document.name and not prepared.document.name.strip():
            raise diagnostic('INVALID_CANVAS_NAME', '场次画布名称不能为空白', {'canvas_id': canvas_id, 'path': ['name']})
        # 备注不是媒体引用。只串行化发生变化的备注与删除核对，保留缺失原件的文字和其他编辑。
        old_notes = prepared.previous_document.material_notes or {}
        notes = prepared.document.material_notes or {}
        changed_notes = sorted(key for key in notes.keys() | old_notes.keys() if notes.get(key) != old_notes.get(key))
        if changed_notes:
            await self.db.execute(select(FileItem.id).where(FileItem.id.in_(changed_notes))
                                  .order_by(FileItem.id).with_for_update(read=True))
        await self._sync_plan(prepared.previous_document, prepared.document, command.expected_revision)
        previous = prepared.previous_document.storyboard
        if canvas.sequence_id and evidence is None and previous and previous.visual_continuity:
            from app.services.directing.storyboard_visual_continuity import retain_removed_visual_continuity
            await retain_removed_visual_continuity(self.db, prepared.previous_document, prepared.document, command.request_id)
        await replace_canvas_content_usages(self.db, self.project_id, canvas_id, prepared.media_references)
        changed = changed_check_connections(prepared.previous_document, prepared.document)
        check_edge_revisions = canvas.check_edge_revisions
        if changed:
            check_edge_revisions = {**(check_edge_revisions or {}), **dict.fromkeys(changed, command.expected_revision + 1)}
        result = await self.db.execute(update(GenerationCanvas).where(
            GenerationCanvas.id == canvas_id, GenerationCanvas.revision == command.expected_revision).values(
                document=prepared.document.model_dump(), revision=command.expected_revision + 1,
                card_types=prepared.identities, detached_proofs=prepared.detached_proofs, check_edge_revisions=check_edge_revisions))
        if result.rowcount != 1:
            raise diagnostic('REVISION_CONFLICT', '服务端已有新修订，请重新读取', {'canvas_id': canvas_id}, status=409)
        from app.services.generation_canvas.media_processing import enqueue_processing
        await enqueue_processing(self.db, self.project_id, prepared.document)
        response = {'request_id': command.request_id, 'canvas_id': canvas_id, 'revision': command.expected_revision + 1}
        if include_document:
            response['document'] = prepared.document.model_dump(mode='json')
        if chapter_version is not None:
            response['scene_canvas'] = CanvasRead(id=canvas_id, project_id=self.project_id,
                revision=response['revision'], document=prepared.document,
                source_changed=prepared.document.fixed_source.chapter_version != chapter_version,
                scene=await self._scene_association(canvas)).model_dump(mode='json')
        if evidence is not None:
            response.update(evidence.receipt_fields(prepared.previous_document, prepared.document))
        if receipt_fields is not None:
            response.update(receipt_fields)
        await self.record_save_receipt(canvas_id, command.request_id, digest, response)
        if trace_canvas_save:
            trace_canvas_save(prepared.previous_document, prepared.document, response["revision"])
        return response

    async def card_outputs(self, canvas_id: str, card_id: str):
        """返回已保存修订的单卡出口和直接候选，不形成实际采用。"""
        from app.schemas.generation_canvas import CanvasCardOutputs
        from app.services.generation_canvas.output_resolution import CanvasOutputContext
        from app.services.generation_canvas.current_state import CanvasCurrentState
        canvas = await self.get(canvas_id)
        document = CanvasDocument.model_validate(canvas.document)
        card = next((item for item in document.cards if item.id == card_id), None)
        if card is None:
            raise HTTPException(404, 'Card not found')
        context = CanvasOutputContext(document)
        published = await CanvasCurrentState(self.db, self.project_id).current_outputs(canvas, context=context)
        from app.services.generation_canvas.result_positions import known_result_positions
        sources = {edge.source_card for edge in context.incoming.get(card_id, ()) if isinstance(context.cards[edge.source_card], ModelCard)}
        known = await known_result_positions(self.db, canvas_id, sources)
        return CanvasCardOutputs(revision=canvas.revision, card_id=card_id,
            outputs=context.published_outputs(card.id, model_outputs=published),
            candidates=context.resolve_outputs(card_id, model_outputs=published, known_positions=known))

    async def compile_input(self, canvas_id: str, card_id: str) -> CanvasCompiledInput:
        """编译已保存内容；不受理任务，不发布尚未存在的模型输出。"""
        canvas = await self.get(canvas_id)
        return await self._compile_document(canvas, CanvasDocument.model_validate(canvas.document), card_id)

    async def compile_document(self, document: CanvasDocument, card_id: str, *,
                               draft: bool = False, expected_revision: int | None = None) -> CanvasCompiledInput:
        """编译调用方已核对的工作文档，检查所属画布与目标修订。"""
        canvas = await self.visible_basis(document, draft=draft, expected_revision=expected_revision)
        return await self._compile_document(canvas, document, card_id)

    async def visible_basis(self, document: CanvasDocument, *, draft: bool = False,
                            expected_revision: int | None = None) -> GenerationCanvas:
        """Resolve the authorized persistence basis for a caller's visible document."""
        if document.project_id != self.project_id:
            raise HTTPException(404, 'Canvas not found')
        if self.db.info.get(FREE_CANVAS_MCP):
            from app.services.generation_canvas.saved_media import collect_media_references, require_external_canvas_media
            await require_external_canvas_media(self.db, collect_media_references(document))
        if draft:
            if self.project_id or (await self.read_free_draft(document.id)).revision >= 0:
                raise diagnostic('REVISION_CONFLICT', '草稿已变化，请重新读取', {'canvas_id': document.id}, status=409)
            return GenerationCanvas(id=document.id, kind='free', revision=0, document=document.model_dump(mode='json'),
                                    card_types={card.id: card.type for card in document.cards}, detached_proofs={})
        canvas = await self.get(document.id)
        if expected_revision is not None and canvas.revision != expected_revision:
            raise diagnostic('REVISION_CONFLICT', '画布已变化，请重新读取', {'canvas_id': document.id}, status=409)
        return canvas

    async def _compile_document(self, canvas: GenerationCanvas, document: CanvasDocument,
                                card_id: str) -> CanvasCompiledInput:
        from app.services.generation_canvas.compiler import compile_card
        from app.services.generation_canvas.output_resolution import CanvasOutputContext
        card = next((card for card in document.cards if card.id == card_id), None)
        if not isinstance(card, ModelCard):
            raise HTTPException(404, 'Model card not found')
        capability = await model_capability(self.db, card.model_id) if card.model_id else None
        from app.services.generation_canvas.current_state import CanvasCurrentState
        context = CanvasOutputContext(document)
        outputs = await CanvasCurrentState(self.db, self.project_id).current_outputs(canvas, context=context)
        result = compile_card(document, card_id, model_outputs=outputs, capability=capability, context=context)
        result.revision = canvas.revision
        if card.prompt_basis:
            from app.services.generation_canvas.prompt_basis import review_basis
            result.prompt_basis_status = review_basis(document, card, outputs)
        if not card.model_id:
            result.diagnostics = list(result.diagnostics) + [CanvasDiagnostic(code='MODEL_REQUIRED', message='请选择模型',
                target={'card_id': card_id, 'path': ['model_id']}, blocks=['run'])]
            result.can_run = False
        return result

    async def delete(self, canvas_id: str, *, expected_revision: int) -> None:
        """删除前核实真实占用；历史、引用与文档在调用方事务内一起释放。"""
        canvas = await self.get(canvas_id, lock=True)
        if (canvas.document.get('fixed_source') or {}).get('shooting_plan_id'):
            raise HTTPException(409, '已交付的画布不能单独删除')
        await self.delete_record(canvas, expected_revision=expected_revision)

    async def delete_record(self, canvas: GenerationCanvas, *, expected_revision: int) -> None:
        """删除调用方已锁定且核实归属的记录；供普通删除与旧画布退出共用。"""
        canvas_id = canvas.id
        if canvas.revision != expected_revision:
            raise diagnostic('DELETE_REVISION_CHANGED', '画布已保存新修订，请重新核对并确认删除',
                             {'canvas_id': canvas_id}, status=409, blocks=['delete'])
        await self.require_idle(canvas)
        # Explicit child cleanup supports SQLite tests without relying on FK pragmas.
        from app.services.generation_canvas.runtime import delete_runtime
        from app.services.generation_canvas.saved_media import release_processed_media
        await delete_runtime(self.db, canvas_id)
        kinds = ['canvas_content', 'canvas_storyboard_source', 'canvas_assistant_attachment']
        if canvas.project_id:
            await release_processed_media(self.db, canvas)
        else:
            kinds.append('generation_upload')
        await clear_removed_canvas_assistant_records(self.db, self.project_id, [canvas_id])
        await self.db.execute(delete(CanvasCheckReport).where(CanvasCheckReport.canvas_id == canvas_id))
        await self.db.execute(delete(CanvasSaveReceipt).where(CanvasSaveReceipt.canvas_id == canvas_id))
        await self.db.execute(delete(FileUsage).where(
            FileUsage.project_id == self.project_id, FileUsage.usage_kind.in_(kinds),
            FileUsage.source_ref.like(f'{canvas_id}:%')))
        await self.db.delete(canvas)
        await self.db.flush()


    async def require_idle(self, canvas: GenerationCanvas) -> None:
        """画布删除、项目删除及维护清理共用活动任务门禁；调用方已锁定文档。"""
        canvas_id = canvas.id
        from app.models.generation_canvas import CanvasRunNode, CanvasScopeOccupancy
        # 配对作品撤下或整套删除会解除制作归属。停止本地跟踪不能证明远端已取消。
        if (canvas.document.get('fixed_source') or {}).get('shooting_plan_id'):
            uncertain = await self.db.scalar(select(CanvasRunNode.task_id).where(
                CanvasRunNode.canvas_id == canvas_id,
                CanvasRunNode.stage.in_(('submission_unknown', 'tracking_stopped'))).limit(1))
            if uncertain:
                raise diagnostic('CANVAS_RECEIPT_UNKNOWN',
                                 f'任务 {uncertain} 的远端回执待核实，停止跟踪不代表远端已取消。请先核对原任务。',
                                 {'canvas_id': canvas_id, 'task_id': uncertain}, status=409, blocks=['delete'])
        if await self.db.scalar(select(CanvasScopeOccupancy.node_id).where(CanvasScopeOccupancy.canvas_id == canvas_id).limit(1)):
            raise diagnostic('RUN_SCOPE_BUSY', '画布仍有活动运行，任务结束后可删除',
                             {'canvas_id': canvas_id}, status=409, blocks=['delete'])
        from app.services.generation_canvas.runtime import active_canvas_task
        if await active_canvas_task(self.db, [canvas_id]):
            raise diagnostic('CANVAS_TASK_BUSY', '画布仍有活动任务，请等待任务结束后再删除',
                             {'canvas_id': canvas_id}, status=409, blocks=['delete'])
        await require_assistant_idle(self.db, canvas_id)
        if canvas.sequence_id:
            from app.services.directing.storyboard_assembly import STORYBOARD_KIND
            from app.services.directing.existing_storyboard_check import STORYBOARD_CHECK_KIND
            # New admissions hold this canvas lock. Never lock an existing Task
            # here: worker completion can acquire Task before the canvas.
            active_task = await self.db.scalar(select(Task.id).where(
                Task.project_id == self.project_id, Task.kind.in_((STORYBOARD_KIND, STORYBOARD_CHECK_KIND)),
                Task.target_type == 'directing_sequence', Task.target_id == canvas.sequence_id,
                Task.input_snapshot['canvas_id'].as_string() == canvas_id,
                Task.status.not_in(TERMINAL_TASK_STATUSES)).limit(1))
            if active_task:
                raise diagnostic('STORYBOARD_BUSY', '画布仍有活动分镜任务，任务结束后可删除',
                                 {'canvas_id': canvas_id, 'task_id': active_task}, status=409, blocks=['delete'])
