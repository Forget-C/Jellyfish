"""G-01 检查两个独立公共包，应用装配和业务适配可以组合它们。"""

import ast
from pathlib import Path

import pytest

TASK = "core/contracts/task_operations/"
RULES = "agent_execution/"


@pytest.mark.parametrize("path,source", [
    (TASK, "from app import agent_execution as rules"),
    (TASK, "from ....services import helper as run"),
    (TASK, "import app.agents.oneshot as runner"),
    (RULES, "from app.core.contracts.task_operations import OperationRegistry"),
    (RULES, "from ..services.task_service import TaskService as Manager"),
])
def test_indirect_dependencies_stop_at_the_first_external_edge(path, source):
    module = path + "sample.py"
    assert violations(module, source) == [f"{module}:1 dependency: {source}"]


def test_adapter_and_read_only_projection_are_outside_the_cores():
    source = """
from app.agent_execution import ExecutionControl
from app.core.contracts.task_operations import OperationDefinition
if row.target_type == "chapter":
    display(row)
"""
    for path in ("services/adapter.py", "services/task_queries.py", "main.py"):
        assert not violations(path, source)


def test_application_task_independence():
    root = Path(__file__).parents[2] / "app"
    errors = [
        error
        for package in (TASK, RULES)
        for path in (root / package).rglob("*.py")
        for error in violations(path.relative_to(root).as_posix(), path.read_text())
    ]
    assert not errors, "\n".join(errors)


def violations(path, source):
    """限制首次出包依赖，即使目标只是转发调用的辅助模块。"""
    if not path.startswith((TASK, RULES)):
        return []
    task = path.startswith(TASK)
    package = TASK if task else RULES
    own = "app." + package.rstrip("/").replace("/", ".")
    allowed = {"collections", "typing", "dataclasses", "__future__"}
    allowed.update({"pydantic", "types", "json"} if task else {"graphlib"})
    errors = []
    dynamic = {"__import__", "__builtins__", "eval", "exec", "globals", "locals", "vars"}
    if task:
        dynamic.add("getattr")
    tree = ast.parse(source)
    if task:
        for site in business_dispatch(tree):
            errors.append(f"{path}:{site.lineno} business dispatch: {ast.unparse(site)}")
    lookups = {"getattr"}
    for stmt in ast.walk(tree):
        if isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Name) and stmt.value.id in lookups:
            lookups.update(target.id for target in stmt.targets if isinstance(target, ast.Name))
    reflected = {
        target.id for stmt in ast.walk(tree)
        if isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Call)
        and isinstance(stmt.value.func, ast.Name) and stmt.value.func.id in lookups
        for target in stmt.targets if isinstance(target, ast.Name)
    }
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in reflected:
            errors.append(f"{path}:{node.lineno} dynamic: {ast.unparse(node)}")
        if isinstance(node, ast.Name) and node.id in dynamic:
            errors.append(f"{path}:{node.lineno} dynamic: {node.id}")
        # S02e 可读取计量字段，但不能直接执行反射得到的方法。
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Call):
            if isinstance(node.func.func, ast.Name) and node.func.func.id in lookups:
                errors.append(f"{path}:{node.lineno} dynamic: {ast.unparse(node)}")
        if isinstance(node, ast.ImportFrom):
            if node.level:
                if node.level <= path.removeprefix(package).count("/") + 1:
                    continue
                modules = ["." * node.level + (node.module or "")]
            else:
                if (
                    path == TASK + "registry.py" and node.module == "inspect"
                    and [alias.name for alias in node.names] == ["signature"]
                ):
                    continue
                modules = [node.module or ""]
        elif isinstance(node, ast.Import):
            modules = [alias.name for alias in node.names]
        else:
            continue
        for module in modules:
            if module == own or module.startswith(own + ".") or module.split(".")[0] in allowed:
                continue
            if not task and module == "app.core.identity":
                continue
            errors.append(f"{path}:{node.lineno} dependency: {ast.unparse(node)}")
            break
    return errors


@pytest.mark.parametrize("package", [TASK, RULES])
@pytest.mark.parametrize("source", [
    "load = __import__\nload(name)",
    "from importlib import import_module as load\nload(name)",
    "invoke = globals()[name]\ninvoke()",
    "getattr(adapter, name)()",
    "run = getattr(adapter, name)\nrun()",
    "run = eval\nrun(code)",
])
def test_dynamic_execution_cannot_hide_dependencies(package, source):
    assert violations(package + "sample.py", source)


@pytest.mark.parametrize("source", [
    "if item.operation_key == 'special': run()",
    "name = item.target.name\nif name in ('special', 'other'): run()",
    "match task.target_type:\n    case 'special': run()",
    "handlers = {'special': run}\nhandlers[target]()",
    "handlers.get(request.operation_key)()",
    "if payload['prompt'] == 'special': run()",
    "if request.budget > 0: run()",
    "def choose(tag): return run if tag == 'special' else stop\nchoose(request.target)",
])
def test_task_core_cannot_route_by_business_data(source):
    assert violations(TASK + "sample.py", source)


def test_generic_identity_comparison_and_exact_lookup_are_allowed():
    assert not violations(TASK + "sample.py", """
if claim.target == request.target:
    registry.lookup(request.operation_key, request.operation_version)
""")


