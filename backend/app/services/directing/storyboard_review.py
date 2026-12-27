"""Inspect an exact storyboard draft without granting permission to apply it."""

import json
import re

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import ValidationError

from app.core.contracts.directing.diagnostics import DirectingOutputDiagnostics
from app.core.contracts.directing.scene_storyboard import StoryboardReviewIssue, StoryboardReviewReport
from app.core.contracts.task import TaskStatus
from app.services.directing.errors import DirectingOutputError
from app.services.generation_canvas.errors import diagnostic


def invoke_storyboard_json(llm, inputs: dict, contract, instruction: str, error_message: str, *, include_output: bool = False, response_label: str = '审查响应'):
    """单次调用校验 JSON，失败时将阶段和响应正文保存在技术诊断中。"""
    response = llm.invoke([
        SystemMessage(content=instruction + '\n' + json.dumps(contract.model_json_schema(), ensure_ascii=False)),
        # MySQL 读回检查点时会重排对象键，审查重放必须保留同一请求内容。
        HumanMessage(content=json.dumps(inputs, ensure_ascii=False, sort_keys=contract is StoryboardReviewReport)),
    ])
    content = response.content
    if isinstance(content, str):
        content = content.strip()
        if content.startswith('```') and '\n' in content:
            content = content.split('\n', 1)[1].rsplit('```', 1)[0].strip()
    try:
        parsed = contract.model_validate_json(content)
        return (parsed, content) if include_output else parsed
    except (ValidationError, TypeError) as error:
        raise DirectingOutputError(error_message, DirectingOutputDiagnostics(
            output=content if isinstance(content, str) else '',
            issues=[f'{response_label}格式无效：{type(error).__name__}'])) from error


