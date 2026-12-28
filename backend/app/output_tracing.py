"""开发观测只读取本次执行已有校验和事务结果。"""
from contextlib import contextmanager
import json
import re
from typing import get_args

from pydantic import ValidationError
from pydantic_core import ErrorType
from opentelemetry import context, trace

from app.model_inputs import approved_prose

_TRACER = context.create_key(__name__)
_EXECUTION = context.create_key("task.execute")


@contextmanager
def observe(provider):
    """通过 OTel 上下文传至执行线程，不改变全局 TracerProvider。"""
    scope = context.set_value(_TRACER, provider.get_tracer(__name__))
    token = context.attach(context.set_value(_EXECUTION, trace.get_current_span(), scope))
    try:
        yield
    finally:
        context.detach(token)


def _reading_errors(span, errors):
    """只投影本次契约拒绝的事件与固定排版字段，不重跑关系检查。"""
    def names(items, key):
        values = [item.get(key) for item in items[:16]]
        return [value if approved_prose(value) and len(value) <= 64 else None for value in values]

    details = []
    for error in errors[:12]:
        match error['loc']:
            case ('classifications', int() as row, 'events', int() as event) if error['type'] == 'value_error':
                data = error['input']
                links = data.get('relations', [])
                details.append(dict(location=f'classifications.{row}.events.{event}', reason='value_error',
                                    participants=names(data.get('participants', []), 'name'),
                                    subjects=names(links, 'subject'), targets=names(links, 'target')))
            case ('classifications', int() as row, 'references_note') if error['type'] == 'extra_forbidden':
                details.append(dict(location=f'classifications.{row}.references_note', reason='extra_forbidden'))
    if details:
        span.set_attribute('output.value', json.dumps(details, ensure_ascii=False))


@contextmanager
def validation(schema, *, fields=(), source=None):
    """schema 只传固定契约名。解析和结构检查合并执行时只计一次耗时。"""
    tracer = context.get_value(_TRACER)
    if not tracer:
        yield
        return
    with tracer.start_as_current_span(
        'output.validate', attributes={'openinference.span.kind': 'CHAIN', 'output.schema': schema},
        record_exception=False, set_status_on_exception=False,
    ) as span:
        if span.is_recording() and approved_prose(source):
            span.set_attribute('input.value', source)
        try:
            yield
        except ValidationError as error:
            if span.is_recording():
                span.set_attribute('output.outcome', 'rejected')
                span.set_attribute('output.errors', error.error_count())
                # 自定义错误可能无法安全解包。不得替换业务异常或导出输入和动态键。
                try:
                    errors = error.errors(include_url=False, include_context=False, include_input=schema == 'Reading')
                    first = errors[0]
                    if first['type'] in get_args(ErrorType):
                        span.set_attribute('output.reason', first['type'])
                    path = []
                    for part in first['loc'][:12]:
                        if not isinstance(part, int) and part not in fields:
                            break
                        path.append(str(part))
                    if path:
                        span.set_attribute('output.location', '.'.join(path))
                    if schema == 'Reading':
                        _reading_errors(span, errors)
                except Exception:  # pylint: disable=broad-exception-caught
                    pass
            raise
        except ValueError:
            span.set_attribute("output.outcome", "rejected")
            raise
        span.set_attribute('output.outcome', 'valid')


def adoption(applied):
    """事务提交后在当前任务记录采用结果，避免为未调用的交付补造耗时。"""
    if context.get_value(_TRACER) and isinstance(applied, bool):
        trace.get_current_span().set_attribute('output.adoption', 'applied' if applied else 'not_applied')


def adoption_blocked(reason):
    """仅在现有拒绝分支记录固定原因码，提交结果单独记录。"""
    if context.get_value(_TRACER):
        trace.get_current_span().set_attribute('output.adoption_reason', reason)


@contextmanager
def chapter_read(start, end, authorized, reused=0):
    """记录本轮读取的包围区间和授权片段，保留中间遮蔽的区别。"""
    tracer = context.get_value(_TRACER)
    if not tracer:
        yield
        return
    attributes = {'openinference.span.kind': 'CHAIN', 'chapter.start': start, 'chapter.end': end}
    attributes['chapter.reused_segments'] = reused
    if len(authorized) <= 32:
        attributes['chapter.ranges'] = [value for pair in authorized for value in pair]
    with tracer.start_as_current_span('chapter.read', attributes=attributes,
                                      record_exception=False, set_status_on_exception=False):
        yield


@contextmanager
def chapter_review(segments, reused):
    """复核使用既有分段成果，恢复到复核时可全部沿用。"""
    tracer = context.get_value(_TRACER)
    if not tracer:
        yield
        return
    with tracer.start_as_current_span(
        'chapter.review', record_exception=False, set_status_on_exception=False,
        attributes={'openinference.span.kind': 'CHAIN', 'chapter.segments': segments,
                    'chapter.reused_segments': reused},
    ):
        yield


