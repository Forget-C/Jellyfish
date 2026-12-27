"""Check the execution boundary in the regular backend suite."""

import ast
from collections import Counter
from pathlib import Path

import pytest


@pytest.mark.parametrize("path,source", [
    ("agent_execution/check.py", "from ..services import chapters"),
    ("agent_execution/check.py", "import sqlalchemy"),
])
def test_core_rejects_external_dependencies(path, source):
    assert violations(path, source) == [f"{path}:1 dependency"]


REVIEWED = Counter(Path(__file__).with_name("execution_sites.txt").read_text().splitlines())


def violations(path, source, approved=None):
    tree = ast.parse(source)
    errors = []
    if path.startswith("agent_execution/"):
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom):
                if node.level == 1:
                    continue
                modules = ["." * node.level + (node.module or "")]
            elif isinstance(node, ast.Import):
                modules = [item.name for item in node.names]
            else:
                continue
            for module in modules:
                if module.split(".")[0] not in {"collections", "typing", "dataclasses", "graphlib", "__future__"} and (
                    module != "app.core.identity" and not module.startswith("app.agent_execution.")
                ):
                    errors.append(f"{path}:{node.lineno} dependency")
    for node, _ in experiment_sites(tree):
        errors.append(f"{path}:{node.lineno} experiment")
    if path.startswith(("services/chapters/", "services/directing/")) and path != "services/directing/task_budget.py":
        for node in ast.walk(tree):
            if isinstance(node, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
                targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "update":
                targets = [node.func.value]
            else:
                continue
            if any(isinstance(item, ast.Attribute) and ast.unparse(item.value).endswith("budget") and item.attr in {
                "task_limits", "operation_limits", "requests", "limit_seconds"
            } for target in targets for item in ast.walk(target)):
                errors.append(f"{path}:{node.lineno} budget mutation")
    if approved is None:
        approved = REVIEWED.copy()
    for node, scope, name, symbol in guarded_sites(tree):
        if path.startswith("services/generation_canvas/") and not has_canvas_control(node, symbol):
            errors.append(f"{path}:{node.lineno} missing control")
        if symbol in {"reserve_request", "execute_turn_tool", "reserve_work"}:
            if path.startswith("services/chat/") and not has_lab_control(node, symbol):
                errors.append(f"{path}:{node.lineno} missing control")
            continue
        if missing_declaration(node, symbol, scope):
            errors.append(f"{path}:{node.lineno} missing declaration")
        if symbol in {"ExecutionContext", "admit"}:
            continue
        key = f"{path} {scope} {name}"
        approved[key] -= 1
        if approved[key] < 0:
            errors.append(f"{path}:{node.lineno} unreviewed call")
    return errors


def inspect_application(root, reviewed):
    approved = reviewed.copy()
    errors = [error for path in root.rglob("*.py")
              for error in violations(path.relative_to(root).as_posix(), path.read_text(), approved)]
    errors.extend(f"remove obsolete approval: {key}" for key in approved.elements())
    return errors


def test_application_execution_boundaries():
    errors = inspect_application(Path(__file__).parents[2] / "app", REVIEWED)
    assert not errors, "\n".join(errors)


@pytest.mark.parametrize("source", [
    "from deepagents import create_deep_agent as make\nmake(model='uncontrolled')",
    "model.ainvoke(messages)", "tool_model.invoke(prompt)", "client.astream(messages)",
    "client.chat.completions.create(messages=[])", "client.responses.create(input=data)",
    "build_provider_agent_model(model=model)", "bind_text_provider(config)",
    "OpenAI()", "ChatOpenAI()", "create_agent(model)",
    "client.post(url, json=body)", "http.send(request)", "transport.request(method, url)",
])
def test_new_inference_sites_must_be_reviewed(source):
    assert f"services/new.py:{len(source.splitlines())} unreviewed call" in violations("services/new.py", source)


def guarded_sites(tree):
    aliases = {item.asname: item.name for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)
               for item in node.names if item.asname}
    parents = {child: node for node in ast.walk(tree) for child in ast.iter_child_nodes(node)}
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        if node in getattr(parents.get(node), "decorator_list", []):
            continue
        name = ast.unparse(node.func)
        symbol = aliases.get(name, name.split(".")[-1])
        if symbol not in {
            "send", "post", "request", "aconnect_sse",
            "reserve_request", "execute_turn_tool", "reserve_work",
            "admit", "ExecutionContext", "invoke", "ainvoke", "stream", "astream", "generate", "agenerate", "batch", "abatch",
            "create_agent", "create_deep_agent", "build_chat_agent", "ChatOpenAI", "OpenAI", "AsyncOpenAI",
            "init_chat_model", "OpenAICompatibleChat", "LangChainChatModelAdapter", "bind_text_provider",
            "build_langchain_chat", "build_text_chat_model", "build_provider_agent_model",
        } and not name.endswith((".completions.create", ".responses.create")):
            continue
        current = node
        while current in parents and not isinstance(current, (ast.FunctionDef, ast.AsyncFunctionDef)):
            current = parents[current]
        yield node, getattr(current, "name", "<module>"), name, symbol


