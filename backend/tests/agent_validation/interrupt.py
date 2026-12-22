"""Terminate the real process on entry to, or normal return from, the metered model."""
import asyncio
import os
import signal
import sys
import threading

from app.services.directing.task_budget import BudgetedModel
from app.task_worker import TaskWorker, main


calls = 0
contenders = threading.Barrier(2, timeout=10)


def interrupt(frame, event, value):
    global calls
    if sys.argv[1] == 'takeover' and event == 'return' and value is not None and frame.f_code is BudgetedModel.invoke.__code__:
        os.kill(os.getpid(), signal.SIGSTOP)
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


if __name__ == '__main__':
    if sys.argv[1] in ('takeover', 'late'):
        # Independent deployment identity for the overlapping Worker processes.
        os.environ.pop('JELLYFISH_DEV_RUNTIME_DIR')
        sys.setprofile(exit_after_job)
    threading.setprofile(interrupt)
    asyncio.run(main())
