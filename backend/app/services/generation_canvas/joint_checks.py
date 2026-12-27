"""按用户选择的相邻产物形成接缝任务，每次确认对应一份固定报告。"""
import asyncio
from datetime import UTC, datetime
from itertools import pairwise
from uuid import uuid4

from app.core.contracts.generation_canvas import OutputIdentity
from app.models.generation_canvas import CanvasCurrentOutput, CanvasRun
from app.schemas.canvas_checks import (
    CanvasCheckBasis, CanvasCheckExecution, CanvasCheckProduct, CanvasJointContent, CanvasJointContentRef, CanvasCheckItem, CanvasCheckReportRead, CanvasJointChoices, CanvasJointPreview,
)
from app.schemas.generation_canvas import CanvasCompiledInput, CanvasDocument, CheckCard, ShotDesignCard, VideoContentCard, VideoModelCard
from app.services.generation_canvas.check_media import owned_check_files
from app.services.generation_canvas.check_models import supports_check_image, supports_check_video
from app.services.generation_canvas.checks import CHECK_REPORT_TARGET, check_targets, persist_check_report
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.execution_basis import digest
from app.services.generation_canvas.output_resolution import CanvasOutputContext
from app.services.generation_canvas.post_checks import CanvasPostChecks, _historical_basis, _product, is_check_product
from app.services.task_service import TaskService

JOINT_CATEGORY = 'joint'
SCOPE = '逐个接缝核对动作、人物、道具持握与摄影连续性'
BOUNDARIES = {
    'sequence': '视频按每秒两帧采样，核对前段末尾与后段开头。未采样时刻及音轨未核验。',
    'frames': '只对照前段末帧、后段首帧。动作过程和音轨未核验。',
    'image': '对照相邻图片，只核对静态画面，无法判定动作过程。',
    'text': '仅核对相邻文本的实际内容，不判断画面或动作过程。',
}


def _targets(document, card_id):
    context = CanvasOutputContext(CanvasDocument.model_validate(document))
    if not isinstance(context.cards.get(card_id), CheckCard):
        raise diagnostic('INVALID_JOINT_TARGET', '请从验收卡发起衔接检查', {'card_id': card_id}, blocks=['check'])
    card, targets = check_targets(context, card_id)
    return card, [key for key in targets if isinstance(context.cards.get(key), (VideoModelCard, VideoContentCard))], context.document


def _segment_order(shot):
    """按正式制作位置预填。旧画布没有位置时才沿用关联顺序。"""
    links = [item for item in shot.productions if item.role == 'segment']
    if not shot.production_positions and not shot.alternatives:
        return [item.model_card_id for item in links]
    official = [plan for plan in shot.alternatives if plan.is_official]
    whole = next((plan for plan in official if plan.replaces == 'whole'), None)
    positions = []
    if whole:
        positions = whole.production_positions
    else:
        for position in shot.production_positions:
            plan = next((row for row in official if position.position_id in row.replaces), None)
            if not plan:
                positions.append(position)
            elif plan.replaces[0] == position.position_id:
                positions.extend(plan.production_positions)
    order = []
    for position in positions:
        if position.purpose not in ('segment', 'video'):
            continue
        targets = [item.model_card_id for item in links if item.position_id == position.position_id]
        if len(targets) != 1 or targets[0] in order:
            return []
        order.append(targets[0])
    return order


def _content(canvas, card):
    return CanvasJointContent(source=OutputIdentity(canvas_id=canvas.id, card_id=card.id, port_id='video', position=0),
                              file_id=card.file_id, revision=canvas.revision)