def review_storyboard(llm, inputs: dict) -> StoryboardReviewReport:
    """Make one semantic review request and reject unresolvable shot identities."""
    instruction = (
        '审查固定分镜草案，不重写分镜，不批准应用。逐镜核对可执行性，并对比相邻镜头前态和后态。'
        '逐镜核对剧情揭示边界。只允许呈现到当前镜头已揭示的事实，检查称呼、遮挡、隐藏物品、参考与提示词，提前揭示面貌、秘密或结局须报 conflict。'
        '分别核实逐字原文事实、原文补充解释、拍摄解释、人工要求、推断和创作设计。'
        '不得把解释、推断或设计说成原文事实。即使是 proposal，若改变人物、动作方向、时序、因果、'
        '明确拍法、悬念或提前泄露后文，必须报告 conflict。'
        '核对 shooting_notes 中 continuity_fact 明示的连续性事实，last_shot_only 只指末镜衔接。普通拍摄参考不作硬性要求。'
        '实际矛盾标为 conflict，例如同时要求入场和静止，头手双脚必须同框却规定不可能容纳的景别，'
        '或没有剧情动作却换持物手、换位。只有依据不足而无法判断时标 insufficient_basis。'
        '正常切换景别或机位、对象出画不等于状态变化，不因此报冲突。'
        '每项列出涉及的现有 shot_ids、互相矛盾或缺失的具体要求 requirements，以及可执行 suggestion。'
        '仅为 conflict 指出能消除矛盾的最少 proposal 文本字段 repair_targets。'
        '目标使用现有 shot_id、design_id 和 field_id；全场 designs 的 shot_id 为空，镜头自身字段的 design_id 为空。'
        '同一全场字段适用多个镜头时须列全受影响镜头；不得将原文事实、待定、结构或无关设计作为修正目标。'
        '若有 recheck_shot_ids，重点复核这些镜头及连续性边界，同时如实报告发现的问题。'
        '冲突必须引用具体字段原文并解释为何无法同时满足；只因描述含糊、空间基准不明或可能省略扭身动作时标 insufficient_basis。不得因修正困难把真实冲突降级。'
        '没有问题返回空 issues。只返回符合以下结构的 JSON：'
    )
    if inputs.get('original_shots'):
        instruction += ('逐镜对照 original_shots，保留指定动作、对白、拍法、时长与切点。'
                        '固定机位与运镜要求冲突时，指出具体镜号与取舍，不自行改动原稿或拆镜。')
    if 'interactive_basis' in inputs:
        instruction += ('结合已确认的拍摄依据。若角色身份、剧情含义、镜头结构或必要参考有多种合理解读，'
                        '不同取舍会实质影响结果时，标为 insufficient_basis，说明受影响镜头和需要用户确认的决定。'
                        '普通拍摄细节保留待定即可。仅改善表达且不影响执行的可选建议标为 suggestion，不得将冲突或依据不足降级。')
    if inputs.get('local_changes'):
        instruction += ('逐项对照 local_changes 的原文与修订正文，检查修订前后动作、方向、因果、表达与明确拍摄要求。'
                        '未经同意改变结构、拍法、指定时长、关键参考，或丢失有效内容，一律报告 conflict。')
    if inputs.get('rejected_approaches'):
        instruction += '复查还须核对用户已拒绝的 rejected_approaches；若草案或提示词仍采用等价处理，标为 conflict。'
    if inputs.get('reviewed_creative_decision'):
        instruction += '复查重新设计是否实现已同意的 reviewed_creative_decision；改动范围越界或执行方式不符标为 conflict。'
    if inputs.get('video_prompts'):
        instruction += ('同时核对 video_prompts 的实际正文、真实引用与前后附加设计，正文遗漏、对象越界或与设计冲突须报告；'
                        '按每个单元的 adopted_design_keys 确定实际采用的设计。sound 未指定范围时属于声音制作阶段。'
                        '仅供后期另配的拟音可以与视频阶段的收音描述并存，不要求视频正文复述它。'
                        '原文或拍摄说明指定的声音、静默、成片禁声以及已采用的声音设计，仍须逐项核对。'
                        '提示词自身有误而设计正确时，使用 prompt_unit_ids 列出 video_prompts 的 card_id，不得伪造设计字段 repair_target。')
    if inputs.get('saved_canvas_check'):
        instruction += ('本次检查已保存画布，repair_targets.design_id 必须是 cards 中的实际卡片 ID，'
                        '包括镜头卡自身。shot_id 使用 shots 中的逻辑 id，共享设计留空。'
                        '核对当前已采用关系和已编辑字段，不得按原提取假设覆盖。')
    if inputs.get('effective_canvas'):
        instruction += ('本次是重新提取。以 effective_canvas 的合并结果及实际采用关系为审查依据，'
                        '其中包含保留的人工设计。storyboard_draft 只用于镜头、设计和字段的逻辑身份索引。'
                        '若合并内容与草案不同，以合并内容为准，禁止将保留的人工设计列为定向修正目标。')
    inputs = {**inputs, 'valid_shots': [
        {'id': shot['id'], 'label': f'镜头 {index + 1:02d}'} for index, shot in enumerate(inputs['storyboard_draft']['shots'])]}
    instruction += 'shot_ids 只能使用 valid_shots 中的 id，不使用序号或卡片身份，同一问题内不可重复。'
    report, output = invoke_storyboard_json(llm, inputs, StoryboardReviewReport, instruction,
                                           '分镜审查返回无效，请重试审查', include_output=True)
    known = {shot['id'] for shot in inputs['storyboard_draft']['shots']}
    aliases = {key: value for key, value in inputs.get('canvas_shot_ids', {}).items() if key not in known and value in known}
    errors = []
    prompt_ids = {row['card_id'] for row in inputs.get('video_prompts', [])}
    for index, issue in enumerate(report.issues):
        issue.shot_ids = [aliases.get(key, key) for key in issue.shot_ids]
        for target in issue.repair_targets:
            if target.shot_id in aliases:
                target.shot_id = aliases[target.shot_id]
        if len(set(issue.prompt_unit_ids)) != len(issue.prompt_unit_ids) or not set(issue.prompt_unit_ids) <= prompt_ids:
            errors.append(f'issues.{index}.prompt_unit_ids 包含无效或重复的视频单元')
        unknown = sorted(set(issue.shot_ids) - known)
        repeated = sorted({key for key in issue.shot_ids if issue.shot_ids.count(key) > 1})
        if unknown:
            errors.append(f'issues.{index}.shot_ids 引用了不存在的镜头：{unknown}')
        if repeated:
            errors.append(f'issues.{index}.shot_ids 重复引用镜头：{repeated}')
    if errors:
        raise DirectingOutputError('审查结果包含不存在或重复的镜头引用，请重试审查',
            DirectingOutputDiagnostics(output=output, issues=[*errors, f'合法镜头：{sorted(known)}']))
    return report


