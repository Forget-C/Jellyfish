"""S06e V1 从冻结输入对照正文进度和实际采用。"""
import pytest

from app.core.contracts.source_analysis import AnalysisInput, AnalysisResult, FactTarget
from app.services.chapters.review_coverage import Reading, review_coverage

LINE = '她把镜子交给他，又把钥匙递给我。'
END = '夜幕降临。'


def source():
    text = LINE + END
    return AnalysisInput(raw_text=text, authorized=[[0, len(text)]], identities=[], explanations=[], decisions=[],
                         classifications=[dict(start=0, end=len(text), excerpt=text, category='剧情正文')])


def test_first_read_does_not_cover_omitted_actions():
    result = review_coverage(source(), [Reading(start=0, excerpt=LINE + END, state='checked')])
    assert result['body'].checked == [(0, 21)]
    assert not result['body'].body_errors
    assert result['questions'] == [dict(start=4, excerpt='交给', need='交接行动'),
                                   dict(start=12, excerpt='递给', need='交接行动'),
                                   dict(start=16, excerpt=END, need='核实有无新增')]
    assert not result['complete']


def test_reused_action_does_not_hide_second_action_or_unread_text():
    inputs = source()
    inputs.prior['events'] = [dict(start=0, end=16, excerpt=LINE, action='交给', nature='实际发生',
                                   story_time='待定', layer='现实', audience='可见', is_fact=True,
                                   participants=[dict(start=2, end=4, excerpt='镜子', name='镜子',
                                                      identity_id='mirror', role='被递交物')])]
    result = review_coverage(inputs, [Reading(start=0, excerpt=LINE, state='reused')])
    assert result['body'].body_errors == [('gap', (16, 21))]
    assert result['body'].outcomes == {'reused': [(0, 16)]}
    assert result['questions'] == [dict(start=12, excerpt='递给', need='交接行动'),
                                   dict(start=16, excerpt=END, need='核实有无新增')]
    assert result['usable']['events'] == inputs.prior['events']


@pytest.mark.parametrize('mode', ['selection', 'authorization'])
def test_only_authorized_scope_counts(mode):
    inputs = source()
    if mode == 'selection':
        inputs.fact_target = FactTarget(mode='selection', span=dict(start=16, end=21))
    else:
        inputs.authorized = [[16, 21]]
    inputs.prior['relations'] = [dict(start=0, end=16, excerpt=LINE, code='holds')]
    result = review_coverage(inputs, [Reading(start=16, excerpt=END, state='no_additions')])
    assert result['scope'] == [(16, 21)]
    assert result['body'].checked == [(16, 21)]
    assert not result['questions'] and not result['usable']['relations']
    assert result['complete'] and not result['chapter_complete']
    with pytest.raises(ValueError):
        review_coverage(inputs, [Reading(start=0, excerpt=LINE + END, state='checked')])


@pytest.mark.parametrize('reason, complete', [('有意留白', True), ('原文未交代', True), ('无此事实', True),
                                              ('缺证', False)])
def test_distinguish_verified_absence_from_missing_evidence(reason, complete):
    inputs = source()
    inputs.authorized = [[16, 21]]
    result = review_coverage(inputs, [Reading(start=16, excerpt=END, state='checked', reason=reason)])
    assert result['findings'] == [dict(start=16, excerpt=END, reason=reason)]
    assert result['complete'] is complete
    assert bool(result['questions']) is not complete


@pytest.mark.parametrize('stop', ['truncated', 'failed', 'budget_exhausted'])
def test_interruption_preserves_independent_deliveries_and_separates_progress(stop):
    inputs = source()
    kept = dict(start=0, end=7, excerpt=LINE[:7], code='holds')
    waiting = dict(start=9, end=15, excerpt=LINE[9:15], code='owns', pending_review=True)
    expired = dict(start=0, end=7, excerpt='旧稿', code='keeps')
    inputs.prior['relations'] = [kept, waiting, expired]
    progress = AnalysisResult(classifications=[], relations=[dict(waiting, code='holds', pending_review=False)])
    result = review_coverage(inputs, [Reading(start=0, excerpt=LINE + END, state='checked')],
                             progress=progress, stop=stop)
    assert result['stop'] == stop and not result['complete']
    assert result['usable']['relations'] == [kept]
    assert result['waiting'] == [waiting]
    assert result['expired'] == [expired]
    assert result['progress']['relations'] == progress.relations