def chapter_location(outcome, index=None, cursor=None):
    """仅在实际定位分支写入本次读取的坐标，不把后续语义拒绝算作定位失败。"""
    if context.get_value(_TRACER):
        span = trace.get_current_span()
        span.set_attribute('chapter.location', outcome)
        if index is not None:
            span.set_attribute('chapter.passage', index)
            span.set_attribute('chapter.cursor', cursor)


def pending_outline():
    """交付到待保存的章节理解，不能推断正式摘要已改变。"""
    if context.get_value(_TRACER):
        trace.get_current_span().set_attribute('outline.delivery', 'pending')


def outline_inputs(payload):
    """按本次核对输入顺序记录原文起点。大集合只保留数量，不导出任意正文。"""
    if span := context.get_value(_EXECUTION):
        for key in ('events', 'relations', 'features', 'questions'):
            rows = payload[key]
            span.set_attribute(f'outline.{key}_count', len(rows))
            if rows and len(rows) <= 32:
                starts = [row.get('start') for row in rows]
                if all(isinstance(start, int) and not isinstance(start, bool) for start in starts):
                    span.set_attribute(f'outline.{key}', starts)


def reference_input(reused):
    """记录组装输入时选中的已有判断数，外发另看实际模型调用。"""
    if span := context.get_value(_EXECUTION):
        span.set_attribute('chapter.reused_references', reused)


def fact_outcome(result):
    """仅记录已提交目标及单一归属缺口的原判，避免以局部结论概括多项疑问。"""
    if not context.get_value(_TRACER):
        return
    span = trace.get_current_span()
    complete = result.get('goal', {}).get('complete')
    if isinstance(complete, bool):
        span.set_attribute('facts.goal', 'complete' if complete else 'incomplete')
    stages = result.get('stages', ())
    if len(stages) != 1:
        return
    if stages[0].get('review_stop'):
        span.set_attribute('facts.review_stop', 'budget_exhausted')
    coverage = stages[0].get('coverage_gaps', ())
    if len(coverage) == 1:
        span.set_attribute('facts.coverage_action', bool(coverage[0].get('actions')))
    gaps = stages[0].get('ownership_gaps', ())
    if len(gaps) == 1 and gaps[0].get('reason') in (
        'missing_linked_counterevidence', 'independent_review_pending', 'review_budget_exhausted',
    ):
        span.set_attribute('facts.ownership', gaps[0]['reason'])
        span.set_attribute('facts.ownership_action', bool(gaps[0].get('actions')))


def fact_request_limit():
    """仅在任务请求触限且已按预算停止时调用。"""
    if context.get_value(_TRACER):
        trace.get_current_span().set_attribute('facts.stop', 'task_requests_exhausted')


def _call_id(span, identity):
    if isinstance(identity, str) and re.fullmatch("[a-f0-9]{32}", identity):
        span.set_attribute("task.call_id", identity)


def recovery(outcome, progress):
    """Only associate a single unambiguous model receipt with the recovery decision."""
    if span := context.get_value(_EXECUTION):
        span.set_attribute("task.recovery", outcome)
        calls = progress.get("calls") if isinstance(progress, dict) else None
        if isinstance(calls, dict) and len(calls) == 1:
            _call_id(span, next(iter(calls)))


def late_receipt(identity):
    """The original request settled after cancellation or loss of ownership."""
    if span := context.get_value(_EXECUTION):
        span.set_attribute("task.receipt", "late")
        _call_id(span, identity)


def script_step(step):
    """仅标记实际进入的转换或校验分支，同一任务可有多种处理。"""
    if span := context.get_value(_EXECUTION):
        span.set_attribute('script.' + step, True)


def canvas_review(results):
    """只标记解析出的建议，不推断用户采用。"""
    if span := context.get_value(_EXECUTION):
        span.set_attribute("canvas.suggestion", any(item.suggestion for item in results.values()))


def design_result(scope, result):
    """单项专业核对只看本次文字依据和既有裁定，不读取图片或重算依赖。"""
    span = context.get_value(_EXECUTION)
    if not span or not span.is_recording():
        return
    span.set_attribute('design.profession', scope.profession())
    span.set_attribute('design.status', result.status)
    fields = dict(statement=scope.statement, suggestion=scope.suggestion, script_requirements=scope.script_requirements,
                  problem=scope.problem, text=result.text)
    if review := result.review:
        span.set_attribute('design.review_method', review.method)
        span.set_attribute('design.review_dependencies', len(review.requires))
        fields.update(director=review.director, staging=review.staging, recommendation=review.recommendation)
    if len(scope.scenes) == 1:
        fields['scene_requirement'] = scope.scenes[0].get('requirements')
    for key in ('creative_direction', 'directing_requirements', 'cinematography_requirements',
                'art_requirements', 'performance_requirements', 'editing_requirements', 'sound_requirements'):
        fields[key] = scope.requirements.get(key)
    for key, value in fields.items():
        if value and approved_prose(value) and len(value) <= 2000:
            span.set_attribute('design.' + key, value)


