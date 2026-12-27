"""分镜仅核对可计算的正式约束，问题不改写方案。"""
from collections import defaultdict

from app.schemas.studio.shooting_plans import ShotIssue


def issue(target, ids, reason, impact, step, *, review=False):
    return ShotIssue(target=target, shot_ids=list(dict.fromkeys(ids)), reason=reason,
                     impact=impact, next_step=step, review=review)


def shot_issues(plan):
    """按剧本顺序找遗漏，呈现位置只用稳定镜头标识返回。"""
    targets = {item.id: None for scene in plan.structured_script.scenes if scene.id in plan.shooting_order
               for item in scene.items}
    actual = defaultdict(list)
    issues = []
    for shot in plan.shots:
        for key in shot.item_ids:
            actual[key].append(shot.id)
            if key not in targets:
                issues.append(issue(key, [shot.id], "超出拍摄范围", "镜头依据不可用", "核对拍摄范围或剧本引用"))
    # 连续遗漏共用前后锚点，每个剧本条目只扫描一次。
    pending, left = [], []
    for key in [*targets, None]:
        if key is not None and not actual[key]:
            pending.append(key)
            continue
        right = actual[key][:1] if key is not None else []
        for missing in pending:
            issues.append(issue(missing, left + right, "缺少承担镜头", "剧本内容未覆盖", "在相邻位置补镜或并入已有镜头"))
        pending.clear()
        if key is not None:
            left = actual[key][-1:]
    issues.extend(_cue_issues(plan, actual))
    issues.extend(_limits(plan))
    issues.extend(_decisions(plan))
    issues.extend(_delivery(plan, actual))
    return issues


def _order(plan, key, prior, current, reason):
    """镜内没有精确落点时保留不确定性，不按录入次序推算。"""
    first, earlier = prior
    last, later = current
    ids = [plan.shots[first].id, plan.shots[last].id]
    if first == last and (earlier.cue_start is None or later.cue_start is None):
        yield issue(key, ids, "镜内先后待核对", "无法判断触发时机", "填写镜内起点", review=True)
    elif first != last:
        if first > last:
            yield issue(key, ids, reason, "声画先后不符", "调整镜头顺序或落实位置")
    elif round(earlier.cue_start + earlier.content["duration"], 9) > later.cue_start:
        yield issue(key, ids, reason, "声画先后不符", "调整镜内起点")


def _cue_issues(plan, actual):
    """只有本镜落实计作发生。已授权的重现引用原次序，独立核对。"""
    assigned = defaultdict(list)
    for index, shot in enumerate(plan.shots):
        for row in plan.shot_designs[str(shot.id)]:
            if row.changed or row.status == "conflict":
                yield issue(row.target, [shot.id], "本镜决定待核对", row.note, "返回共同设计核对", review=row.changed)
            elif row.part == "cues" and row.status == "here":
                assigned[row.source].append((index, row))
                if row.cue_start is not None and round(row.cue_start + row.content["duration"], 9) > shot.duration:
                    yield issue(row.target, [shot.id], "声画落点越界", row.note, "调整镜内起点或预计时长")
    cues = plan.direction.cues if plan.direction else {}
    originals = {}
    checks = []
    seen = set()
    for rows in plan.shot_designs.values():
        for row in rows:
            if row.part != "cues" or not row.content or row.source in seen or row.target not in cues:
                continue
            seen.add(row.source)
            key, ordinal = row.target, row.content["ordinal"]
            matches = assigned[row.source]
            if not matches:
                split = next((cut for cut in reversed(plan.shot_splits) if row.source in cut.unassigned_cues), None)
                if split:
                    ids = [sid for sid in split.children if sid in actual[key]]
                    yield issue(key, ids or actual[key], "拆镜后落点待定",
                                f'{row.content["position"]} · {split.unassigned_cues[row.source]}',
                                "指定实际承担镜头", review=True)
                elif not row.content["replay"]:
                    yield issue(key, actual[key], f"缺少第 {ordinal} 次", row.content["position"], "指定实际承担镜头")
                continue
            if len(matches) > 1:
                yield issue(key, [plan.shots[i].id for i, _ in matches], f"重复第 {ordinal} 次",
                            row.content["position"], "保留一次落实，反应镜头改为他镜承担")
            if row.content["replay"]:
                checks.append((key, (key, ordinal), matches[0], "重现提前"))
            else:
                originals[key, ordinal] = matches[0]
                if ordinal > 1:
                    checks.append((key, (key, ordinal - 1), matches[0], "发生次序错误"))
            if trigger := row.content["after"]:
                checks.append((key, (trigger, cues[trigger].count), matches[0], "反应提前"))
    for key, source, current, reason in checks:
        if source in originals:
            yield from _order(plan, key, originals[source], current, reason)