def test_specialist_unresolved_ownership_survives_independent_handover():
    inputs = source()
    inputs.raw_text = '记者的背包由助手送给客人。'
    text = inputs.raw_text
    inputs.authorized = [[0, len(text)]]
    inputs.classifications = [dict(start=0, end=len(text), excerpt=text, category='剧情正文')]
    transfer = dict(start=0, end=len(text), excerpt=text, action='送给', nature='实际发生',
                    story_time='待定', layer='现实', audience='可见', is_fact=True)
    inputs.prior['events'] = [transfer]
    question = dict(start=0, excerpt='记者的背包', need='核实真实归属')
    progress = AnalysisResult(classifications=[], stages=[dict(questions=[question], complete=False)])
    result = review_coverage(inputs, [Reading(start=0, excerpt=text, state='checked')], progress=progress)
    assert result['questions'] == [question] and not result['complete']
    assert result['usable'] == dict(events=[transfer], relations=[])


def test_unclassified_text_and_failed_checks_do_not_count_as_verified_empty():
    inputs = source()
    inputs.classifications = []
    result = review_coverage(inputs, [Reading(start=0, excerpt=LINE + END, state='checked')])
    assert not result['complete']
    assert result['questions'] == [dict(start=0, excerpt=LINE + END, need='核实原文分类')]
    with pytest.raises(ValueError):
        review_coverage(inputs, [Reading(start=0, excerpt=LINE + END, state='failed', reason='有意留白')])


@pytest.mark.parametrize('state', ['truncated', 'failed', 'unprocessed', 'review'])
def test_unfinished_range_reports_exact_reason(state):
    result = review_coverage(source(), [Reading(start=0, excerpt=LINE + END, state=state)])
    assert result['body'].outcomes == {state: [(0, 21)]}
    assert result['body'].checked == []
    assert result['body'].body_errors == [('gap', (0, 21))]
    assert not result['complete']


def test_unadopted_only_does_not_imply_completion():
    inputs = source()
    inputs.authorized = [[16, 21]]
    progress = AnalysisResult(classifications=[], relations=[dict(start=16, end=21, excerpt=END, code='holds')])
    result = review_coverage(inputs, [Reading(start=16, excerpt=END, state='no_additions')], progress=progress)
    assert not result['complete']
    assert not result['usable']['relations']


def test_first_batches_follow_source_order_and_preserve_missing_qualifier():
    lines = ['司机停车。', '乘客可能不再佩戴徽章。', '车门突然锁死。']
    raw = ''.join(lines)
    source_rows = [dict(start=raw.index(line), end=raw.index(line) + len(line), excerpt=line) for line in lines]
    inputs = AnalysisInput(raw_text=raw, authorized=[[0, len(raw)]], identities=[], explanations=[], decisions=[],
                           classifications=[dict(row, category='剧情正文') for row in source_rows])
    inputs.prior['events'] = [dict(source_rows[0], action='停车', nature='实际发生', story_time='当日',
                                   layer='现实', audience='可见', is_fact=True)]
    readings = [Reading(start=row['start'], excerpt=row['excerpt'], state='checked') for row in source_rows]
    report = review_coverage(inputs, readings[::-1])
    assert report == review_coverage(inputs, readings)
    assert not report['body'].body_errors and not report['chapter_complete']
    assert report['questions'] == [dict(start=raw.index('可能'), excerpt='可能不再', need='核对可能性'),
                                   dict(start=raw.index(lines[-1]), excerpt=lines[-1], need='核实有无新增')]


def test_two_deliveries_can_share_one_sentence_without_double_reading():
    inputs = source()
    shared = dict(start=0, end=len(LINE), excerpt=LINE, nature='实际发生', story_time='同日',
                  layer='现实', audience='可见', is_fact=True)
    readings = [Reading(start=0, excerpt=LINE, state='checked'),
                Reading(start=len(LINE), excerpt=END, state='no_additions')]
    inputs.prior['events'] = [
        dict(shared, action=verb, participants=[dict(start=LINE.index(item), end=LINE.index(item) + len(item),
                                                    excerpt=item, identity_id=item, name=item, role='被递交物')])
        for item, verb in [('钥匙', '递给'), ('镜子', '交给')]]
    result = review_coverage(inputs, readings)
    assert result['chapter_complete'] and result['usable']['events'] == inputs.prior['events']
    assert result['findings'] == [dict(start=len(LINE), excerpt=END, reason='无新增')]
    duplicate = review_coverage(inputs, [*readings, readings[0]])
    assert duplicate['body'].body_errors == [('duplicate', (0, len(LINE)))]
    assert not duplicate['complete']


