"""任务主表单一维护入口的架构护栏。"""

import ast
from pathlib import Path


def test_only_task_service_constructs_or_updates_task_rows():
    """扫描全部应用模块，禁止其他模块直接构造、批量更新或删除 Task。"""
    root = Path(__file__).parents[2] / "app"
    violations = []
    for path in root.rglob("*.py"):
        if path == root / "services/task_service.py":
            continue
        tree = ast.parse(path.read_text())
        names = {alias.asname or alias.name for node in ast.walk(tree)
                 if isinstance(node, ast.ImportFrom) and node.module == "app.models.task"
                 for alias in node.names if alias.name == "Task"}
        for node in ast.walk(tree):
            if (path.parent == root / "services/generation_canvas" and isinstance(node, ast.Attribute)
                    and isinstance(node.ctx, ast.Store) and node.attr in {"input_snapshot", "execution_progress"}
                    and isinstance(node.value, ast.Name) and node.value.id == "task"):
                violations.append(f"{path.relative_to(root)}:{node.lineno}")
            if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Name):
                continue
            creates = node.func.id in names
            mutates = node.func.id in {"update", "delete"} and node.args and isinstance(node.args[0], ast.Name) and node.args[0].id in names
            if creates or mutates:
                violations.append(f"{path.relative_to(root)}:{node.lineno}")
    assert not violations, violations


def test_worker_reports_lifecycle_through_task_service():
    """执行器不得直接赋值状态；成功、失败、取消都交给统一维护入口裁决。"""
    root = Path(__file__).parents[2] / "app"
    for relative in ("task_worker.py", "services/generation/media_execution.py", "services/script_processing_worker.py"):
        tree = ast.parse((root / relative).read_text())
        for node in ast.walk(tree):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target] if isinstance(node, (ast.AnnAssign, ast.AugAssign)) else []
            assert not any(isinstance(target, ast.Attribute) and target.attr == "status" for target in targets), relative


def test_task_write_locations():
    source = """from app.models.task import Task as Row
def run(row: Row):
    projection.status = row.status
    copy = row
    copy.status = 'failed'
    row.execution_progress = {}
"""
    assert task_writes("services/run.py", source) == [
        "services/run.py:5 copy.status", "services/run.py:6 row.execution_progress",
    ]
    assert task_writes("services/task_service.py", source) == []


def task_writes(path, source):
    """Report task writes by source location without importing the application."""
    if path == "services/task_service.py":
        return []
    tree = ast.parse(source)
    models = {alias.asname or alias.name for node in ast.walk(tree)
              if isinstance(node, ast.ImportFrom) and node.module in {"app.models.task", "app.models"}
              for alias in node.names if alias.name == "Task"}
    findings = []

    class Visitor(ast.NodeVisitor):
        aliases = {name: "Task" for name in models}
        aliases["task"] = "task-row"

        def kind(self, node):
            if isinstance(node, ast.Name):
                return self.aliases.get(node.id, node.id if node.id != "Task" else "")
            if isinstance(node, ast.Attribute):
                return node.attr
            if isinstance(node, ast.Await):
                return self.kind(node.value)
            if isinstance(node, ast.Call):
                name = self.kind(node.func)
                first = self.kind(node.args[0]) if node.args else ""
                if name == "getattr" and len(node.args) > 1 and isinstance(node.args[1], ast.Constant):
                    return node.args[1].value
                if first == "Task" and name in {"get", "Task"}:
                    return "task-row"
                if first == "Task" and name in {"query", "select"}:
                    return "task-query"
                if name in {"execute", "scalars"} and first == "task-query":
                    return "task-query"
                if name == "scalar" and first == "task-query":
                    return "task-row"
                if isinstance(node.func, ast.Attribute) and self.kind(node.func.value) == "task-query":
                    if name in {"scalar", "scalar_one", "scalar_one_or_none", "first", "one", "one_or_none"}:
                        return "task-row"
                    return "task-query"
            return ""

        def visit_ImportFrom(self, node):
            for alias in node.names:
                if alias.asname and alias.name in {"delete", "update", "insert"}:
                    self.aliases[alias.asname] = alias.name

        def visit_Call(self, node):
            name = self.kind(node.func)
            first = self.kind(node.args[0]) if node.args else ""
            query = isinstance(node.func, ast.Attribute) and self.kind(node.func.value) == "task-query"
            if (name == "Task" or name in {"delete", "update", "insert", "bulk_update_mappings"}
                    and (first in {"Task", "task-row"} or query)
                    or name == "setattr" and first == "task-row"):
                findings.append(f"{path}:{node.lineno} {ast.unparse(node.func)}")
            self.generic_visit(node)

        def visit_FunctionDef(self, node: ast.FunctionDef | ast.AsyncFunctionDef):
            outer = self.aliases
            self.aliases = outer.copy()
            for arg in node.args.args + node.args.kwonlyargs:
                if arg.annotation and ast.unparse(arg.annotation) in models:
                    self.aliases[arg.arg] = "task-row"
            self.generic_visit(node)
            self.aliases = outer

        visit_AsyncFunctionDef = visit_FunctionDef

        def visit_Assign(self, node: ast.Assign | ast.AnnAssign):
            kind = self.kind(node.value)
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            for target in targets:
                if isinstance(target, ast.Name) and kind in {"Task", "task-query", "task-row", "delete", "update", "insert", "setattr"}:
                    self.aliases[target.id] = kind
            self.generic_visit(node)

        visit_AnnAssign = visit_Assign

        def visit_Attribute(self, node):
            if isinstance(node.ctx, (ast.Store, ast.Del)):
                self.check_target(node)
            self.generic_visit(node)

        def check_target(self, node):
            # Untyped execution helpers also use root/row. Review same-named
            # fields on other models individually in the site inventory.
            if self.kind(node.value) == "task-row" or node.attr in {
                "execution_state", "execution_progress", "input_snapshot", "storyboard_interaction",
            }:
                findings.append(f"{path}:{node.lineno} {ast.unparse(node)}")

        def visit_Subscript(self, node):
            if isinstance(node.ctx, (ast.Store, ast.Del)) and isinstance(node.value, ast.Attribute):
                self.check_target(node.value)
            self.generic_visit(node)

    Visitor().visit(tree)
    return findings