def storyboard_result(result):
    """仅记录本轮修正结果与范围，区分原审查和已执行的复查。"""
    span = context.get_value(_EXECUTION)
    if not span or not span.is_recording():
        return
    if repair := result.get('repair_details'):
        span.set_attribute('storyboard.repair', repair['status'])
        span.set_attribute('storyboard.changes', len(repair.get('changes', ())))
    if scope := result.get('rechecked_storyboard_shots'):
        span.set_attribute('storyboard.scope_size', len(scope))
    span.set_attribute('storyboard.outcome', result['review_state'])


def storyboard_review(state, recheck):
    """记录独立审查或合并后复查的已知结果。"""
    span = context.get_value(_EXECUTION)
    if span and span.is_recording():
        span.set_attribute('storyboard.recheck' if recheck else 'storyboard.review', state)


@contextmanager
def storyboard_replan(change):
    """仅在执行已确认的拆合镜时记录固定动作与镜头数量。"""
    tracer = context.get_value(_TRACER)
    if not tracer or change.kind not in ('split', 'merge'):
        yield
        return
    with tracer.start_as_current_span(
        'storyboard.replan', record_exception=False, set_status_on_exception=False,
        attributes={'openinference.span.kind': 'CHAIN', 'storyboard.change': change.kind,
                    'storyboard.before': len(change.shot_ids), 'storyboard.after': len(change.excerpts)},
    ) as span:
        try:
            yield
        except Exception:
            span.set_attribute('output.outcome', 'failed')
            raise
        span.set_attribute('output.outcome', 'valid')


def storyboard_prompt(card, inputs, source):
    """记录进入候选的制作单元。引用沿用绑定次序，省略非系统标识。"""
    tracer = context.get_value(_TRACER)
    if tracer is None:
        return
    unit = inputs['prompt_unit']
    segment = unit.get('segment') or {}
    ids = {'card.id': card.id, 'shot.card_id': (unit.get('shot') or {}).get('card_id'),
           'segment.id': segment.get('id'), 'production.model_id': card.model_id}
    attrs = {key: value for key, value in ids.items() if isinstance(value, str) and re.fullmatch('[a-f0-9]{32}', value)}
    attrs.update({'openinference.span.kind': 'CHAIN', 'prompt.source': source,
                  'production.references': len(inputs['references'])})
    bindings = [row['binding_id'] for row in inputs['references'][:32]]
    if bindings and all(re.fullmatch('[a-f0-9]{32}', key) for key in bindings):
        attrs['production.bindings'] = ','.join(bindings)
    if segment.get('mode'):
        attrs['production.mode'] = segment['mode']
    if unit.get('segment_number'):
        attrs['segment.number'] = unit['segment_number']
    if (seconds := inputs['config'].get('seconds')) and isinstance(seconds, int) and seconds.bit_length() < 63:
        attrs['production.seconds'] = seconds
    with tracer.start_as_current_span('storyboard.prompt', attributes=attrs):
        pass


def division_analysis(outcome):
    """只标记进入划分前实际取得的理解来源。"""
    if span := context.get_value(_EXECUTION):
        span.set_attribute('division.analysis', outcome)


@contextmanager
def division_generation():
    """仅覆盖划分请求与返回解析，候选仍需后续业务核对。"""
    tracer = context.get_value(_TRACER)
    if not tracer:
        yield
        return
    with tracer.start_as_current_span('division.generate', attributes={'openinference.span.kind': 'CHAIN'},
                                      record_exception=False, set_status_on_exception=False) as span:
        try:
            yield
        except Exception:
            span.set_attribute('division.outcome', 'failed')
            raise
        else:
            span.set_attribute('division.outcome', 'returned')


@contextmanager
def organization_stage(name, result):
    """只读取本次整理已有报告总数。正式应用仍以事务提交后的重读为准。"""
    tracer = context.get_value(_TRACER)
    if not tracer:
        yield
        return
    with tracer.start_as_current_span(name, attributes={'openinference.span.kind': 'CHAIN'},
                                      record_exception=False, set_status_on_exception=False) as span:
        yield
        report = result.get('report', {})
        for key in ('before', 'after', 'reused', 'independent'):
            if isinstance(report.get(key), int):
                span.set_attribute('organization.' + key, report[key])