def _camera_notes(notes, shot, number, count):
    """按本场序号、原镜号和参与对象限定拍摄要求的适用范围。"""
    for note in notes:
        if note.get('choice', 'adopt') != 'adopt' or note.get('last_shot_only') and number != count:
            continue
        if note.get('target_member_ids') and not set(note['target_member_ids']).intersection(shot['object_ids']):
            continue
        for sentence in re.split(r'[。；！\n]', note.get('implementation') or note['text']):
            target = re.match(r'\s*(?:第(\d+)镜|(镜(?:头)?\s*[\d-]+[A-Za-z]?))', sentence)
            if target and (int(target[1]) != number if target[1] else not shot['excerpt'].startswith(target[2])):
                continue
            yield sentence


def check_fixed_camera(args, draft, report):
    """原稿明确固定机位时，补查审查遗漏的直接运镜冲突，交由创作者取舍。"""
    for number, shot in enumerate(draft['shots'], 1):
        if len(report.issues) >= 100:
            return
        if not re.search(r'(?<!非)(?<!不)(?<!取消)固定机位', shot['excerpt']) or any(
                shot['id'] in issue.shot_ids and '固定机位' in issue.requirements and issue.kind != 'suggestion'
                for issue in report.issues):
            continue
        fields = [shot.get(key) for key in ('beat', 'visible_result', 'narrative_role')]
        for design in shot.get('designs', []):
            fields.extend(design['fields'].values())
        texts = [field['text'] for field in fields if field and field.get('text')]
        texts.extend(_camera_notes(args.get('shooting_notes', []), shot, number, len(draft['shots'])))
        for clause in re.split(r'[。；，,！\n]', '。'.join(texts)):
            if re.search(r'禁止|不得|不要|取消|不许|避免|无需|不做|不推|不跟', clause):
                continue
            if re.search(r'推镜|拉镜|跟拍|移镜|摇镜|镜头(?:缓慢|缓|向前|向后)?(?:推进|推近|后拉|横移|跟随)', clause):
                report.issues.append(StoryboardReviewIssue(
                    kind='conflict', shot_ids=[shot['id']],
                    requirements=f'原稿要求固定机位，与「{clause[:500]}」的运镜要求冲突。',
                    suggestion='保留固定机位并取消运镜，或确认接受拍法差异。改变切点须先选重新设计。'))
                break


def review_state(status: str, stored_state: str | None) -> str | None:
    """A durable pending checkpoint becomes incomplete if execution stops."""
    if stored_state == 'pending' and status in (TaskStatus.failed, TaskStatus.cancelled):
        return 'incomplete'
    return stored_state


def require_storyboard_review(task, canvas_id: str) -> None:
    """Grandfather finished pre-review tasks and reject incomplete or conflicting candidates."""
    result = task.result or {}
    if (task.status != TaskStatus.succeeded or result.get('review_state') in ('pending', 'conflict')
            or result.get('production_conflicts')):
        raise diagnostic('STORYBOARD_REVIEW_REQUIRED', '分镜审查未完成或仍有冲突，请先处理审查问题',
                         {'canvas_id': canvas_id}, status=409)
