"""Terminate the real process on entry to, or normal return from, the metered model."""
import asyncio
import json
import os
import signal
import sys
import threading

from app.services.directing.task_budget import BudgetedModel
from app.task_worker import TaskWorker, main


calls = 0
# 首次修正正常外发，后两个申请同时进入最后一轮。
first_correction = iter([True])
split_completed = threading.Event()
contenders = threading.Barrier(2, timeout=10)


def interrupt(frame, event, value):
    global calls
    if (sys.argv[1].startswith('segment-') and frame.f_code.co_name == 'invoke'
            and frame.f_code.co_filename.endswith('/directing/storyboard_harness.py')):
        if event == 'call':
            calls += 1
        if sys.argv[1] == f'segment-{event}-{calls}' and (event == 'call' or value is not None):
            os._exit(81)
    if (sys.argv[1] == 'organization-merge' and event == 'call' and frame.f_code.co_name == '_summary'
            and frame.f_code.co_filename.endswith('/chapters/storyboard_batches.py')):
        os._exit(81)
    if sys.argv[1] == 'organization-read' and event == 'return' and frame.f_code is BudgetedModel.tool.__code__:
        if frame.f_locals['self'].budget.kind == 'directing_object_organize':
            os._exit(81)
    if sys.argv[1] == 'division-unrecorded' and event == 'call' and frame.f_code.co_name == 'finish_request' and (
            frame.f_back.f_code is BudgetedModel.invoke.__code__):
        os._exit(81)
    if sys.argv[1] == 'slow-lookup' and event == 'call':
        # 在真实段内核验和原文查证各停留一秒，第三次外发前终止。
        if ((frame.f_code.co_name == 'verify_roster'
             and frame.f_code.co_filename.endswith('/chapters/identity_reading.py'))
                or (frame.f_code.co_name == 'query'
                    and frame.f_code.co_filename.endswith('/chapters/source_evidence.py'))):
            threading.Event().wait(1)
        if frame.f_code is BudgetedModel.invoke.__code__ and calls == 2:
            os._exit(81)
    if (sys.argv[1] == 'identity-reviewed' and event == 'return' and value is not None
            and frame.f_code.co_name == 'read_batches'
            and frame.f_code.co_filename.endswith('/chapters/identity_reading.py')):
        os._exit(81)
    if (sys.argv[1] in ("source-unsent", f"source-unsent-{calls}") and event == "call" and frame.f_code.co_name == "check"
            and frame.f_back.f_code is BudgetedModel.invoke.__code__):
        os._exit(81)
    if sys.argv[1].startswith('last-') and frame.f_code in (
            BudgetedModel.invoke.__code__, BudgetedModel.search.__code__):
        _, resource, winner = sys.argv[1].split('-')
        budget = frame.f_locals['self'].budget
        root = budget.operation_root == budget.task_id
        if ((resource == 'tools' and frame.f_code is BudgetedModel.search.__code__)
                or (resource == 'requests')
                or (resource == 'corrections' and frame.f_locals.get('semantic'))
                or (resource == 'review' and (not root or frame.f_locals.get('semantic')))):
            first = root == (winner == 'root')
            if event == 'call':
                if resource != 'review':
                    assert budget.operation_limits[resource] - budget.operation_used.get(resource, 0) == 1
                contenders.wait()
                if not first:
                    assert split_completed.wait(15)
            elif first and (resource == 'review' or value is not None):
                split_completed.set()
    if sys.argv[1] == 'parallel-1':
        # 第一项预占后等待，第二项存妥即中断，第三项留给接管者。
        if frame.f_code is BudgetedModel.search.__code__:
            query = frame.f_locals['query']
            if event == 'call' and query == '林渡':
                assert split_completed.wait(8)
            if event == 'call' and query == '不存在':
                threading.Event().wait(12)
                os._exit(84)
            if event == 'return' and query == '林渡' and value:
                os._exit(81)
        if (event == 'return' and frame.f_code.co_name == 'query'
                and frame.f_code.co_filename.endswith('/chapters/source_evidence.py')
                and frame.f_locals['query'] == '工程师'):
            split_completed.set()
            threading.Event().wait(8)
            os._exit(84)
    if (sys.argv[1] == 'edited-3' and event == 'return' and frame.f_code.co_name == 'authorize'
            and frame.f_code.co_filename.endswith('/chapters/source_agent.py')
            and frame.f_locals['request'].tool_call['name'] == 'edit_event'):
        os._exit(81)
    if (sys.argv[1] == 'search-1' and event == 'return' and frame.f_code.co_name == 'query'
            and frame.f_code.co_filename.endswith('/chapters/source_evidence.py')):
        os._exit(81)
    if (sys.argv[1] == 'repeat-late' and event == 'call'
            and frame.f_code is BudgetedModel.invoke.__code__ and not calls):
        budget = frame.f_locals['self'].budget
        persist = budget.persist

        async def repeat(pending):
            # 复送原 Worker 已提交的同一回执，两次均走独立事务。
            try:
                await persist(pending)
            except ValueError as error:
                if pending is not False or '迟到回执已结算' not in str(error):
                    raise
                try:
                    await persist(False)
                except ValueError:
                    os._exit(83)
                raise

        budget.persist = repeat

    if event == 'call' and (
            (sys.argv[1] == 'shared-retry' and frame.f_code is BudgetedModel.invoke.__code__
             and not frame.f_locals['identity_round']
             # 接管后消费已有回包不申请额度，不能计为争用到达。
             and not frame.f_locals['self'].budget.recovering
             and frame.f_locals['self'].budget.usage['requests'] > 0)
            or (sys.argv[1] in ('shared-round', 'shared-split') and frame.f_code is BudgetedModel.invoke.__code__
             and frame.f_locals['identity_round'] and not next(first_correction, False))
            or (sys.argv[1] == 'shared-requests' and frame.f_code is BudgetedModel.invoke.__code__)
            or (sys.argv[1] == 'shared-tools' and frame.f_code is BudgetedModel.tool.__code__)):
        budget = frame.f_locals['self'].budget
        with open(os.path.join(os.environ['HOME'], 'arrival'), 'a', encoding='utf8') as log:
            print(budget.operation_root, budget.task_id, file=log)
        contenders.wait()
        # 另验第二个任务取得最后一轮。第一个任务等另一方回包，不改变授权或计量。
        if sys.argv[1] == 'shared-split' and budget.usage['corrections']:
            assert split_completed.wait(15)
    if frame.f_code is BudgetedModel.invoke.__code__ and event == 'return' and value is not None:
        if sys.argv[1] == 'shared-split' and frame.f_locals['identity_round']:
            if frame.f_locals['self'].budget.operation_used.get('identity_rounds') == 2:
                split_completed.set()
        if sys.argv[1] == 'takeover' or (sys.argv[1] == 'edit-takeover' and calls == 2):
            os.kill(os.getpid(), signal.SIGSTOP)
    if (sys.argv[1] == 'edits' and event == 'call' and frame.f_code.co_name == 'authorize'
            and frame.f_code.co_filename.endswith('/chapters/source_agent.py')):
        call = frame.f_locals['request'].tool_call
        if call['name'] == 'edit_event':
            with open(os.path.join(os.environ['HOME'], 'arrival'), 'a', encoding='utf8') as log:
                print(call['id'], threading.get_ident(), file=log)
            contenders.wait()
    if (sys.argv[1] == 'submission' and event == 'call' and frame.f_code.co_name == 'authorize'
            and frame.f_code.co_filename.endswith('/chapters/source_agent.py')):
        contenders.wait()
    if frame.f_code is BudgetedModel.invoke.__code__:
        if event == 'call':
            calls += 1
        if sys.argv[1] == f'{event}-{calls}' and (event == 'call' or value is not None):
            os._exit(81)
    if sys.argv[1] == 'race' and event == 'call' and frame.f_code is BudgetedModel.search.__code__:
        contenders.wait()
    if frame.f_code is BudgetedModel.invoke.__code__ and (sys.argv[1], event) in {
            ('followup', 'call'), ('settled', 'return')}:
        if frame.f_locals['self'].budget.usage['tools']:
            os._exit(81)
    if frame.f_code is BudgetedModel.invoke.__code__ and event == sys.argv[1]:
        if event == 'call' or value is not None:
            os._exit(81)


