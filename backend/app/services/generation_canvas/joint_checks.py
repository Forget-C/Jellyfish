"""按用户选择的相邻产物形成接缝任务，每次确认对应一份固定报告。"""
import asyncio
from datetime import UTC, datetime
from itertools import pairwise
from uuid import uuid4

from sqlalchemy import select

from app.core import storage
from app.models.generation_canvas import CanvasCurrentOutput, CanvasRun
from app.schemas.canvas_checks import (
    CanvasCheckExecution, CanvasCheckItem, CanvasCheckReportRead, CanvasJointChoices, CanvasJointPreview,
)
from app.schemas.generation_canvas import CanvasDocument
from app.services.generation_canvas.check_media import owned_check_files
from app.services.generation_canvas.check_models import supports_check_image, supports_check_video
from app.services.generation_canvas.checks import CHECK_REPORT_TARGET, check_target, persist_check_report
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.execution_basis import digest
from app.services.generation_canvas.output_resolution import CanvasOutputContext
from app.services.generation_canvas.post_checks import CanvasPostChecks, _historical_basis, _product, is_check_product
from app.services.generation_canvas.prompt_basis import production_scope
from app.services.task_service import TaskService

JOINT_CATEGORY = 'joint'
SCOPE = '逐个接缝核对动作、人物、道具持握与摄影连续性'
BOUNDARIES = {
    'sequence': '视频按每秒两帧采样，核对前段末尾与后段开头。未采样时刻及音轨未核验。',
    'frames': '只对照前段末帧、后段首帧或图片。动作过程和音轨未核验。',
    'image': '对照相邻图片，只核对静态画面，无法判定动作过程。',
    'text': '仅核对相邻文本的实际内容，不判断画面或动作过程。',
}


class CanvasJointChecks(CanvasPostChecks):
    """只按明确选择取证，不改变任何单项的验收结果。"""

    async def _available_files(self, products, *, lock=False):
        """先按当前权限过滤，限并发核对存储元数据，不下载历史媒体。"""
        files = await owned_check_files(self.db, self.project_id, {row.file_id for row in products if row.file_id}, lock=lock)
        limit = asyncio.Semaphore(8)

        async def readable(file):
            async with limit:
                try:
                    info = await storage.storage_backend.get_file_info(key=file.storage_key)
                    return bool(info.size)
                except (OSError, RuntimeError):
                    return False

        checks = await asyncio.gather(*(readable(file) for file in files.values()))
        return {(file.id, file.type) for file, ok in zip(files.values(), checks) if ok}

    async def choices(self, canvas_id, card_id):
        canvas = await self.checks.store.get(canvas_id)
        context = CanvasOutputContext(CanvasDocument.model_validate(canvas.document))
        _, target = check_target(context, card_id)
        ids = [key for key, kind in canvas.card_types.items() if kind.startswith('model.')]
        details = production_scope(context.document, ids.copy(), '')
        shot = details.get(target, {}).get('shot_card_id')
        ordered = sorted((info['segment_index'], key) for key, info in details.items()
                         if shot and info.get('shot_card_id') == shot and info.get('role') == 'segment')
        products = await self.retained_products(canvas_id, ids)
        files = await self._available_files(products)
        products = [row for row in products if row.modality == 'text' or (row.file_id, row.modality) in files]
        order = [key for _, key in ordered] if details.get(target, {}).get('role') == 'segment' else []
        if len(order) < 2:
            return CanvasJointChoices(products=products, segment_order=[])
        current = set(await self.db.scalars(select(CanvasCurrentOutput.result_set_id).where(
            CanvasCurrentOutput.canvas_id == canvas_id, CanvasCurrentOutput.card_id.in_(order))))
        # 手工仍可选历史版本。仅完整且可用的当前产物可供界面和助手预填。
        candidates = [row for row in products if row.result_set_id in current and row.generation_status == 'succeeded']
        if set(order).issubset(row.source.card_id for row in candidates):
            products.sort(key=lambda row: row.result_set_id not in current or row.generation_status != 'succeeded')
        else:
            order = []
        return CanvasJointChoices(products=products, segment_order=order)

    async def _plan(self, canvas_id, card_id, body, *, lock):
        canvas = await self.checks.store.get(canvas_id, lock=lock)
        context = CanvasOutputContext(CanvasDocument.model_validate(canvas.document))
        card, target = check_target(context, card_id)
        products, nodes = [], {}
        issue = {'card_id': card_id}
        if len(set(body.products)) != len(body.products):
            raise diagnostic('INVALID_JOINT_ORDER', '请勿重复选择同一份产物', issue, blocks=['check'])
        for ref in body.products:
            node = await self.history.output_node(canvas_id, ref.run_id, ref.node_id, ref.position)
            output = node.outputs[ref.position]
            if not canvas.card_types.get(node.card_id, '').startswith('model.') or not is_check_product(output):
                raise diagnostic('CHECK_PRODUCT_UNAVAILABLE', '请选择可用的历史生成产物', issue, blocks=['check'])
            run = await self.db.get(CanvasRun, ref.run_id)
            products.append(_product(node, output, ref.position, run.revision, include_text=True))
            nodes.setdefault(node.card_id, node)
        if target not in nodes:
            raise diagnostic('INVALID_JOINT_TARGET', '联合验收须包含当前生成目标的产物', issue, blocks=['check'])
        model, reason = await self.checks.check_model(card, body.check_model_id)
        files = await self._available_files(products, lock=lock)
        missing = [str(index) for index, row in enumerate(products, 1)
                   if row.modality != 'text' and (row.file_id, row.modality) not in files]
        if missing:
            reason = f'第 {"、".join(missing)} 项产物文件不可用，请重新选择'
        kinds = {row.modality for row in products}
        if 'video' in kinds:
            method = 'sequence' if supports_check_video(model) else 'frames'
        else:
            method = 'image' if 'image' in kinds else 'text'
        if ('image' in kinds or method == 'frames') and not supports_check_image(model):
            reason = reason or '所选验收模型无法读取接缝画面'
        scope = SCOPE + '。' + BOUNDARIES[method]
        basis_hash = digest([canvas_id, card_id, target, scope, body.model_dump(include={'products'}, mode='json'),
                             card.check_model_id, model.model_dump(mode='json') if model else None,
                             [product.model_dump(mode='json') for product in products]])
        preview = CanvasJointPreview(basis_hash=basis_hash, products=products, check_model_id=card.check_model_id,
            check_model_name=model.model_name if model else None, method=method, scope=scope,
            estimated_calls=0 if reason else len(products) - 1, reason=reason)
        anchor = next(product for product in products if product.source.card_id == target)
        return preview, model, _historical_basis(nodes[target], anchor), canvas.revision

    async def preview_joint(self, canvas_id, card_id, body):
        preview, *_ = await self._plan(canvas_id, card_id, body, lock=False)
        return preview

    async def run_joint(self, canvas_id, card_id, body, *, report_id=None, repair_id=None):
        preview, model, basis, revision = await self._plan(canvas_id, card_id, body, lock=True)
        if body.basis_hash != preview.basis_hash or body.expected_calls != preview.estimated_calls or preview.reason:
            raise diagnostic('CHECK_BASIS_CHANGED', '接缝、顺序、模型或预计次数变化，请重新确认', {'card_id': card_id},
                             status=409, blocks=['check'])
        products = preview.products
        anchor = next(row for row in products if row.source.card_id == basis.target_card_id)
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
