"""供业务调用的共享执行规则。"""

from .admission import (
    ExecutionContext, ExecutionDecision, ExecutionFeedback, ExecutionOutcome,
    ExecutionPolicy, GoalGap, admit, verify,
)
from .activity import Activity
from .assignment import Assignment
from .operations import Operation, OperationKey, OperationResult, operation_key
from .extension import BudgetApproval, ExtensionResult, extend_budget
from .evidence import ExecutionProgress, Finding, HumanAnswer, Problem, Search
from .budget import (
    BudgetDecision, BudgetLayer, CapacityCheck, ExecutionBudget, NecessaryStep,
    check_budget, plan_budget, reserve_budget,
)
from .eligibility import Eligibility, check_eligibility
from .basis import AdoptionReceipt, BasisCheck, BasisReview, ModelCheck, check_basis
from .human import HumanQuestion, HumanReview, check_human, keep_and_finish
from .calls import CallDecision, CallLedger, CallRecord, CallRef, record_call
from .exploration import Exploration, Judgment, Query
from .tokens import TokenRequest, TokenUsage
from .dispatch import DispatchDecision, check_dispatch
from .corrections import Correction
from .work import WorkDecision, WorkRequest, reserve_work
from .checkpoint import ExecutionCheckpoint, resume
from .control import ControlResult, ExecutionControl, ExecutionRules
from .continuation import Continuation, continue_work
