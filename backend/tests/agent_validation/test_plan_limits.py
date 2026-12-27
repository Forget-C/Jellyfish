"""模型单次容量与任务总额分别生效。"""
import pytest
from langchain_core.messages import HumanMessage

from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.core.integrations.text_capabilities import describe_model
from app.services.directing.task_budget import BudgetExceeded, ChapterBudget


@pytest.mark.parametrize("kind", ["chapter_analysis", "shooting_direction"])
def test_combined_context_caps_output_and_rejects_oversize_input(kind):
    profile = ModelCapabilityProfile(context_window=2048, max_input_tokens=1024)
    features = describe_model("openai", "controlled", profile, operation="chat")
    budget = ChapterBudget(kind, 60, {})
    if kind == "chapter_analysis":
        budget.source_basis = {"chapter": "one"}
    budget.configure_output({}, features)
    size, options = budget.start_request([HumanMessage("一段话")])
    assert size + options[budget.output_key] == 2048
    with pytest.raises(BudgetExceeded, match="模型上下文"):
        budget.start_request([HumanMessage("场" * 400)])