def exit_after_job(frame, event, _value):
    if event == 'call' and frame.f_code is TaskWorker._execute.__code__:
        asyncio.current_task().add_done_callback(lambda _: os._exit(82))
        sys.setprofile(None)


async def resume_without_project():
    """在测试进程用最新项目资格接管真实检查点。"""
    from app.core.permissions import ProjectAccess, ProjectPermissionPolicy

    class Withdrawn(ProjectPermissionPolicy):
        async def access_for(self, principal, project_id):
            return ProjectAccess.NONE

    await TaskWorker(policy=Withdrawn()).run()


async def without_chapter_edit():
    """允许执行任务和提交候选，禁止更改正式章。"""
    from app.core.permissions import SingleUserPermissionPolicy

    class Restricted(SingleUserPermissionPolicy):
        async def allows(self, principal, action, resource):
            if resource.kind == 'chapter' and action == 'update':
                return False
            return await super().allows(principal, action, resource)

    await TaskWorker(policy=Restricted()).run()


async def withdraw_later():
    """撤去后一章资格，其他项目资料仍用原单用户策略。"""
    from app.core.permissions import SingleUserPermissionPolicy

    class Restricted(SingleUserPermissionPolicy):
        async def allows(self, principal, action, resource):
            if resource.kind == 'chapter' and resource.resource_id == 'later':
                return False
            return await super().allows(principal, action, resource)

    await TaskWorker(policy=Restricted()).run()