def _limits(plan):
    """共用一个镜头时无法把整镜时长算给其中一项；只标待分配。"""
    scenes = {scene.id: {item.id for item in scene.items} for scene in plan.structured_script.scenes
              if scene.id in plan.shooting_order}
    for shot in plan.shots:
        if shot.limit_seconds and shot.duration > shot.limit_seconds:
            yield issue(shot.item_ids[0], [shot.id], "超出时限",
                        f"{shot.duration:g} 秒 > {shot.limit_seconds:g} 秒", "调整预计时长或核对人工上限")
    for key, limit in (plan.requirements.timings if plan.requirements else {}).items():
        if not limit.exact:
            continue
        scope = scenes.get(key, {key})
        rows = [shot for shot in plan.shots if not key or scope.intersection(shot.item_ids)]
        ids = [shot.id for shot in rows]
        if deviation := timing_deviation(rows, scope if key else None, limit.exact):
            yield issue(key, ids, **deviation)


def timing_deviation(rows, scope, exact):
    """正式镜头和候选共用明确秒数判定。整套方案用空范围，不核算共用分配。"""
    if not rows:
        return None
    if scope and any(not scope.issuperset(shot.item_ids) for shot in rows):
        return dict(reason="共用镜头时长待核对", impact=f"要求 {exact:g} 秒",
                    step="核对共用镜头的时间分配", review=True)
    if (total := round(sum(shot.duration for shot in rows), 9)) != exact:
        return dict(reason="明确时长不符", impact=f"预计 {total:g} 秒，要求 {exact:g} 秒",
                    step="核对预计时长与人工约束", review=False)
    return None


def _decisions(plan):
    """导演文字的实际表达需要人判断；本镜例外不扩展至其他镜头。"""
    for shot in plan.shots:
        for row in plan.shot_designs[str(shot.id)]:
            if row.part == "decisions" and not row.status:
                yield issue(row.target, [shot.id], "导演决定待落实", row.content["text"], "核对本镜表达或记录例外", review=True)


def _delivery(plan, actual):
    """对白按剧本参与职责发声。仅已接住的走位要求实际换手一次。"""
    shots = {shot.id: shot for shot in plan.shots}
    blocking = plan.direction.blocking if plan.direction else {}
    for scene in plan.structured_script.scenes:
        if scene.id not in plan.shooting_order:
            continue
        for item in scene.items:
            ids = actual[item.id]
            if not ids:
                continue
            rows = [shots[key] for key in ids]
            if item.kind == "dialogue":
                if not any(b.kind == "dialogue" and b.item_id == item.id for shot in rows for b in shot.beats):
                    yield issue(item.id, ids, "未安排正式对白", item.text, "安排对白并核对字位")
                names = [p.name for p in scene.participants if p.id in item.participation
                         and "speaker" in item.participation[p.id].roles]
                speaker = item.attributes.get("speaker")
                if names and speaker and speaker != "、".join(names):
                    yield issue(item.id, ids, "发声者不一致", f'{speaker} / {"、".join(names)}', "核对正式剧本发声者")
                if not names and not speaker:
                    yield issue(item.id, ids, "发声者待核对", item.text, "核对正式剧本发声者", review=True)
            if item.id in blocking:
                decision = blocking[item.id]
                contacts = {move.participant for move in decision.moves if move.contact}
                exchanges = [shot.id for shot in rows if shot.staging and (transfer := shot.staging.transfer)
                             and {transfer.giver, transfer.receiver} <= contacts]
                expected = int(decision.outcome == "caught")
                if decision.outcome != "pending" and len(exchanges) != expected:
                    yield issue(item.id, exchanges or ids, "交接次数不符", f"实际 {len(exchanges)} 次，要求 {expected} 次",
                                "核对走位与本镜交接")
