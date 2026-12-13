"""按直连目标展开本轮范围，单份验收沿用原有权限校验、受理和报告。"""
from collections import defaultdict

from app.schemas.canvas_checks import CanvasBatchEntry, CanvasCheckRequest, CanvasPostCheckRequest
from app.schemas.generation_canvas import CanvasDocument, CheckCard, ModelCard
from app.services.generation_canvas.checks import check_targets
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.execution_basis import digest
from app.services.generation_canvas.material_checks import material_entries, submit_materials
from app.services.generation_canvas.output_resolution import CanvasOutputContext
from app.services.generation_canvas.post_checks import CanvasPostChecks, supports_quality


class CanvasBatchChecks:
    def __init__(self, db, project_id):
        self.post = CanvasPostChecks(db, project_id)
        self.checks = self.post.checks

    async def preview(self, canvas_id, card_id, stage, check_model_id=None, *, lock=False, version_keys=None, quality=None):
        """生成前每张生成卡一次，产物验收逐份返回当前输出和独立内容。"""
        if quality and stage != 'post':
            raise diagnostic('INVALID_QUALITY_REVIEW', '专业审看仅适用于产物和独立内容', {'card_id': card_id}, blocks=['check'])
        if version_keys:
            raise diagnostic('CHECK_BASIS_CHANGED', '验收只使用当前材料，请重新选择',
                             {'card_id': card_id}, status=409, blocks=['check'])
        canvas = await self.checks.store.get(canvas_id, lock=lock)
        context = CanvasOutputContext(CanvasDocument.model_validate(canvas.document))
        if not isinstance(context.cards.get(card_id), CheckCard):
            raise diagnostic('CHECK_CARD_NOT_FOUND', '请选择验收卡', {'card_id': card_id}, blocks=['check'])
        _, targets = check_targets(context, card_id)
        products = defaultdict(list)
        outputs = {}
        if stage == 'post' and targets:
            outputs = await self.checks.current.current_outputs(canvas, context=context)
            for product in await self.post.retained_products(canvas_id, targets):
                products[product.source.card_id].append(product)
        entries = []

        def add(target, preview=None, *, incompatible=False):
            values = preview.model_dump(exclude={'categories', 'revision', 'reason'}) if preview else {}
            reason = None
            if incompatible:
                reason = '所选方式不适用于此材料，请调整选择'
                values.update(items=[], estimated_calls=0)
            elif not preview:
                reason = '尚无生成结果'
            elif not any(item.enabled and item.availability == 'ready' for item in preview.items):
                reason = preview.reason or next((item.reason for item in preview.items if item.enabled and item.reason),
                                                '没有适用于此材料的已启用要求')
            entry = CanvasBatchEntry(key='', target_card_id=target, current=True,
                                     revision=canvas.revision, reason=reason, **values)
            entry.key = digest([canvas_id, card_id, stage, entry.model_dump(mode='json')])
            entries.append(entry)

        for target in targets:
            model = isinstance(context.cards.get(target), ModelCard)
            if stage == 'pre':
                if model:
                    add(target, await self.checks.preview(canvas_id, card_id, check_model_id, target))
            elif not model:
                incompatible = bool(quality and not supports_quality(context.cards[target].type.split('.')[-1], quality))
                preview = await self.post.preview_content(canvas_id, card_id, target, check_model_id,
                                                          quality=None if incompatible else quality)
                add(target, preview, incompatible=incompatible)
            else:
                for product in products[target]:
                    incompatible = bool(quality and not supports_quality(product.modality, quality))
                    preview = await self.post.preview(canvas_id, card_id, product.run_id, product.node_id,
                                                      product.position, check_model_id, None if incompatible else quality)
                    add(target, preview, incompatible=incompatible)
                if not products[target]:
                    add(target)
        if stage == 'post' and not quality:
            entries.extend(await material_entries(self.checks, context, canvas, card_id, outputs, check_model_id, lock))
        return entries

    async def run(self, canvas_id, card_id, body):
        """仅受理明确选择且仍与预览一致的份次，各自保留报告和取消边界。"""
        target = {'card_id': card_id}
        if len(set(body.keys)) != len(body.keys):
            raise diagnostic('DUPLICATE_CHECK_TARGET', '同一份材料不可重复选择', target, blocks=['check'])
        entries = await self.preview(canvas_id, card_id, body.stage, body.check_model_id, lock=True, version_keys=body.version_keys, quality=body.quality)
        available = {entry.key: entry for entry in entries if not entry.reason and entry.basis}
        selected = [available[key] for key in body.keys if key in available]
        if len(selected) != len(body.keys) or sum(row.estimated_calls for row in selected) != body.expected_calls:
            raise diagnostic('CHECK_BASIS_CHANGED', '材料、模型或调用次数已变化，请重新核对', target, status=409, blocks=['check'])
        if not set(body.item_ids).issubset(body.keys):
            raise diagnostic('CHECK_BASIS_CHANGED', '请核对所选验收要求', target, status=409, blocks=['check'])
        reports = []
        for row in selected:
            if row.key in body.item_ids:
                chosen = [item for item in row.items if item.id == body.item_ids[row.key] and item.enabled
                          and item.availability == 'ready']
                if not row.materials or len(chosen) != 1:
                    raise diagnostic('CHECK_BASIS_CHANGED', '所选要求不可执行，请重新核对', target, status=409, blocks=['check'])
                row.items = chosen
            values = dict(request_id=body.request_id, expected_revision=row.revision, basis_hash=row.basis.basis_hash,
                          expected_calls=row.estimated_calls, check_model_id=row.check_model_id)
            if body.stage == 'pre':
                report = await self.checks.run(canvas_id, card_id, CanvasCheckRequest(target_card_id=row.target_card_id, **values))
            elif row.materials:
                report = await submit_materials(self.checks, canvas_id, card_id, row, single=row.key in body.item_ids)
            elif row.content:
                report = await self.post.run_content(canvas_id, card_id, row.target_card_id, CanvasPostCheckRequest(quality=body.quality, **values))
            else:
                product = row.product
                report = await self.post.run(canvas_id, card_id, product.run_id, product.node_id,
                                             product.position, CanvasPostCheckRequest(quality=body.quality, **values))
            reports.append(report)
        return reports
