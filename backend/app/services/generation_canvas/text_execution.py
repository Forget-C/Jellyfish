"""每个单卡正文或独立检查任务只授权一次模型请求。助手提交同样由独立任务核算，不消费轮次额度。"""

from app.agent_execution import ExecutionContext, ExecutionPolicy, admit
from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.core.integrations.media_provider import ProviderDataError
from app.services.generation_canvas.assistant_execution import configure_output
from app.services.llm.task_dispatch import unsupported_format
from app.services.generation_canvas.store import CanvasStore
from app.services.llm.execution_ledger import reserve_model


def freeze_text_task(task, *, root_id=None):
    """单次检查或正文任务没有授权工具、修复或重试。把范围与输入摘要绑定到本次受理。"""
    task.input_snapshot.update(operation_root=root_id or task.id, execution_policy=dict(requests=1, tools=0, corrections=0))
    task.execution_progress = dict(format_version=1, basis=CanvasStore.command_digest(task.input_snapshot))


def reserve_text(task, root, principal, body):
    """在共享派发锁内核对受理依据，按实际请求和当前领取人预占。"""
    state = task.execution_progress
    if ((task is not root and not task.input_snapshot.get('canvas_variants'))
            or not state or state.get('basis') != CanvasStore.command_digest(task.input_snapshot)
            or body.get('tools') or body.get('functions')):
        raise ProviderDataError('invalid_canvas_text_request')
    scope = frozenset({task.target_id})
    admission = admit(ExecutionContext(
        principal=principal, carrier='task', carrier_id=task.id, operation_id=root.id,
        goal='canvas_check' if task.kind == 'canvas_check' else 'canvas_text', scope=scope, authorized_scope=scope, basis=state['basis'],
        claim_id=task.worker_instance_id,
    ), ExecutionPolicy(**task.input_snapshot['execution_policy']))
    caps = ModelCapabilityProfile.model_validate(task.input_snapshot['execution_config'].get('capability_profile') or {})
    if admission.action != 'request' or not caps.text_inputs or not caps.text_outputs:
        raise ProviderDataError('invalid_canvas_text_request')
    return reserve_model(task, root, admission, body, caps, task.worker_instance_id)


def configure_text(params, frozen, *, check=False):
    """检查保留结构化协议，正文卡片只要求文本。明确不支持的可选格式在构建首个请求前移除。"""
    configure_output(params, ModelCapabilityProfile.model_validate(frozen.capability_profile or {}))
    if check:
        return
    for key in (None, 'model_kwargs', 'extra_body'):
        options = params if key is None else dict(params.get(key) or {})
        if unsupported_format(frozen, options):
            options.pop('response_format', None)
            if 'text' in options:
                options['text'] = {k: v for k, v in options['text'].items() if k != 'format'}
            if key:
                params[key] = options