@pytest.mark.parametrize("source", [
    "admit(context, None)", "ExecutionContext(principal=None, scope=scope)",
    "ExecutionContext(principal=principal, scope=None, authorized_scope=scope)",
    "ExecutionContext(principal=principal, scope=scope)",
    "build_provider_agent_model(model=model, authorize=None)",
    "build_chat_agent(model, middleware=[])",
])
def test_declaration_is_required_even_at_reviewed_sites(source):
    assert "services/new.py:1 missing declaration" in violations("services/new.py", source)


def missing_declaration(node, symbol, scope):
    def provided(position, key):
        value = node.args[position] if position is not None and position < len(node.args) else next(
            (kw.value for kw in node.keywords if kw.arg == key), None)
        if isinstance(value, ast.Constant):
            return bool(value.value)
        if isinstance(value, (ast.List, ast.Tuple, ast.Set)):
            return bool(value.elts)
        return value is not None

    if symbol == "ExecutionContext":
        return not all(provided(i, key) for i, key in [(0, "principal"), (5, "scope"), (7, "authorized_scope")])
    if symbol == "admit":
        return not provided(1, "policy")
    if symbol == "build_chat_agent":
        return not provided(None, "middleware")
    if symbol in {"build_langchain_chat", "build_provider_agent_model", "build_text_chat_model"}:
        return scope not in {"build_chat_model_from_provider", "build_default_text_llm", "build_default_text_llm_sync"} and not provided(None, "authorize")
    return False


@pytest.mark.parametrize("source", [
    "os.getenv('JELLYFISH_SOURCE_LIMITS')", "os.environ['JELLYFISH_EXECUTION_EXPERIMENT']",
    "snapshot.get('source_agent')", "snapshot.update(source_agent=True)",
    "if task_budget.SOURCE_VARIANT: run()", "config.get('source_variant')", "os.getenv('JELLYFISH_SOURCE_AGENT')",
])
def test_experiment_switch_cannot_select_new_execution_paths(source):
    assert violations("services/new.py", source) == ["services/new.py:1 experiment"]


def experiment_sites(tree):
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            key = node.value
        elif isinstance(node, ast.keyword):
            key = node.arg or ""
        elif isinstance(node, ast.Attribute):
            key = node.attr
        elif isinstance(node, ast.Name):
            key = node.id
        else:
            continue
        if key in {"source_agent", "SOURCE_VARIANT", "source_variant", "JELLYFISH_SOURCE_LIMITS", "JELLYFISH_SOURCE_AGENT"} or (
            key.startswith("JELLYFISH_") and key.endswith(("_EXPERIMENT", "_VARIANT", "_LIMITS"))
        ):
            yield node, key


