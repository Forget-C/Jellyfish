"""指代链只沿必要的原句传播未决。"""
import json

from .test_reference_submissions import FIRST, SECOND, ACTION, submissions, run_reading

MIDDLE = dict(SECOND, certainty='多候选', targets=['0', '1'])
BACKUP = dict(ACTION, evidence=[*ACTION['evidence'], dict(excerpt='林渡', occurrence=1, group=2)])


def test_chain_alternate_support():
    rows = submissions().submit(json.dumps(dict(references=[FIRST, MIDDLE, BACKUP]))).references
    assert [row['certainty'] for row in rows] == ['已确定', '多候选', '已确定']
    rows = submissions().submit(json.dumps(dict(references=[FIRST, MIDDLE, ACTION]))).references
    assert [row['certainty'] for row in rows] == ['已确定', '多候选', '有倾向']


def test_counter_is_never_positive_support():
    counter = dict(excerpt='周宁', occurrence=1, purpose='反证', condition='同一现场')
    saved, calls = run_reading([(json.dumps(dict(references=[FIRST, SECOND, dict(ACTION, evidence=[counter])])), 'stop')])
    assert len(calls) == 1
    assert [row['certainty'] for row in saved['references']] == ['已确定', '已确定', '有倾向']


def test_revision_suspends_only_the_broken_group():
    from app.services.chapters.history import review_passages
    from app.services.chapters.revision import relocate

    before = '有人说工程师来了。无关一。无关二。工程师撑地。无关三。无关四。他滑倒。'
    def quote(value):
        start = before.index(value)
        return dict(start=start, end=start + len(value), excerpt=value)

    first = quote('有人说工程师来了')
    second = dict(quote('工程师撑地'), group=2)
    link = dict(quote('他滑倒'), targets=['0'], evidence=[first, second], certainty='已确定')
    other = dict(quote('他滑倒'), targets=['1'], evidence=[second], certainty='已确定')
    after = before.replace('有人说工程师来了', '众人沉默')
    moved = relocate(dict(references=[link, other]), before, after)['references']
    rows = review_passages(moved, after)
    assert not any(row.get('needs_review') for row in rows)
    assert rows[0]['withdrawn_evidence'][0]['excerpt'] == first['excerpt']
    assert rows[0]['evidence'] == rows[1]['evidence']
    broken = dict(rows[0], evidence=[dict(rows[0]['evidence'][0], needs_review=True)])
    checked = review_passages([broken, rows[1]], after)
    assert checked[0]['needs_review']
    assert not checked[1].get('needs_review')


def test_past_unreviewed_middle_cannot_support_new_action():
    previous = submissions().submit(json.dumps(dict(references=[SECOND]))).references
    result = submissions([dict(previous[0], needs_review=True)]).submit(
        json.dumps(dict(references=[FIRST, ACTION])), final=True)
    assert result.references[-1]['certainty'] == '有倾向'


def test_duplicate_original_cannot_form_a_backup_group():
    duplicate = dict(excerpt='林渡', occurrence=1, group=2)
    result = submissions().submit(json.dumps(dict(references=[FIRST, dict(ACTION, evidence=['林渡', duplicate])])))
    assert result.reference_progress['verified'] == [6]


def test_removing_a_relay_keeps_the_original_action_support():
    from app.services.story_facts.citations import check_citations
    from app.services.story_facts.coverage import Selection
    from app.services.story_facts.evidence import EvidenceGroup, EvidenceLink, review_chapter_evidence
    from app.services.story_facts.source_units import source_units

    raw = '工程师跪下。他撑地的手一滑。'
    unit = next(iter(source_units(raw)))
    citations = check_citations(raw, {'原句': [Selection(unit, '工程师跪下')]})
    groups = [EvidenceGroup('他是工程师', '现场', key, '直接', {key}) for key in ('原句', '转述')]
    links = {'原句': EvidenceLink(), '转述': EvidenceLink('原句')}
    before = review_chapter_evidence('他是工程师', '现场', groups, citations, links)
    del links['转述']
    after = review_chapter_evidence('他是工程师', '现场', groups, citations, links)
    assert before.support == {frozenset({'原句'}): groups}
    assert after.support == {frozenset({'原句'}): groups[:1]}
