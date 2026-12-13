"""供普通后端调用方使用的运行、检查与成果协议。"""

from functools import partial
from typing import Protocol

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.directing.scene_storyboard import (
    StoryboardCheckRequest, StoryboardProductionRequest, StoryboardReextractRequest, StoryboardRequest, StoryboardRetry,
    StoryboardTaskRead, StoryboardTaskSummary,
)
from app.models.generation_canvas import CanvasCheckReport
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.execution_basis import digest
from app.schemas.canvas_checks import CanvasRepairReview, CanvasJointChoices, CanvasJointPreview, CanvasJointRequest, CanvasJointRun
from app.services.generation_canvas.batch_checks import CanvasBatchChecks
from app.schemas.canvas_checks import CanvasBatchEntry, CanvasBatchRun, CanvasQualityCategory, CanvasCheckRecheckRequest, CanvasCheckReportRead, CanvasCheckRequest, CanvasPostCheckRequest
from app.schemas.generation_canvas import (
    CanvasCardOutputs, CanvasResolvedOutput, CanvasRunAccepted, CanvasRunRead, CanvasRunSubmit, CanvasRuntimeEvent, CanvasSnapshot,
    ImageContentCard, TextContentCard, VideoContentCard,
)
from app.schemas.task import TaskCreatedRead
from app.services.generation_canvas.check_rechecks import CanvasCheckRechecks
from app.services.generation_canvas.checks import CanvasChecks
from app.services.generation_canvas.historical_content import CanvasHistoricalContent
from app.services.generation_canvas.check_repairs import review_repair
from app.services.generation_canvas.joint_checks import CanvasJointChecks
from app.services.generation_canvas.post_checks import CanvasPostChecks
from app.services.generation_canvas.runtime import CanvasRuntime
from app.services.generation_canvas.store import CanvasStore


class CanvasRuns(Protocol):
    """单卡受理与已提交结果。调用方管理事务和已授权资源作用域。"""

    async def submit(self, canvas_id: str, command: CanvasRunSubmit) -> CanvasRunAccepted:
        """使用已核对的预检凭据受理单卡并记录回执。"""
        ...

    async def read_receipt(self, canvas_id: str, request_id: str) -> CanvasRunAccepted | None:
        """由原请求标识查询回执，即使预检凭据已过期。"""
        ...

    async def read_task_run(self, canvas_id: str, task_id: str) -> CanvasRunRead | None:
        """由任务标识读取所属运行与节点状态。"""
        ...

    async def snapshot(self, canvas_id: str) -> CanvasSnapshot:
        """读取包含结果和恢复游标的一致切点。"""
        ...

    async def read_events(self, canvas_id: str, cursor: int | None = None) -> list[CanvasRuntimeEvent]:
        """读取事件或新的快照切点。调用方应立即结束读事务。"""
        ...

    async def cancel(self, canvas_id: str, run_id: str, node_id: str | None = None) -> CanvasRunRead:
        """显式请求取消指定运行或节点。"""
        ...

    async def card_outputs(self, canvas_id: str, card_id: str) -> CanvasCardOutputs:
        """查询当前成果及直接候选。"""
        ...

    async def retry_processing(self, canvas_id: str, card_id: str, failed_task_id: str) -> CanvasResolvedOutput:
        """按当前失败版本重试媒体处理。"""
        ...

    async def prepare_output_content(
        self, canvas_id: str, run_id: str, node_id: str, position: int,
    ) -> TextContentCard | ImageContentCard | VideoContentCard:
        """以固定运行的成果准备独立内容卡，由编辑方决定保存。"""
        ...


class CanvasCheckRuns(Protocol):
    """在画布当前生成依据或历史成果上明确执行检查。"""

    async def preview_batch(self, canvas_id: str, card_id: str, stage: str, check_model_id: str | None,
                            version_keys: list[str] | None = None, quality: CanvasQualityCategory | None = None) -> list[CanvasBatchEntry]:
        ...

    async def run_batch(self, canvas_id: str, card_id: str, body: CanvasBatchRun) -> list[CanvasCheckReportRead]:
        ...

    async def run_check(self, canvas_id: str, card_id: str, body: CanvasCheckRequest) -> CanvasCheckReportRead:
        ...

    async def review_repair(self, canvas_id: str, card_id: str, report_id: str,
                            repair_id: str, body: CanvasRepairReview) -> CanvasCheckReportRead:
        ...

    async def joint_choices(self, canvas_id: str, card_id: str) -> CanvasJointChoices:
        ...

    async def preview_joint(self, canvas_id: str, card_id: str, body: CanvasJointRequest) -> CanvasJointPreview:
        ...

    async def run_joint(self, canvas_id: str, card_id: str, body: CanvasJointRun) -> CanvasCheckReportRead:
        ...

    async def run_content_check(self, canvas_id: str, card_id: str, target_card_id: str,
                                body: CanvasPostCheckRequest) -> CanvasCheckReportRead:
        ...

    async def run_post_check(
        self, canvas_id: str, card_id: str, run_id: str, node_id: str, position: int, body: CanvasPostCheckRequest,
    ) -> CanvasCheckReportRead:
        ...

    async def reports(self, canvas_id: str, card_id: str) -> list[CanvasCheckReportRead]:
        ...

    async def archived_reports(self, canvas_id: str) -> list[CanvasCheckReportRead]:
        ...

    async def cancel_check(self, canvas_id: str, card_id: str, report_id: str) -> CanvasCheckReportRead:
        ...

    async def recheck(
        self, canvas_id: str, card_id: str, report_id: str, body: CanvasCheckRecheckRequest,
    ) -> CanvasCheckReportRead:
        ...