class CanvasJointChecks(CanvasPostChecks):
    """只按明确选择取证，不改变任何单项的验收结果。"""

    async def _available_files(self, products, *, lock=False):
        """先按当前权限过滤，限并发核对存储元数据，不下载历史媒体。"""
        files = await owned_check_files(self.db, self.project_id, {row.file_id for row in products if row.file_id}, lock=lock)
        limit = asyncio.Semaphore(8)

        async def readable(file):
            async with limit:
                try:
                    info = await self.db.access.storage.get_file_info(key=file.storage_key)
                    return bool(info.size)
                except (OSError, RuntimeError):
                    return False

        checks = await asyncio.gather(*(readable(file) for file in files.values()))
        return {(file.id, file.type) for file, ok in zip(files.values(), checks) if ok}

    async def choices(self, canvas_id, card_id):
        canvas = await self.checks.store.get(canvas_id)
        _, ids, document = _targets(canvas.document, card_id)
        # 只预填完整直连且唯一的镜头片段组，不越过缺失片段自动拼接。
        sequences = [_segment_order(shot) for shot in document.cards if isinstance(shot, ShotDesignCard)]
        orders = [sequence for sequence in sequences if len(sequence) >= 2 and set(sequence).issubset(ids)]
        products = await self.retained_products(canvas_id, ids)
        products.extend(_content(canvas, item) for item in document.cards if item.id in ids
                        and isinstance(item, VideoContentCard) and item.file_id and not item.uploading)
        files = await self._available_files(products)
        products = [row for row in products if row.modality == 'video' and (row.file_id, row.modality) in files]
        order = orders[0] if len(orders) == 1 else []
        if not set(order).issubset(row.source.card_id for row in products):
            order = []
        return CanvasJointChoices(products=products, segment_order=order)

    async def _plan(self, canvas_id, card_id, body, *, lock):
        canvas = await self.checks.store.get(canvas_id, lock=lock)
        card, targets, document = _targets(canvas.document, card_id)
        products, nodes = [], {}
        issue = {'card_id': card_id}
        if len(set(body.products)) != len(body.products):
            raise diagnostic('INVALID_JOINT_ORDER', '请勿重复选择同一份产物', issue, blocks=['check'])
        for ref in body.products:
            if isinstance(ref, CanvasJointContentRef):
                linked = next((row for row in document.cards if row.id == ref.card_id and row.id in targets), None)
                if not isinstance(linked, VideoContentCard):
                    raise diagnostic('CHECK_PRODUCT_UNAVAILABLE', '请连接视频内容卡', issue, blocks=['check'])
                if linked.uploading or linked.file_id != ref.file_id:
                    raise diagnostic('CHECK_BASIS_CHANGED', '视频内容已变化，请重新选择', issue, status=409, blocks=['check'])
                products.append(_content(canvas, linked))
                continue
            node = await self.history.output_node(canvas_id, ref.run_id, ref.node_id, ref.position)
            output = node.outputs[ref.position]
            if node.card_id not in targets or output.get('modality') != 'video' or not is_check_product(output):
                raise diagnostic('CHECK_PRODUCT_UNAVAILABLE', '请选择本验收卡直连目标的当前视频', issue, blocks=['check'])
            pointer = await self.db.get(CanvasCurrentOutput, (canvas.id, node.card_id))
            if not pointer or node.status != 'succeeded' or node.result_set_id != pointer.result_set_id:
                raise diagnostic('CHECK_BASIS_CHANGED', '视频已更新，请重新选择', issue, status=409, blocks=['check'])
            run = await self.db.get(CanvasRun, ref.run_id)
            products.append(_product(node, output, ref.position, run.revision, include_text=True))
            nodes.setdefault(node.card_id, node)
        target = products[0].source.card_id
        model, reason = await self.checks.check_model(card, body.check_model_id)
        files = await self._available_files(products, lock=lock)
        missing = [str(index) for index, row in enumerate(products, 1)
                   if (row.file_id, row.modality) not in files]
        if missing:
            reason = f'第 {"、".join(missing)} 项产物文件不可用，请重新选择'
        method = 'sequence' if supports_check_video(model) else 'frames'
        if method == 'frames' and not supports_check_image(model):
            reason = reason or '所选验收模型无法读取接缝画面'
        scope = SCOPE + '。' + BOUNDARIES[method]
        basis_hash = digest([canvas_id, card_id, target, scope, body.model_dump(include={'products'}, mode='json'),
                             card.check_model_id, model.model_dump(mode='json') if model else None,
                             [product.model_dump(mode='json') for product in products]])
        preview = CanvasJointPreview(basis_hash=basis_hash, products=products, check_model_id=card.check_model_id,
            check_model_name=model.model_name if model else None, method=method, scope=scope,
            estimated_calls=0 if reason else len(products) - 1, reason=reason)
        anchor = products[0]
        basis = (_historical_basis(nodes[target], anchor) if isinstance(anchor, CanvasCheckProduct)
                 else CanvasCheckBasis(target_card_id=target, revision=canvas.revision, model_id=None,
                     input=CanvasCompiledInput(card_id=target, revision=canvas.revision), parameters={}, basis_hash=basis_hash))
        return preview, model, basis, canvas.revision

    async def preview_joint(self, canvas_id, card_id, body):
        preview, *_ = await self._plan(canvas_id, card_id, body, lock=False)
        return preview

    async def run_joint(self, canvas_id, card_id, body, *, report_id=None, repair_id=None):
        preview, model, basis, revision = await self._plan(canvas_id, card_id, body, lock=True)
        if body.basis_hash != preview.basis_hash or body.expected_calls != preview.estimated_calls or preview.reason:
            raise diagnostic('CHECK_BASIS_CHANGED', '接缝、顺序、模型或预计次数变化，请重新确认', {'card_id': card_id},
                             status=409, blocks=['check'])
        products = preview.products
        anchor = products[0] if isinstance(products[0], CanvasCheckProduct) else None
        report = CanvasCheckReportRead(id=report_id or uuid4().hex, check_card_id=card_id, created_at=datetime.now(UTC),
            scope='all', basis=basis, repair_id=repair_id, product=anchor, joint_products=products, items=[], results=[],
            check_model_id=preview.check_model_id)
        tasks = {}
        for index, pair in enumerate(pairwise(products)):
            key = f'joint:{index}'
            label = f'接缝 {index + 1} → {index + 2}'
            observation = {'method': preview.method, 'pair': [item.model_dump(mode='json') for item in pair]}
            report.items.append(CanvasCheckItem(id=key, category=JOINT_CATEGORY, label=label, source=pair[0].source,
                field_id=key, input_stamp=digest(observation), requirement=preview.scope, enabled=True, estimated_calls=1))
            task = await TaskService(self.db).submit(kind='canvas_check', project_id=self.project_id,
                target_type=CHECK_REPORT_TARGET, target_id=report.id, title=label, provider_id=model.provider_id,
                expected_target_version=revision, snapshot={'check_category': JOINT_CATEGORY, 'item_id': key,
                    'execution_config': model.model_dump(mode='json'), 'observation': observation},
                inputs=[('check_product', ordinal, item.file_id) for ordinal, item in enumerate(pair) if item.file_id])
            tasks[key] = task.id
            report.executions.append(CanvasCheckExecution(item_id=key, status='queued'))
        return await persist_check_report(self.db, canvas_id, report, tasks)
