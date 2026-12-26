"""从本轮实际回读及送达凭据定位可补查的原始结果，模型不能直接指定修正轮。"""

from dataclasses import replace
import json

from app.agent_execution import Correction, Exploration, Finding, Problem, Query
from app.services.chat.turn_recovery import checkpoint_digest
from app.services.studio.experiment_messages import LAB_TOOL_RESULTS_KEY


def lookup(args):
    """索引范围和精确回读分开标识。文件过滤条件变化不能代替核实原来源。"""
    return {
        'scope': checkpoint_digest([args.get('turn_id'), args.get('file_id')]),
        'source': args.get('tool_call_id'), 'offset': args.get('offset', 0),
        'view': args.get('view', 'original'),
    }


def _problem(state, diagnosis):
    return Problem(state['goal'], state['scope'], diagnosis, 'result_unavailable', state['input'])


def _direction(records, target):
    """只修正已送达的错误引用。先查原范围索引，再核对索引实际列出的替代来源。"""
    missing = {}
    resolved = set()
    indexed = set()
    for record in records.values():
        prior = record.get('lookup')
        if not prior or prior['scope'] != target['scope'] or not record.get('delivered_by'):
            continue
        if prior.get('diagnosis') and (not target['source'] or prior['view'] == target['view']):
            missing[prior['diagnosis']] = prior['source']
        if diagnosis := prior.get('correction'):
            if prior.get('resolved'):
                resolved.add(diagnosis)
            if not prior['source']:
                page = json.loads(record['content'])
                if any(item['tool_call_id'] == target['source'] for item in page.get('results', ())):
                    indexed.add(diagnosis)
    candidates = missing.keys() - resolved
    if target['source']:
        candidates &= indexed
    # 多个错误来源不能任意选一个归账。
    if len(candidates) != 1:
        return None, None
    identity, = candidates
    return identity, missing[identity]


def read_correction(state, records, target):
    """只有获准执行的补查及复核才由公共账本按同一诊断计轮。"""
    diagnosis, _ = _direction(records, target)
    if not diagnosis:
        return None
    return Correction('lookup:' + diagnosis, 'semantic', frozenset({_problem(state, diagnosis)}))


def with_rounds(ledger):
    """沿用已实际扣减的轮次，接管和后续查证无需第二份账本。"""
    return replace(ledger, rounds={call.correction.diagnosis_id: call.correction
                                   for call in ledger.calls.values() if call.settled.get('corrections')})


def read_feedback(records, args, content):
    target = lookup(args)
    page = json.loads(content)
    if page.get('status') == 'unavailable':
        target['diagnosis'] = checkpoint_digest([target['scope'], target['source'], target['view']])
    diagnosis, source = _direction(records, target)
    if diagnosis:
        target['correction'] = diagnosis
        if page.get('status') == 'available' and page.get('content'):
            target['resolved'] = True
        # 仅在查完全部可见索引时排除原引用，不从失权或空页推断文件不存在。
        if ('results' in page and not target['offset'] and page['next_offset'] is None
                and not any(item['tool_call_id'] == source for item in page['results'])):
            target['excluded'] = source
    return target


def read_findings(state, payload):
    """依据最终缩页后的回执还原取证范围。工具成功不等于送达或采用。"""
    for question, answer in payload.get('artifact_answers', {}).items():
        problem = Problem(state['goal'], state['scope'], question, 'revision_source', state['input'])
        yield Finding(problem, 'effective_decision', 'answer:' + answer)
        yield Finding(problem, 'resolved')
    for record in payload.get(LAB_TOOL_RESULTS_KEY, {}).values():
        target = record.get('lookup')
        if not target:
            continue
        if diagnosis := target.get('diagnosis'):
            yield Finding(_problem(state, diagnosis), 'diagnosis')
        if not (diagnosis := target.get('correction')):
            continue
        problem = _problem(state, diagnosis)
        page = json.loads(record['content'])
        items = page.get('results') or page.get('content')
        if items:
            material = checkpoint_digest([target['source'], target['view'], target['offset'], items])
            yield Finding(problem, 'obtained', material)
            if record.get('delivered_by'):
                yield Finding(problem, 'delivered', material)
                yield Finding(problem, 'coverage', material)
        if target.get('excluded') and page['next_offset'] is None:
            yield Finding(problem, 'exclusion', target['excluded'])
        if target.get('resolved') and record.get('delivered_by'):
            yield Finding(problem, 'resolved')


class ReadStalled(Exception):
    """当前批次没有可继续的回读方向。"""


def read_exploration(state, records, steps, target, *, reviewing=False):
    """按已送达的整批反馈恢复本次取证，独立来源、分片和恢复回放不重置本项停滞。"""
    location = checkpoint_digest([target['scope'], target['source']])
    problem = Problem(state['goal'], state['scope'], location, 'read_result', state['input'])
    history = Exploration()
    tried = set()
    following = set()
    seen = set()
    for step in steps if reviewing else steps[:-1]:
        queries = []
        for call in step['tool_calls']:
            record = records.get(call['id'], {})
            prior = record.get('lookup')
            if not prior or call['id'] in seen:
                continue
            if not record.get('delivered_by') and not (reviewing and step is steps[-1]):
                continue
            seen.add(call['id'])
            if prior['scope'] != target['scope'] or prior['source'] != target['source']:
                continue
            page = json.loads(record['content'])
            tried.add((prior['view'], prior['offset']))
            if page.get('next_offset') is not None:
                following.add((prior['view'], page['next_offset']))
            items = page.get('content') or page.get('results')
            findings = ()
            if items:
                material = checkpoint_digest([prior['offset'], items])
                findings = (Finding(problem, 'coverage', material),)
            queries.append(Query(problem, findings))
        if queries:
            history = history.observe(location, tuple(queries))
    direction = (target['view'], target['offset'])
    alternative = direction not in tried and (direction in following or bool(target['source'] and not target['offset']))
    return history, problem, alternative


def check_batch_progress(state, records, steps):
    """只在整批均无新方向时停止请求。原回执重放不产生新工作。"""
    for call in steps[-1]['tool_calls']:
        record = records.get(call['id'], {})
        if record.get('delivered_by') or record.get('stalled'):
            continue
        target = record.get('lookup')
        if not target:
            return
        history, problem, _ = read_exploration(state, records, steps, target, reviewing=True)
        if problem not in history.stopped:
            return
    raise ReadStalled
