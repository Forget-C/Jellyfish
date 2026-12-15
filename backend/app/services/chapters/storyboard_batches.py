"""按模型输入容量保留完整出处，跨批关系通过共同成员核对。"""
from collections import defaultdict
from itertools import combinations
from json import dumps

from httpx import HTTPError
from openai import APIError

from app.services.directing.task_budget import BudgetedModel, BudgetExceeded


def _size(value):
    return len(dumps(value, ensure_ascii=False)) + 2


def _blocks(items, contexts, budget):
    block = []
    scenes = set()
    used = 0
    for item in items:
        scene = item['scene']
        size = _size(item)
        if block and used + size + (0 if scene in scenes else contexts[scene]) > budget:
            yield block
            block, scenes, used = [], set(), 0
        if scene not in scenes:
            scenes.add(scene)
            used += contexts[scene]
        used += size
        block.append(item)
    if block:
        yield block


def requests(items, context, max_tokens, omitted):
    """常规情况一次判断。按每 token 两个字符估算，给指令和结构保留 2048 token。"""
    if not items:
        return
    budget = ((max_tokens or 65536) - 2048) * 2
    entire = dict(scenes=[scene['scene'] for scene in context], organization_members=items, scene_context=context)
    if _size(entire) <= budget:
        yield entire
        return
    kinds = defaultdict(list)
    sizes = {row['scene']: _size(row) + _size(row['scene']) for row in context}
    for item in items:
        if _size(item) + sizes[item['scene']] + 100 > budget:
            omitted.add(item['id'])
        else:
            kinds[item['kind']].append(item)
    for members in kinds.values():
        blocks = list(_blocks(members, sizes, (budget - 100) // 2))
        # 每两块同框一次，远隔场次仍可比较，不依赖同名筛选。
        for pair in combinations(blocks, 2) if len(blocks) > 1 else [blocks]:
            rows = [row for block in pair for row in block]
            if not any(row['fresh'] or row['requested'] for row in rows):
                continue
            keys = {row['scene'] for row in rows}
            scenes = [scene for scene in context if scene['scene'] in keys]
            data = dict(scenes=[scene['scene'] for scene in scenes], organization_members=rows, scene_context=scenes)
            if _size(data) > budget:
                omitted.update(row['id'] for row in rows)
            elif len(rows) > 1:
                yield data


def combine(groups):
    """仅拼接有共同成员且依据可共同复核的结果，交付时仍逐条验证关系与人工边界。"""
    joined = []
    for group in groups:
        keys = set(group.members)
        if len(keys) == len(group.members):
            for other in joined.copy():
                if not keys.intersection(other.members):
                    continue
                if not (group.links and other.links) and (group.evidence != other.evidence or group.links or other.links):
                    continue
                joined.remove(other)
                group = group.model_copy(update={
                    'members': list(dict.fromkeys(other.members + group.members)),
                    'links': other.links + group.links,
                    'formal_name': other.formal_name or group.formal_name,
                })
                keys.update(other.members)
        joined.append(group)
    return joined


def _pending(inputs, omitted):
    items = inputs['candidates']
    if not inputs['retry']:
        yield from requests(items, inputs['context'], inputs['max_tokens'], omitted)
        return
    # 只重新发送失败组合中当前仍有效的成员，不把成功范围加入新的分批。
    current = {item['id']: item for item in items}
    for batch in inputs['retry']:
        rows = [current[key] for key in batch if key in current]
        if len(rows) < 2:
            continue
        scenes = {row['scene'] for row in rows}
        context = [scene for scene in inputs['context'] if scene['scene'] in scenes]
        yield from requests(rows, context, inputs['max_tokens'], omitted)


def timeout_result(inputs, budget):
    """只复用截止前完整返回的批次，正在等待的调用仍需用户明确同意再试。"""
    finished = dict(inputs.get('finished', {}))
    omitted = set()
    failed = [[item['id'] for item in batch['organization_members']]
              for index, batch in enumerate(_pending(inputs, omitted)) if index not in finished]
    groups = [group for batch in finished.values() for group in batch]
    result = {'assignments': {}, 'omitted': sorted(omitted)}
    if failed:
        result.update(failed_batches=failed, stop_reason='任务执行时间已达上限', pending_request=True,
                      completed_batches=len(finished), request_limit=budget.requests, seconds_limit=budget.limit_seconds)
    return (combine(groups) if len(finished) > 1 else groups), result


def organize(llm, inputs):
    """同一 Worker 线程内顺序处理，复用截止时间与取消信号。"""
    omitted = set()
    groups = []
    failed = []
    count = 0
    failure = None
    pending = _pending(inputs, omitted)
    finished = inputs['finished'] = {}
    for index, batch in enumerate(pending):
        if inputs['stopped'].is_set():
            raise TimeoutError('整理已取消')
        keys = [item['id'] for item in batch['organization_members']]
        if isinstance(llm, BudgetedModel):
            llm.budget.progress = f'已完成 {count} 批，当前待核对 {len(keys)} 个成员，另有 {len(failed)} 批未完成。'
        try:
            response = inputs['invoke'](llm, batch)
        except (HTTPError, APIError, RuntimeError, ValueError) as error:
            failed.append(keys)
            failure = error
            if isinstance(error, BudgetExceeded):
                failed.extend([item['id'] for item in rest['organization_members']] for rest in pending)
                break
            continue
        allowed = set(keys)
        finished[index] = [group for group in response.groups if allowed.issuperset(group.members)]
        groups.extend(finished[index])
        count += 1
    if failure and not count and not isinstance(failure, BudgetExceeded):
        raise failure
    result = {'assignments': {}, 'omitted': sorted(omitted)}
    if failed:
        result['failed_batches'] = failed
        if isinstance(failure, BudgetExceeded):
            result['stop_reason'] = str(failure)
            result['completed_batches'] = count
            result['request_limit'] = llm.budget.requests
            result['seconds_limit'] = llm.budget.limit_seconds
    return (combine(groups) if count > 1 else groups), result