if __name__ == '__main__':
    if sys.argv[1] in ("simplification-pause", "simplification-fork"):
        from app.services.chapters.simplification import deliver_simplification
        pause_at = deliver_simplification if sys.argv[1] == "simplification-fork" else TaskWorker._recover_simplification

        def pause_recovery(frame, event, _value):
            if event == "call" and frame.f_code is pause_at.__code__:
                sys.setprofile(None)
                os.kill(os.getpid(), signal.SIGSTOP)

        sys.setprofile(pause_recovery)
    if sys.argv[1] == "organization-reclaim":
        from tests.agent_validation.test_mysql_organization_takeover import reclaim
        asyncio.run(reclaim())
        sys.exit(82)
    if sys.argv[1] == "source-reclaim":
        from tests.agent_validation.test_mysql_source_reclaim import reclaim
        asyncio.run(reclaim())
        sys.exit(0)
    if sys.argv[1] == "simplification-reclaim":
        from tests.agent_validation.simplification_takeover import reclaim
        asyncio.run(reclaim())
        sys.exit(0)
    if sys.argv[1] == 'without-chapter-edit':
        asyncio.run(without_chapter_edit())
        sys.exit(0)
    if sys.argv[1] == 'withdraw-later':
        asyncio.run(withdraw_later())
        sys.exit(0)
    if sys.argv[1] == 'revocable-project':
        from .test_mysql_revocation import revocable_worker
        asyncio.run(revocable_worker())
        sys.exit(0)
    if sys.argv[1] == 'withdrawn':
        asyncio.run(resume_without_project())
        sys.exit(0)
    if sys.argv[1] in ('takeover', 'late', 'repeat-late', 'edit-takeover'):
        # Independent deployment identity for the overlapping Worker processes.
        os.environ.pop('JELLYFISH_DEV_RUNTIME_DIR')
        sys.setprofile(exit_after_job)
    if sys.argv[1] == 'segment-unrecorded':
        from app.services.directing.task_budget import ChapterBudget

        def before_settlement(frame, event, _value):
            if event == 'call' and frame.f_code is ChapterBudget.finish_request.__code__:
                if frame.f_locals['self'].usage['requests'] == 3:
                    os._exit(81)

        sys.setprofile(before_settlement)
    elif sys.argv[1] == 'editor-received':
        from app.services.llm.task_dispatch import settle_model

        def stop_after_settlement(frame, event, value):
            if event == 'return' and frame.f_code is settle_model.__code__ and isinstance(value, tuple):
                os._exit(81)

        sys.setprofile(stop_after_settlement)
    if sys.argv[1] in ('simplification-received', 'simplification-unsaved', 'simplification-graceful',
                       'simplification-reserved', 'simplification-validated'):
        from app.services.chapters.simplification import deliver_simplification, validate_simplification
        from app.services.llm.task_dispatch import _unsupported_format, settle_model

        # 只定位已提交预占和已核验待交付的边界。所有控制和持久化仍由实际 Worker 完成。
        boundary = {
            "simplification-reserved": _unsupported_format,
            "simplification-unsaved": settle_model,
            "simplification-received": validate_simplification,
            "simplification-validated": deliver_simplification,
            "simplification-graceful": deliver_simplification,
        }[sys.argv[1]]

        def stop_before_validation(frame, event, _value):
            if event == 'call' and frame.f_code is boundary.__code__:
                if sys.argv[1] == 'simplification-graceful':
                    sys.setprofile(None)
                    os.kill(os.getpid(), signal.SIGTERM)
                    return
                os._exit(81)

        sys.setprofile(stop_before_validation)
    elif sys.argv[1] in ('before-tool', 'withdraw-tool'):
        from app.services.task_service import TaskService

        def pause_candidate(frame, event, _value):
            if (event == 'call' and frame.f_code is TaskService.record_chapter_request.__code__
                    and frame.f_locals['budget'].tool_value == 'candidate'):
                sys.setprofile(None)
                os.kill(os.getpid(), signal.SIGSTOP)

        sys.setprofile(pause_candidate)
        if sys.argv[1] == 'withdraw-tool':
            from app.core.permissions import SingleUserPermissionPolicy

            class WithdrawnChapter(SingleUserPermissionPolicy):
                async def allows(self, principal, action, resource):
                    if resource.kind == 'chapter' and action == 'execute' and sys.getprofile() is None:
                        return False
                    return await super().allows(principal, action, resource)

            asyncio.run(TaskWorker(policy=WithdrawnChapter()).run())
            sys.exit(0)
    elif sys.argv[1] == 'verified-2':
        from app.services.chapters.analysis import deliver_analysis

        def stop_before_adoption(frame, event, _value):
            if event == 'call' and frame.f_code is deliver_analysis.__code__:
                os._exit(81)

        sys.setprofile(stop_before_adoption)
    elif sys.argv[1].startswith('formal-'):
        from sqlalchemy import event
        from sqlalchemy.orm import Session
        from app.models.generation_canvas import CanvasSaveReceipt
        from app.models.task import Task

        @event.listens_for(Session, 'after_flush')
        def formal_flushed(session, _context):
            target = sys.argv[1].split('-')[1]
            if any((target == 'save' and isinstance(row, CanvasSaveReceipt))
                   or (isinstance(row, Task) and row.status == 'succeeded' and (
                       target == 'organization' and row.kind == 'directing_object_organize'
                       or target == 'repair' and row.input_snapshot.get('chapter_revision_from')))
                   for row in [*session.new, *session.dirty]):
                if sys.argv[1].endswith('-before'):
                    os._exit(81)
                session.info['formal_written'] = True

        @event.listens_for(Session, 'after_commit')
        def formal_committed(session):
            if not session.in_nested_transaction() and session.info.get('formal_written'):
                os._exit(82)
    elif sys.argv[1] in ('applied-2', 'chapter-committed'):
        from sqlalchemy import event
        from sqlalchemy.orm import Session
        from app.models.studio import Chapter

        @event.listens_for(Session, 'after_flush')
        def chapter_flushed(session, _context):
            if any(isinstance(row, Chapter) and row.understanding for row in session.dirty):
                if sys.argv[1] == 'applied-2':
                    os._exit(81)
                session.info['chapter_written'] = True

        @event.listens_for(Session, 'after_commit')
        def chapter_committed(session):
            if session.info.get('chapter_written'):
                os._exit(82)
    elif sys.argv[1].startswith('storyboard-last-'):
        from app.services.execution_limits import OPERATION_LIMITS
        resource = sys.argv[1].split('-')[-1]
        cap = {'requests': 3, 'review': 8, 'input': 54000, 'output': 65636}.get(resource, 1)
        if resource in ('input', 'output'):
            from pathlib import Path
            from time import monotonic, sleep

            # 两场首答都已结算后才争下一份，后场等到前场的实收信号再申请。
            from app.services.directing.storyboard_harness import StoryboardHarness
            invoke = StoryboardHarness.invoke

            def overlap(self, messages, **options):
                if self.budget.usage['requests'] == 1:
                    contenders.wait()
                    if self.budget.task_id == sys.argv[1].split('-')[-2]:
                        deadline = monotonic() + 15
                        while not (Path.home() / 'received').exists():
                            assert monotonic() < deadline
                            sleep(.01)
                return invoke(self, messages, **options)

            StoryboardHarness.invoke = overlap
        if resource == 'review':
            resource = 'requests'
        OPERATION_LIMITS[resource] = min(OPERATION_LIMITS[resource], cap)
    elif sys.argv[1] == 'storyboard-operation-two':
        from app.services.execution_limits import OPERATION_LIMITS
        OPERATION_LIMITS['requests'] = min(OPERATION_LIMITS['requests'], 2)
    elif sys.argv[1] == 'division-two':
        # 隔离回放仅降低划分任务请求上限，保留原计数、预占及停止判断。
        from app.services.directing.task_budget import LIMITS
        requests, seconds = LIMITS['directing_divide']
        LIMITS['directing_divide'] = (min(requests, 2), seconds)
    elif sys.argv[1] in ('chat-send', 'chat-publish', 'chat-response'):
        from tests.agent_validation.lab_mysql_reclaim import pause_once
        pause_once(sys.argv[1].split('-')[1])
    elif sys.argv[1] == 'adopted':
        sys.setprofile(exit_after_job)
    elif sys.argv[1].startswith('staged'):
        # 仅改变开发样本的提示资料。冻结授权、查证、计量和业务复核均使用原实现。
        invoke = BudgetedModel.invoke

        def staged(self, messages, **options):
            if sys.argv[1].startswith('staged-'):
                data = json.loads(messages[1].content)
                data['raw_text'] = data['raw_text'][:int(sys.argv[1].split('-')[1])]
                user = messages[1].model_copy(update={'content': json.dumps(data, ensure_ascii=False)})
                messages = [messages[0], user, *messages[2:]]
            elif not any(getattr(m, 'tool_call_id', '') == 'submit_events' for m in messages):
                data = json.loads(messages[1].content)
                data['raw_text'] = ' ' * 22 + data['raw_text'][22:]
                user = messages[1].model_copy(update={'content': json.dumps(data, ensure_ascii=False)})
                messages = [messages[0], user, *messages[2:]]
            return invoke(self, messages, **options)

        BudgetedModel.invoke = staged
    else:
        threading.setprofile(interrupt)
    asyncio.run(main())
