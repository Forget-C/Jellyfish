"""分镜仅核对可计算的正式约束，问题不改写方案。"""
from collections import defaultdict

from app.schemas.studio.shooting_plans import ShotIssue


def issue(target, ids, reason, impact, step, *, review=False):
    return ShotIssue(target=target, shot_ids=list(dict.fromkeys(ids)), reason=reason,
                     impact=impact, next_step=step, review=review)


def shot_issues(plan):
    """按剧本顺序找遗漏，呈现位置只用稳定镜头标识返回。"""
    targets = [item.id for scene in plan.structured_script.scenes if scene.id in plan.shooting_order
               for item in scene.items]
    actual = defaultdict(list)
    issues = []
    for shot in plan.shots:
        for key in shot.item_ids:
            actual[key].append(shot.id)
            if key not in targets:
                issues.append(issue(key, [shot.id], "超出拍摄范围", "镜头依据不可用", "核对拍摄范围或剧本引用"))
    for i, key in enumerate(targets):
        if not actual[key]:
            left = next((actual[k][-1:] for k in reversed(targets[:i]) if actual[k]), [])
            right = next((actual[k][:1] for k in targets[i+1:] if actual[k]), [])
            issues.append(issue(key, left + right, "缺少承担镜头", "剧本内容未覆盖", "在相邻位置补镜或并入已有镜头"))
    issues.extend(_cue_issues(plan, actual))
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
                if not row.content["replay"]:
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
