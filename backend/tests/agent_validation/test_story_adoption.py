from app.services.story_facts.adoption import Candidate, review_adoption
from app.services.story_facts.coverage import Selection, check_coverage


def assess(keys, required, **options):
    source = "他说眼镜是他的，随手递来。"
    quote = Selection("句", source)
    coverage = check_coverage(source, {"句": (0, len(source))}, [quote],
                              {key: [quote] for key in keys}, required=required)
    return review_adoption(keys, coverage, authorized=options.pop("authorized", set(keys)),
                           revision="现", required=required, **options)


def test_owner_and_item_have_different_dependents():
    facts = {key: Candidate("现") for key in ("动作", "陈述", "物件", "拥有者", "归属", "持有变化", "使用")}
    deps = {"归属": {"物件", "拥有者"}, "持有变化": {"物件"}, "使用": {"持有变化"}}
    report = assess(facts, set(facts), dependencies=deps, pending={"拥有者": "待辨"})
    assert report.eligible == set(facts) - {"拥有者", "归属"}
    report = assess(facts, set(facts), dependencies=deps, pending={"物件": "指代不明"})
    assert report.eligible == {"动作", "陈述", "拥有者"}
    assert report.blocked["使用"] == {"物件": "指代不明"}
    assert not report.complete


def test_only_mutually_dependent_edits_wait_as_one():
    facts = {"接收": Candidate("现"), "动作": Candidate("现")}
    deps = {"接收": {"变化"}, "变化": {"接收", "动作"}}
    report = assess(facts, set(facts), dependencies=deps)
    assert report.eligible == {"动作"}
    assert report.groups == {frozenset({"接收", "变化"})}
    assert report.blocked["接收"] == {"变化": "分析遗漏"}
    facts["变化"] = Candidate("现")
    assert assess(facts, set(facts), dependencies=deps).eligible == set(facts)


def test_required_gap_survives_downgrade_and_removal():
    for kind in ("说明", "未知", "撤回", None):
        facts = {"归属": Candidate("现", kind)} if kind else {}
        report = assess(facts, {"归属"}, stop="预算不足")
        assert report.stop == "预算不足" and not report.complete
        assert report.blocked["归属"]["归属"] == (kind or "预算不足")
    facts = {"归属": Candidate("现", "作者明确留白"), "误提": Candidate("现", "撤回")}
    assert assess(facts, {"归属"}, allowed_gaps={"归属": "作者明确留白"}).complete
    assert not assess(facts, {"归属"}, allowed_gaps={"归属": "原文未说明"}).complete
    assert assess({}, {"归属"}, stop="执行失败").blocked["归属"] == {"归属": "执行失败"}


def test_recheck_latest_basis_preserve_old_scope_and_report_semantics():
    facts = {key: Candidate("现") for key in ("人工", "无权", "可用", "复核")}
    facts["旧"] = Candidate("前")
    required = set(facts) | {"未交付"}
    report = assess(facts, required, authorized=set(facts) - {"无权"},
                    protected={"人工"}, previous=required, unchecked={"复核"})
    assert report.eligible == {"可用"}
    assert report.retained == required - {"可用"}
    assert report.semantic_unchecked == {"复核"}
    assert report.blocked["人工"] == {"人工": "人工决定"}
    assert report.blocked["无权"] == {"无权": "未授权"}
    assert report.blocked["旧"] == {"旧": "原文已变"}
    bad = check_coverage("甲", {"句": (0, 1)}, [], {"可用": [Selection("句", "乙")]})
    report = review_adoption({"可用": facts["可用"]}, bad, revision="现",
                             authorized={"可用"}, required={"可用"})
    assert report.blocked["可用"] == {"可用": "quote_mismatch"}
    assert report.body_errors == [("gap", (0, 1))]


def test_accepted_gap_cannot_supply_a_required_identity():
    facts = {"物件": Candidate("现", "原文未说明"), "归属": Candidate("现")}
    report = assess(facts, set(facts), allowed_gaps={"物件": "原文未说明"},
                    dependencies={"归属": {"物件"}})
    assert report.eligible == {"物件"}
    assert report.blocked["归属"] == {"物件": "原文未说明"}