class StoryboardRuns(Protocol):
    """场次业务对分镜提取、候选和连续性检查的运行入口。"""

    async def submit_storyboard(self, chapter_id: str, sequence_id: str, body: StoryboardRequest) -> StoryboardTaskRead:
        ...

    async def submit_storyboard_production(
        self, chapter_id: str, sequence_id: str, task_id: str, body: StoryboardProductionRequest,
    ) -> StoryboardTaskRead:
        ...

    async def reextract_storyboard(
        self, chapter_id: str, sequence_id: str, canvas_id: str, body: StoryboardReextractRequest,
    ) -> StoryboardTaskRead:
        ...

    async def retry_storyboard(
        self, chapter_id: str, sequence_id: str, task_id: str, body: StoryboardRetry,
    ) -> StoryboardTaskRead:
        ...

    async def list_storyboards(
        self, chapter_id: str, sequence_id: str, canvas_id: str | None = None,
    ) -> list[StoryboardTaskSummary]:
        ...

    async def read_storyboard(self, chapter_id: str, sequence_id: str, task_id: str) -> StoryboardTaskRead:
        ...

    async def read_canvas_candidate(
        self, chapter_id: str, sequence_id: str, canvas_id: str, task_id: str | None = None,
    ) -> StoryboardTaskRead | None:
        ...

    async def saved_check(
        self, chapter_id: str, sequence_id: str, canvas_id: str, body: StoryboardCheckRequest | None = None,
    ) -> StoryboardTaskRead | None:
        ...

    async def submit_saved_check_task(
        self, chapter_id: str, sequence_id: str, canvas_id: str, body: StoryboardCheckRequest,
    ) -> TaskCreatedRead:
        ...


class _ScopedCanvasRuns:
    def __init__(self, db: AsyncSession, project_id: str | None):
        self.runtime = CanvasRuntime(db, project_id)
        self.store = CanvasStore(db, project_id)
        self.history = CanvasHistoricalContent(db, project_id)

    async def submit(self, canvas_id: str, command: CanvasRunSubmit) -> CanvasRunAccepted:
        return CanvasRunAccepted.model_validate(await self.runtime.submit(canvas_id, command))

    async def read_receipt(self, canvas_id: str, request_id: str) -> CanvasRunAccepted | None:
        return await self.runtime.read_receipt(canvas_id, request_id)

    async def read_task_run(self, canvas_id: str, task_id: str) -> CanvasRunRead | None:
        return await self.runtime.read_task_run(canvas_id, task_id)

    async def snapshot(self, canvas_id: str) -> CanvasSnapshot:
        return await self.runtime.snapshot(canvas_id)

    async def read_events(self, canvas_id: str, cursor: int | None = None) -> list[CanvasRuntimeEvent]:
        return await self.runtime.read_events(canvas_id, cursor)

    async def cancel(self, canvas_id: str, run_id: str, node_id: str | None = None) -> CanvasRunRead:
        return await self.runtime.cancel(canvas_id, run_id, node_id)

    async def card_outputs(self, canvas_id: str, card_id: str) -> CanvasCardOutputs:
        return await self.store.card_outputs(canvas_id, card_id)

    async def retry_processing(self, canvas_id: str, card_id: str, failed_task_id: str) -> CanvasResolvedOutput:
        from app.services.generation_canvas.media_processing import retry_processing
        return await retry_processing(self.store, canvas_id, card_id, failed_task_id)

    async def prepare_output_content(
        self, canvas_id: str, run_id: str, node_id: str, position: int,
    ) -> TextContentCard | ImageContentCard | VideoContentCard:
        return await self.history.prepare_content(canvas_id, run_id, node_id, position)