def business_dispatch(tree):
    """只追踪选择实现的表达式，保留标识透传、版本查找和通用能力校验。"""
    selectors = {"operation_key", "target", "target_name", "target_type", "target_kind",
                 "kind", "prompt", "model", "budget", "professional_progress"}

    def uses_selector(expr):
        return any(
            isinstance(item, ast.Name) and item.id in selectors
            or isinstance(item, ast.Attribute) and item.attr in selectors
            or isinstance(item, ast.Constant) and isinstance(item.value, str) and item.value in selectors
            for item in ast.walk(expr)
        )

    def exact_lookup(index):
        if not isinstance(index, ast.Tuple) or len(index.elts) != 2:
            return False
        key, version = index.elts
        if isinstance(key, ast.Name) and isinstance(version, ast.Name):
            return (key.id, version.id) == ("operation_key", "operation_version")
        return (
            isinstance(key, ast.Attribute) and isinstance(version, ast.Attribute)
            and (key.attr, version.attr) == ("operation_key", "operation_version")
            and ast.dump(key.value) == ast.dump(version.value)
        )

    nodes = list(ast.walk(tree))
    literals = {
        target.id for node in nodes if isinstance(node, (ast.Assign, ast.AnnAssign))
        and isinstance(node.value, ast.Constant) and node.value.value is not None
        for target in (node.targets if isinstance(node, ast.Assign) else [node.target])
        if isinstance(target, ast.Name)
    }
    helpers = {node.name: node.args for node in nodes if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))}
    # 调用可能出现在定义之后，按传参和本地别名传播到集合稳定。
    size = 0
    while size != len(selectors):
        size = len(selectors)
        for node in nodes:
            if (
                isinstance(node, (ast.Assign, ast.AnnAssign))
                and isinstance(node.value, (ast.Name, ast.Attribute, ast.Subscript, ast.Call, ast.Tuple))
                and not exact_lookup(node.value)
                and uses_selector(node.value)
            ):
                targets = node.targets if isinstance(node, ast.Assign) else [node.target]
                selectors.update(target.id for target in targets if isinstance(target, ast.Name))
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                params = helpers.get(node.func.id)
                if params is None:
                    continue
                names = {param.arg for param in params.args + params.kwonlyargs}
                for keyword in node.keywords:
                    if keyword.arg in names and uses_selector(keyword.value):
                        selectors.add(keyword.arg)
                for param, arg in zip(params.posonlyargs + params.args, node.args):
                    if uses_selector(arg):
                        selectors.add(param.arg)
    for node in nodes:
        if isinstance(node, ast.Compare) and uses_selector(node):
            if any(
                isinstance(item, ast.Constant) and item.value is not None
                or isinstance(item, ast.Name) and (item.id.isupper() or item.id in literals)
                or isinstance(item, ast.Attribute) and item.attr.isupper()
                for item in ast.walk(node)
            ):
                yield node
        if isinstance(node, ast.Match) and uses_selector(node.subject):
            yield node
        if isinstance(node, ast.Subscript) and uses_selector(node.slice):
            if not isinstance(node.slice, ast.Constant) and not exact_lookup(node.slice):
                yield node
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            if node.func.attr == "get" and node.args and uses_selector(node.args[0]):
                if not isinstance(node.args[0], ast.Constant) and not exact_lookup(node.args[0]):
                    yield node


def test_keyword_forwarding_cannot_hide_dispatch():
    source = """
def choose(*, tag):
    return run if tag == "special" else stop
choose(tag=request.operation_key)
"""
    assert violations(TASK + "sample.py", source) == [
        'core/contracts/task_operations/sample.py:3 business dispatch: tag == \'special\'',
    ]


def test_reflection_alias_cannot_hide_dynamic_execution():
    assert violations(RULES + "sample.py", "lookup = getattr\nlookup(adapter, name)()")


@pytest.mark.parametrize("source", [
    "handlers[(request.target, request.operation_version)]()",
    "handlers.get((request.operation_key, request.target))()",
    "name = request.target.lower()\nif name == 'special': run()",
    "name: str = normalize(request.target)\nif name == 'special': run()",
])
def test_indirect_dispatch_cannot_use_exact_lookup(source):
    assert violations(TASK + "sample.py", source)


def test_exact_operation_lookup_only():
    assert not violations(TASK + "sample.py", """
definitions[(request.operation_key, request.operation_version)]
definitions.get((operation_key, operation_version))
""")


@pytest.mark.parametrize("source", [
    "import inspect", "from inspect import signature, getmembers",
    "from inspect import getmembers as signature",
])
def test_signature_check_cannot_import_reflection(source):
    assert violations(TASK + "registry.py", source)


def test_tuple_alias_preserves_dispatch_source():
    assert violations(TASK + "sample.py", """
key = (request.target, request.operation_version)
alias = key
handlers[alias]()
""")
    assert not violations(TASK + "sample.py", """
key = (request.operation_key, request.operation_version)
definitions[key]
""")


def test_named_business_value_cannot_hide_dispatch():
    tree = ast.parse("""SPECIAL = 'chapter'
if request.target_type == SPECIAL: run()
if request.kind == Kind.CHAPTER: run()
if request.target == claim.target: verify()
special = "chapter"
if request.target_type == special: run()
""")
    assert [node.lineno for node in business_dispatch(tree)] == [2, 3, 6]
