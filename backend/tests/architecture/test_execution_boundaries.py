"""Check the execution boundary in the regular backend suite."""

import ast
from collections import Counter
from pathlib import Path

import pytest


@pytest.mark.parametrize("path,source", [
    ("agent_execution/check.py", "from ..services import chapters"),
    ("agent_execution/check.py", "import sqlalchemy"),
    ("agent_execution/check.py", "from app.services.chat import laboratory as lab"),
])
def test_core_rejects_external_dependencies(path, source):
    assert violations(path, source) == [f"{path}:1 dependency: {source}"]


REVIEWED = Counter(Path(__file__).with_name("execution_sites.txt").read_text().splitlines())


def violations(path, source, approved=None):
    tree = ast.parse(source)
    errors = []
    rules = path.startswith("agent_execution/")
    if rules or path.startswith(("core/", "models/", "schemas/", "api/")):
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom):
                if rules and node.level == 1:
                    continue
                modules = ["." * node.level + (node.module or "")]
            elif isinstance(node, ast.Import):
                modules = [item.name for item in node.names]
            else:
                continue
            for module in modules:
                if rules:
                    allowed = module.split(".")[0] in {
                        "collections", "typing", "dataclasses", "graphlib", "__future__"
                    } or module == "app.core.identity" or module.startswith("app.agent_execution.")
                    forbidden = not allowed
                else:
                    target = module.lstrip(".")
                    forbidden = target.removeprefix("app.").split(".")[0] in {"langgraph", "standard_workflows"}
                    if target in {"app", ""} and isinstance(node, ast.ImportFrom):
                        forbidden = any(item.name == "standard_workflows" for item in node.names)
                if forbidden:
                    errors.append(f"{path}:{node.lineno} dependency: {ast.unparse(node)}")
                    break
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
    sites = list(guarded_sites(tree))
    admitted = {owner for _, owner, _, symbol, _ in sites if symbol == "admit"}
    for node, owner, name, symbol, resolved in sites:
        scope = getattr(owner, "name", "<module>")
        if symbol == "receive":
            if not metered_delivery_allowed(owner, node, resolved):
                errors.append(f"{path}:{node.lineno} missing control")
            continue
        if symbol == "ExecutionContext" and owner not in admitted:
            errors.append(f"{path}:{node.lineno} missing admission")
        if not has_control(path, scope, node, symbol, resolved):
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
    parents = {child: node for node in ast.walk(tree) for child in ast.iter_child_nodes(node)}
    aliases = {}

    def enclosing(node):
        while node in parents and not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            node = parents[node]
        return node

    def resolve(expr, scope):
        name = ast.unparse(expr)
        root, dot, tail = name.partition(".")
        while scope is not None:
            if (scope, root) in aliases:
                return aliases[scope, root] + dot + tail
            scope = enclosing(parents[scope]) if scope in parents else None
        return name

    # Retain the spelling at the call site for review, but classify the bound callable.
    bindings = (ast.ImportFrom, ast.Assign, ast.AnnAssign, ast.Call)
    for node in sorted((n for n in ast.walk(tree) if isinstance(n, bindings)), key=lambda n: n.lineno):
        current = enclosing(node)
        if isinstance(node, ast.ImportFrom):
            for item in node.names:
                if node.module in {"httpx", "requests"}:
                    aliases[current, item.asname or item.name] = f"{node.module}.{item.name}"
                elif item.asname:
                    aliases[current, item.asname] = item.name
            continue
        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            for target in targets:
                if isinstance(target, ast.Name) and isinstance(node.value, (ast.Name, ast.Attribute)):
                    aliases[current, target.id] = resolve(node.value, current)
            continue
        if node in getattr(parents.get(node), "decorator_list", []):
            continue
        name = ast.unparse(node.func)
        resolved = resolve(node.func, current)
        symbol = resolved.split(".")[-1]
        if symbol not in {
            "receive", "send", "post", "request", "aconnect_sse",
            "reserve_request", "execute_turn_tool", "reserve_work",
            "admit", "ExecutionContext", "invoke", "ainvoke", "stream", "astream", "generate", "agenerate", "batch", "abatch",
            "create_agent", "create_deep_agent", "build_chat_agent", "ChatOpenAI", "OpenAI", "AsyncOpenAI",
            "init_chat_model", "OpenAICompatibleChat", "LangChainChatModelAdapter", "bind_text_provider",
            "build_langchain_chat", "build_text_chat_model", "build_provider_agent_model",
        } and not resolved.endswith((".completions.create", ".responses.create")):
            continue
        yield node, current, name, symbol, resolved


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
    docs = {owner.body[0].value for owner in ast.walk(tree)
            if isinstance(owner, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
            and ast.get_docstring(owner, clean=False) is not None}
    for node in ast.walk(tree):
        if node in docs:
            continue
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


@pytest.mark.parametrize("scope", ["invoke", "ainvoke"])
def test_dependency_provider_cannot_send_even_with_old_approval(scope):
    approved = Counter([f"dependencies.py {scope} client.post"])
    prefix, wait = ("async ", "await ") if scope == "ainvoke" else ("", "")
    source = f"{prefix}def {scope}():\n    {wait}client.post(url, json=payload)"
    assert violations("dependencies.py", source, approved) == ["dependencies.py:2 missing control"]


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


def preceding_statements(body, target):
    """Follow the delivery branch, ignoring decisions in branches it can skip."""
    for stmt in body:
        if target in ast.walk(stmt):
            for field in ("body", "orelse"):
                nested = getattr(stmt, field, [])
                if any(target in ast.walk(child) for child in nested):
                    yield from preceding_statements(nested, target)
            break
        # Meter.perform reserves under a lock, then calls the receiver outside it.
        if isinstance(stmt, (ast.With, ast.AsyncWith)):
            yield from preceding_statements(stmt.body, target)
        else:
            yield stmt


def metered_delivery_allowed(owner, node, resolved):
    """Check typed and narrowed Metered receivers, including local receiver aliases."""
    if not isinstance(owner, (ast.FunctionDef, ast.AsyncFunctionDef)):
        return True
    receiver = resolved.removesuffix(".receive")
    typed = any(arg.arg == receiver and arg.annotation and ast.unparse(arg.annotation).split(".")[-1] == "Metered"
                for arg in (*owner.args.posonlyargs, *owner.args.args, *owner.args.kwonlyargs))
    narrowed = any(
        isinstance(branch, ast.If) and isinstance(branch.test, ast.Call)
        and ast.unparse(branch.test.func) == "isinstance" and len(branch.test.args) == 2
        and ast.unparse(branch.test.args[0]) == receiver
        and ast.unparse(branch.test.args[1]).split(".")[-1] == "Metered"
        and any(node in ast.walk(stmt) for stmt in branch.body)
        for branch in ast.walk(owner)
    )
    if not typed and not narrowed and not any(ast.unparse(arg) == f"{receiver}.work.ref" for arg in node.args):
        return True
    # Require an early exit on refusal for the same request, not a discarded decision.
    preceding = list(preceding_statements(owner.body, node))
    for index, assignment in enumerate(preceding):
        if not isinstance(assignment, ast.Assign) or not isinstance(assignment.value, ast.Call):
            continue
        call = assignment.value
        if not isinstance(call.func, ast.Attribute) or call.func.attr != "decide":
            continue
        if not any(kw.arg == "work" and ast.unparse(kw.value) == f"{receiver}.work" for kw in call.keywords):
            continue
        result = ast.unparse(assignment.targets[0])
        refused = {f"{result}.decision.action != 'continue'", f"{result}.decision.reason != 'reserved'"}
        for guard in preceding[index + 1:]:
            if not isinstance(guard, ast.If):
                continue
            if (isinstance(guard.test, ast.BoolOp) and isinstance(guard.test.op, ast.Or)
                    and refused <= {ast.unparse(term) for term in guard.test.values}
                    and isinstance(guard.body[-1], (ast.Return, ast.Raise))):
                return True
    return False


def has_control(path, scope, node, symbol, resolved):
    """Site review cannot turn a business tool into a transport or Agent factory."""
    if path.startswith("standard_workflows/") and symbol in {"reserve_work", "reserve_request", "execute_turn_tool"}:
        return False
    canvas = path.startswith("services/generation_canvas/")
    if canvas and not has_canvas_control(node, symbol):
        return False
    if symbol == "create_deep_agent" and not canvas:
        return (path == "services/chat/harness.py" and scope == "build_chat_agent"
                and any(k.arg == "middleware" and ast.unparse(k.value) == "layers" for k in node.keywords))
    if symbol == "create_agent":
        return path == "chains/agents/base.py" and (
            resolved == "self.create_agent" or (scope == "create_agent" and any(
                k.arg is None and ast.unparse(k.value) == "kwargs" for k in node.keywords
            ))
        )
    if symbol == "stream" and resolved.endswith(("client.stream", "httpx.stream", "requests.stream")):
        return path.startswith("core/integrations/") or path == "scripts/character_originals.py"
    if symbol in {"send", "request", "post", "aconnect_sse", "create", "OpenAI", "AsyncOpenAI", "ChatOpenAI"}:
        # Domain commands also use send/request. They do not implement a provider transport.
        if resolved in {"commands.send", "laboratory.send", "assistant.send", "self.send", "send",
                        "text_trials.send", "CanvasAssistant(db, project_id).send", "request",
                        "self.request", "self.budget.request"}:
            return True
        return (path.startswith("core/integrations/")
                or (path == "services/generation/media_execution.py" and scope == "_authorized_download"))
    return True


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


def test_tool_cannot_hide_an_async_stream_behind_local_aliases():
    source = """async def lookup():
    stream_model = model.astream
    run = stream_model
    async for chunk in run(prompt):
        yield chunk
"""
    assert violations("services/tools.py", source) == ["services/tools.py:4 unreviewed call"]


@pytest.mark.parametrize("setup,call", [
    ("from deepagents import create_deep_agent as make", "make(model=model, tools=[write])"),
    ("from langchain.agents import create_agent as make", "make(model=model)"),
    ("dispatch = client.responses.create", "dispatch(input=text)"),
    ("dispatch = client.post", "dispatch(url, json=body)"),
    ("dispatch = client.send", "dispatch(request)"),
    ("dispatch = client.request", "dispatch('POST', url)"),
])
def test_listing_a_tool_does_not_authorize_raw_clients_or_agents(setup, call):
    source = f"async def lookup():\n    {setup}\n    return await {call}"
    key = f"services/tools.py lookup {call.split('(')[0]}"
    assert violations("services/tools.py", source, Counter([key])) == ["services/tools.py:3 missing control"]


def test_text_trial_requires_admission_even_without_observations():
    path = "services/chat/text_trial_control.py"
    source = (Path(__file__).parents[2] / "app" / path).read_text()
    assert violations(path, source) == []
    tree = ast.parse(source)
    admission, = [n for n in ast.walk(tree) if isinstance(n, ast.Call) and ast.unparse(n.func) == "admit"]
    admission.args[1] = ast.Constant(value=None)
    changed = ast.unparse(tree)
    line = next(i for i, text in enumerate(changed.splitlines(), 1) if "admit(" in text)
    assert violations(path, changed) == [f"{path}:{line} missing declaration"]

    admission.func = ast.Name(id="bypass")
    changed = ast.unparse(tree)
    line = next(i for i, text in enumerate(changed.splitlines(), 1) if "ExecutionContext(" in text)
    assert violations(path, changed) == [f"{path}:{line} missing admission"]


def test_retired_names_in_documentation_and_negative_examples_are_not_calls(tmp_path):
    (tmp_path / "notes.py").write_text('"""JELLYFISH_SOURCE_LIMITS"""\n# client.post(url)')
    (tmp_path / "examples.py").write_text('negative = "create_deep_agent(model)"')
    assert inspect_application(tmp_path, Counter()) == []


@pytest.mark.parametrize("setup,call", [
    ("from httpx import request as api", "api('POST', url)"),
    ("from httpx import stream as api", "api('POST', url)"),
    ("api = client.stream", "api('POST', url)"),
])
def test_reviewed_tool_cannot_dispatch_http_by_alias(setup, call):
    source = f"{setup}\nasync def lookup():\n    return {call}"
    assert violations("services/tools.py", source, Counter(["services/tools.py lookup api"])) == [
        "services/tools.py:3 missing control"
    ]


def test_execution_rules_cannot_import_workflow_orchestration():
    path = "agent_execution/check.py"
    assert violations(path, "from app.standard_workflows import assemble") == [
        f"{path}:1 dependency: from app.standard_workflows import assemble"
    ]


@pytest.mark.parametrize("path,source", [
    ("core/story.py", "from langgraph.graph import StateGraph as Graph"),
    ("models/story.py", "import langgraph.types as types"),
    ("schemas/story.py", "from langgraph import types"),
    ("core/contracts/story.py", "from app.standard_workflows import Workflow"),
    ("api/story.py", "from app import standard_workflows as flows"),
])
def test_graph_dependencies_stay_in_orchestration(path, source):
    assert violations(path, f"if TYPE_CHECKING:\n    {source}") == [
        f"{path}:2 dependency: {source}"
    ]


def test_business_orchestration_can_use_native_graph_and_shared_rules():
    source = """from langgraph.graph import StateGraph
from app.standard_workflows import assemble
from app import agent_execution as ae
"""
    assert violations("services/story/workflow.py", source) == []


@pytest.mark.parametrize("module,symbol,args", [
    ("agent_execution", "reserve_work", "accepted, ledger, facts, work"),
    ("services.llm.execution_ledger", "reserve_request", "state, accepted, body, caps, owner, claim"),
    ("services.llm.execution_ledger", "execute_turn_tool", "state, accepted, claim, value='effect'"),
])
def test_workflow_cannot_bypass_shared_decision(module, symbol, args):
    path = "standard_workflows/entry.py"
    source = f"from app.{module} import {symbol} as invoke_directly\nsubmit = invoke_directly\n"
    assert violations(path, source + f"submit({args})") == [f"{path}:3 missing control"]


def test_workflow_may_request_shared_decision():
    source = """from app.agent_execution import ExecutionRules
from app.standard_workflows.metering import Metered
def perform(action: Metered):
    rules = ExecutionRules(accepted, operation.ledger(accepted))
    result = rules.decide(facts, basis, feedback, work=action.work)
    if result.decision.action != 'continue' or result.decision.reason != 'reserved':
        return result.decision
    updated = operation.apply(accepted, result.ledger)
    return action.receive(action.work.ref)
"""
    assert violations("standard_workflows/entry.py", source) == []


@pytest.mark.parametrize("attempt", [
    "pass", "rules.check(work=item.work)", "rules.decide(facts, basis, feedback, work=other.work)",
    "rules.decide(facts, basis, feedback, work=item.work)",
])
def test_workflow_cannot_deliver_metered_action_directly(attempt):
    source = f"""from app.standard_workflows.metering import Metered
def bypass(item: Metered):
    {attempt}
    deliver = item.receive
    return deliver(item.work.ref)
"""
    assert violations("standard_workflows/entry.py", source) == [
        "standard_workflows/entry.py:5 missing control"
    ]


@pytest.mark.parametrize("source", [
    """def route(item):
    if isinstance(item, Metered):
        return item.receive(item.work.ref)
""",
    """def route(item: Metered):
    if conditional:
        result = rules.decide(facts, basis, feedback, work=item.work)
        if result.decision.action != 'continue' or result.decision.reason != 'reserved':
            return result.decision
    return item.receive(item.work.ref)
""",
])
def test_workflow_requires_guard_on_actual_delivery_path(source):
    assert violations("standard_workflows/entry.py", source) == [
        f"standard_workflows/entry.py:{len(source.splitlines())} missing control"
    ]