class _ScopedCanvasCheckRuns:
    def __init__(self, db: AsyncSession, project_id: str | None):
        self.checks = CanvasChecks(db, project_id)
        self.post_checks = CanvasPostChecks(db, project_id)
        self.batch = CanvasBatchChecks(db, project_id)
        self.joint = CanvasJointChecks(db, project_id)
        self.rechecks = CanvasCheckRechecks(db, project_id)

    async def _submit(self, operation, canvas_id, card_id, *args):
        """在画布锁内复用原报告，重试不能扩大原先确认的范围。"""
        *path, body = args
        await self.checks.store.get(canvas_id, lock=True)
        db = self.checks.db
        signature = digest([type(body).__name__, card_id, path, body.model_dump(mode='json')])
        receipt = await db.scalar(select(CanvasCheckReport).where(
            CanvasCheckReport.canvas_id == canvas_id,
            CanvasCheckReport.report['_manual_request']['id'].as_string() == body.request_id).with_for_update())
        if receipt:
            saved = receipt.report['_manual_request']
            if saved['signature'] != signature:
                raise diagnostic('CHECK_REQUEST_CONFLICT', '同一请求不可更改已确认的验收范围',
                                 {'card_id': card_id}, status=409, blocks=['check'])
            rows = await db.scalars(select(CanvasCheckReport).where(
                CanvasCheckReport.canvas_id == canvas_id, CanvasCheckReport.id.in_(saved['reports'])).with_for_update())
            by_id = {row.id: row for row in rows}
            reports = await self.checks.read_reports([by_id[key] for key in saved['reports']])
            return reports if isinstance(body, CanvasBatchRun) else reports[0]
        result = await operation(canvas_id, card_id, *args)
        reports = result if isinstance(body, CanvasBatchRun) else [result]
        receipt = await db.get(CanvasCheckReport, reports[0].id)
        receipt.report = {**receipt.report, '_manual_request': {
            'id': body.request_id, 'signature': signature, 'reports': [report.id for report in reports]}}
        await db.flush()
        return result

    async def preview_batch(self, canvas_id: str, card_id: str, stage: str, check_model_id: str | None,
                            version_keys: list[str] | None = None, quality: CanvasQualityCategory | None = None) -> list[CanvasBatchEntry]:
        return await self.batch.preview(canvas_id, card_id, stage, check_model_id, version_keys=version_keys, quality=quality)

    async def run_batch(self, canvas_id: str, card_id: str, body: CanvasBatchRun) -> list[CanvasCheckReportRead]:
        return await self._submit(self.batch.run, canvas_id, card_id, body)

    async def run_check(self, canvas_id: str, card_id: str, body: CanvasCheckRequest) -> CanvasCheckReportRead:
        return await self._submit(self.checks.run, canvas_id, card_id, body)

    async def review_repair(self, canvas_id: str, card_id: str, report_id: str,
                            repair_id: str, body: CanvasRepairReview) -> CanvasCheckReportRead:
        return await self._submit(partial(review_repair, self), canvas_id, card_id, report_id, repair_id, body)

    async def joint_choices(self, canvas_id: str, card_id: str) -> CanvasJointChoices:
        return await self.joint.choices(canvas_id, card_id)

    async def preview_joint(self, canvas_id: str, card_id: str, body: CanvasJointRequest) -> CanvasJointPreview:
        return await self.joint.preview_joint(canvas_id, card_id, body)

    async def run_joint(self, canvas_id: str, card_id: str, body: CanvasJointRun) -> CanvasCheckReportRead:
        return await self._submit(self.joint.run_joint, canvas_id, card_id, body)

    async def run_content_check(self, canvas_id: str, card_id: str, target_card_id: str,
                                body: CanvasPostCheckRequest) -> CanvasCheckReportRead:
        return await self._submit(self.post_checks.run_content, canvas_id, card_id, target_card_id, body)

    async def run_post_check(
        self, canvas_id: str, card_id: str, run_id: str, node_id: str, position: int, body: CanvasPostCheckRequest,
    ) -> CanvasCheckReportRead:
        return await self._submit(self.post_checks.run, canvas_id, card_id, run_id, node_id, position, body)

    async def reports(self, canvas_id: str, card_id: str) -> list[CanvasCheckReportRead]:
        return await self.checks.reports(canvas_id, card_id)

    async def archived_reports(self, canvas_id: str) -> list[CanvasCheckReportRead]:
        return await self.checks.archived_reports(canvas_id)

    async def cancel_check(self, canvas_id: str, card_id: str, report_id: str) -> CanvasCheckReportRead:
        return await self.checks.cancel(canvas_id, card_id, report_id)

    async def recheck(
        self, canvas_id: str, card_id: str, report_id: str, body: CanvasCheckRecheckRequest,
    ) -> CanvasCheckReportRead:
        return await self._submit(self.rechecks.run, canvas_id, card_id, report_id, body)


def canvas_runs(db: AsyncSession, project_id: str | None) -> CanvasRuns:
    """使用调用方已授权的项目，空项目表示自由画布。"""
    return _ScopedCanvasRuns(db, project_id or None)


def canvas_check_runs(db: AsyncSession, project_id: str | None) -> CanvasCheckRuns:
    """使用当前范围与检查卡的既有准入规则。"""
    return _ScopedCanvasCheckRuns(db, project_id or None)


def storyboard_runs(db: AsyncSession, project_id: str) -> StoryboardRuns:
    """沿用场次服务核对项目、场次与候选归属。"""
    from app.services.directing.scene_storyboard import SceneStoryboardService

    return SceneStoryboardService(db, project_id)
