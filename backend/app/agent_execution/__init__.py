"""供业务调用的共享执行规则。"""

from .admission import (
    ExecutionContext, ExecutionDecision, ExecutionFeedback, ExecutionOutcome,
    ExecutionPolicy, admit, verify,
)
from .eligibility import Eligibility, check_eligibility