@pytest.mark.parametrize("decision", ["确认当前判断", "暂缓", "所指失效"])
def test_recheck_saved_decisions_and_outline_sources(decision):
    from app.services.chapters.outline import outline_facts
    from app.services.chapters.revision import check_outline

    inputs = source()
    person = dict(start=2, end=4, excerpt="镜子", name="镜子", identity_id="mirror", role="被递交物")
    event = dict(start=0, end=16, excerpt=LINE, action="交给", nature="实际发生", story_time="待定",
                 layer="现实", audience="可见", is_fact=True, participants=[person])
    if decision == "所指失效":
        person.update(needs_review=True, reference_issue="归属待核对")
    else:
        event["judgments"] = {"event": dict(action=decision, reason="人工判断", pending_review=decision == "暂缓")}
    inputs.prior["events"] = [event]
    result = review_coverage(inputs, [Reading(start=0, excerpt=LINE, state="reused")])
    usable = decision == "确认当前判断"
    assert result["usable"]["events"] == ([event] if usable else [])
    assert bool(result["waiting"]) == (decision == "暂缓")
    assert bool(result["expired"]) == (decision == "所指失效")
    assert outline_facts(inputs)[0] == result["usable"]["events"]
    data = dict(events=[event], classifications=inputs.classifications, outline=dict(summary="交镜", events=[event]))
    assert bool(check_outline(data).get("needs_review")) != usable
    assert event.get("judgments") or person["needs_review"]


def test_explicit_exclusion_invalidates_only_dependent_outline_items():
    from app.services.chapters.revision import check_outline

    inputs = source()
    event = dict(start=0, end=16, excerpt=LINE)
    other = dict(start=16, end=21, excerpt=END)
    inputs.classifications.append(dict(start=2, end=4, excerpt="镜子", category="剧情正文", exclude=["剧情事实"]))
    outline = dict(summary="夜晚", events=[other], items=[dict(text="交镜", events=[event])])
    updated = check_outline(dict(events=[event, other], classifications=inputs.classifications, outline=outline))
    assert not updated.get("needs_review")
    assert updated["items"][0]["needs_review"]


def test_outline_depends_on_remaining_reference_support():
    """同一指代两组独立依据。保留一组可用，撤销最后一组时原措辞不得继续正式使用。"""
    from app.services.chapters.revision import relocate

    raw = '有人说工程师来了。无关一。无关二。工程师撑地。无关三。无关四。他滑倒。灯亮。'

    def quote(word):
        start = raw.index(word)
        return dict(start=start, end=start + len(word), excerpt=word)

    evidence = [quote('有人说工程师来了'), dict(quote('工程师撑地'), group=2)]
    reference = dict(quote('他'), targets=['eng'], certainty='已确定', evidence=evidence)
    actor = dict(quote('他'), identity_id='eng', name='工程师', role='主体')
    fall = dict(quote('他滑倒'), participants=[actor], action='滑倒', story_time='待定')
    light = dict(quote('灯亮'), participants=[], action='亮', story_time='待定')
    data = dict(references=[reference], events=[fall, light], outline=dict(
        summary='工程师滑倒。', events=[fall], manual=True, items=[dict(text='灯亮了', events=[light])]))
    after = raw.replace('有人说工程师来了', '众人沉默')
    first = relocate(data, raw, after)
    assert not first['outline'].get('needs_review')
    assert len(first['references'][0]['evidence']) == 1
    last = relocate(first, after, after.replace('工程师撑地', '众人停步'))
    assert last['references'][0]['needs_review']
    assert last['outline']['needs_review']
    assert last['outline']['manual'] and last['outline']['summary'] == '工程师滑倒。'
    assert not last['outline']['items'][0].get('needs_review')