def test_indirect_writes_and_reads():
    source = """from app.models.task import Task as Row
import sqlalchemy as sa
make = Row
remove = sa.delete
revise = getattr(sa, 'update')
def run(db):
    row = db.get(Row, key)
    project = select(Row.status, Row.storyboard_interaction)
    make()
    remove(Row)
    revise(Row)
    setattr(row, 'progress', 1)
    db.delete(row)
    db.query(Row).filter_by(id=1).update(values)
"""
    assert task_writes("task_worker.py", source) == [
        f"task_worker.py:{line} {call}" for line, call in enumerate(
            ("make", "remove", "revise", "setattr", "db.delete", "db.query(Row).filter_by(id=1).update"), 9)
    ]


def test_application_task_writes_match_reviewed_sites():
    root = Path(__file__).parents[2] / "app"
    actual = [site for path in sorted(root.rglob("*.py"))
              for site in task_writes(path.relative_to(root).as_posix(), path.read_text())]
    assert actual == Path(__file__).with_name("task_write_sites.txt").read_text().splitlines()


def test_untyped_checkpoint_and_bound_writer():
    source = """def save(root, task, session):
    root.execution_state = state
    erase = getattr(session, "delete")
    erase(task)
    task.execution_progress["step"] = 2
"""
    assert task_writes("services/job.py", source) == [
        "services/job.py:2 root.execution_state", "services/job.py:4 erase",
        "services/job.py:5 task.execution_progress",
    ]


def test_reexport_and_qualified_model():
    source = """from app.models import Task as Row
import app.models.task as models
from sqlalchemy import update as revise
async def run(db):
    found = await db.scalar(select(Row).where(Row.id == key))
    found.status = "done"
    revise(models.Task)
"""
    assert task_writes("services/run.py", source) == [
        "services/run.py:6 found.status", "services/run.py:7 revise",
    ]


def test_typed_alias_cannot_hide_lifecycle_write():
    source = """from app.models.task import Task
def finish(task: Task):
    row: Task = task
    projection.status = row.status
    row.status = 'done'
"""
    assert task_writes("services/run.py", source) == ["services/run.py:5 row.status"]


def test_query_results_distinguish_task_rows_from_column_projections():
    source = """from app.models.task import Task
async def write(db):
    result = await db.execute(select(Task).where(Task.id == key))
    row = result.scalar_one()
    row.status = "failed"
    other = db.query(Task).first()
    other.progress = 42
    value = (await db.execute(select(Task.kind))).scalar_one()
    value.status = "ok"
"""
    assert task_writes("service.py", source) == ["service.py:5 row.status", "service.py:7 other.progress"]