def test_reviewed_compaction_does_not_allow_a_second_send():
    path = "services/chat/compaction.py"
    send = "client.ainvoke(messages)"
    assert violations(path, f"def summarize_conversation():\n    {send}") == []
    assert violations(path, f"def summarize_conversation():\n    {send}\n    {send}") == [
        f"{path}:3 unreviewed call"
    ]


def test_removed_site_cannot_leave_permission_for_future_use(tmp_path):
    (tmp_path / "old.py").write_text("")
    assert inspect_application(tmp_path, Counter(["old.py run client.invoke"])) == [
        "remove obsolete approval: old.py run client.invoke"
    ]


@pytest.mark.parametrize("source", [
    "llm.budget.task_limits['requests'] += 1", "budget.operation_limits['tools'] = 999",
    "budget.task_limits.update(requests=999)", "budget.requests += 1", "llm.budget.limit_seconds = 999",
])
def test_chapter_cannot_expand_running_budget(source):
    assert violations("services/chapters/run.py", source) == ["services/chapters/run.py:1 budget mutation"]


def has_canvas_control(node, symbol):
    """Reviewed model and tool sites must retain the canvas execution safeguards."""
    args = {kw.arg: kw.value for kw in node.keywords}
    if symbol in {'reserve_work', 'execute_turn_tool'}:
        return False
    if symbol == 'reserve_request':
        reserve = args.get('reserve')
        return isinstance(reserve, ast.Call) and ast.unparse(reserve.func) == '_reservation'
    tools = args.get('tools')
    no_tools = isinstance(tools, (ast.List, ast.Tuple)) and not tools.elts
    if symbol == 'create_deep_agent':
        middleware = args.get('middleware')
        return no_tools and isinstance(middleware, (ast.List, ast.Tuple)) and any(
            ast.unparse(item) == 'review_without_tools' for item in middleware.elts
        )
    if symbol == 'build_chat_agent':
        required = {'budget'} if no_tools else {'budget', 'on_tool', 'tool_result_middleware'}
        return all(key in args and not isinstance(args[key], ast.Constant) for key in required)
    return True


def has_lab_control(node, symbol):
    if symbol == 'reserve_work':
        return False
    reservation = next((kw.value for kw in node.keywords if kw.arg == 'reserve'), None)
    return isinstance(reservation, ast.Call) and ast.unparse(reservation.func).split('.')[-1] == 'reply_reservation'


@pytest.mark.parametrize('source', [
    'reserve_request(state, decision, body, caps, owner, claim)',
    'execute_turn_tool(state, decision, owner, value="effect", reserve=reserve_work)',
    'from app.agent_execution import reserve_work as directly\ndirectly(decision, ledger, facts, work)',
])
def test_lab_actions_require_restricted_reservation(source):
    path = 'services/chat/entry.py'
    assert violations(path, source) == [f'{path}:{len(source.splitlines())} missing control']


@pytest.mark.parametrize("path", ["services/directing/scene_storyboard.py", "services/chapters/direction_agent.py"])
def test_shooting_loops_cannot_increase_authorized_requests(path):
    assert violations(path, "budget.requests *= len(parts)") == [f"{path}:1 budget mutation"]


@pytest.mark.parametrize('module,scope,source', [
    ('assistant_delegation', '_consult', 'create_deep_agent(model=client, tools=[write])'),
    ('assistant_auto_review', '_review_with_agent', 'create_deep_agent(model=client, tools=[], middleware=[])'),
    ('assistant', '_reply', 'build_chat_agent(client, middleware=[summary], tools=[], budget=None)'),
    ('assistant', '_reply', 'build_chat_agent(client, middleware=[summary], tools=tools, budget=budget)'),
    ('assistant_execution', 'reserve_reply', 'reserve_request(state, decision, body, caps, owner, claim)'),
    ('assistant_execution', 'reserve_reply', 'reserve_work(decision, ledger, facts, work)'),
])
def test_reviewed_canvas_sites_still_require_control(module, scope, source):
    path = f'services/generation_canvas/{module}.py'
    assert violations(path, f'def {scope}():\n    {source}') == [f'{path}:2 missing control']
