"""Terminate the real process on entry to, or normal return from, the metered model."""
import asyncio
import os
import sys
import threading

from app.services.directing.task_budget import BudgetedModel
from app.task_worker import main


def interrupt(frame, event, value):
    if frame.f_code is BudgetedModel.invoke.__code__ and event == sys.argv[1]:
        if event == 'call' or value is not None:
            os._exit(81)


if __name__ == '__main__':
    threading.setprofile(interrupt)
    asyncio.run(main())
