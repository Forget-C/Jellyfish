"""通过任务计算入口核对新检查范围与固定解释依据。"""
import json
from hashlib import sha256
from app.services.chapters.script_operations import check_consistency, optimize_source
from tests.test_script_processing_agents import _MockChatModel


def test_check_freezes_source_and_explanation_versions():
    source = '李哥走来。'
    version = sha256(source.encode()).hexdigest()
    result = check_consistency(_MockChatModel('{"checked_lines":[1],"issues":[],"has_issues":false}'),
                               {'script_text': source, 'source_explanations': []})
    assert result.source_version == version
    assert result.check_scope == 'source_consistency'
    assert result.explanation_version == sha256(json.dumps([]).encode()).hexdigest()


def test_repair_refuses_changes_outside_selected_excerpt():
    source = '李四来了。张三走了。'
    llm = _MockChatModel('{"optimized_script_text":"李四到了。张三回来了。","change_summary":"修改"}')
    result = optimize_source(llm, {'script_text': source, 'consistency': {
        'check_scope': 'source_consistency', 'issues': [{'excerpt': '李四来了。', 'resolution': 'repair'}]}})
    assert result.source_text == source
    assert result.rejected_text == '李四到了。张三回来了。'
    assert not result.optimized_script_text
    assert result.rejection_reason == 'outside_selection'


def test_repair_preserves_other_paragraphs_and_returns_preview_source():
    source = '李四来了。张三走了。'
    llm = _MockChatModel('{"optimized_script_text":"李四到了。张三走了。","change_summary":"仅修复选中问题"}')
    result = optimize_source(llm, {'script_text': source, 'consistency': {
        'check_scope': 'source_consistency', 'issues': [{'excerpt': '李四来了。', 'resolution': 'repair'}]}})
    assert result.source_text == source
    assert result.optimized_script_text == '李四到了。张三走了。'


def test_check_reports_spatial_ambiguity_at_task_boundary():
    llm = _MockChatModel('{"checked_lines":[1],"issues":[{"issue_type":"spatial","classification":"ambiguity","excerpt":"他走到另一侧","description":"位置含糊","suggestion":"确认位置","candidates":["车的另一侧"]}],"has_issues":true}')
    result = check_consistency(llm, {'script_text': '他走到另一侧'})
    assert result.issues[0].issue_type == 'spatial'
    assert result.issues[0].classification == 'ambiguity'


def test_repair_combines_adjacent_selected_ranges_without_rejecting_valid_changes():
    source = '李四来了。张三走了。'
    llm = _MockChatModel('{"optimized_script_text":"甲乙丙","change_summary":"合并修复"}')
    result = optimize_source(llm, {'script_text': source, 'consistency': {
        'check_scope': 'source_consistency', 'issues': [
            {'excerpt': '李四来了。', 'resolution': 'repair'}, {'excerpt': '张三走了。', 'resolution': 'repair'}]}})
    assert result.optimized_script_text == '甲乙丙'


def test_language_check_locates_explanation_issues_without_invalidating_notes():
    source = '李成才下车，向他们打招呼到。'
    note = {'id': 'route', 'excerpt': '', 'text': '沿车尾绕行并停到镜头左边。',
            'source_version': sha256(source.encode()).hexdigest(), 'policy_version': 2}
    llm = _MockChatModel(json.dumps({'checked_lines': [1], 'issues': [
        {'issue_type': 'language', 'classification': 'contradiction', 'excerpt': '打招呼到',
         'description': '用字问题', 'suggestion': '改为打招呼道'},
        {'issue_type': 'explanation_scope', 'target': 'explanation', 'explanation_id': 'route',
         'description': '这是新增的拍摄路线', 'suggestion': '用户确认后退出采用'}], 'has_issues': True}))
    result = check_consistency(llm, {'script_text': source, 'source_explanations': [note]})
    assert result.policy_version == 2
    assert result.issues[0].target == 'source'
    assert result.issues[1].explanation_id == 'route'
    assert note['policy_version'] == 2


def test_explanation_scope_issue_cannot_be_misreported_as_source_repair():
    import pytest
    llm = _MockChatModel(json.dumps({'checked_lines': [1], 'issues': [{'issue_type': 'explanation_scope', 'target': 'source',
        'excerpt': '原文', 'description': '解释越界', 'suggestion': '调整解释'}], 'has_issues': True}))
    with pytest.raises(ValueError, match='解释问题'):
        check_consistency(llm, {'script_text': '原文'})


def test_repair_requires_one_complete_response():
    import pytest

    class Truncated(_MockChatModel):
        def _generate(self, messages, **kwargs):
            result = super()._generate(messages, **kwargs)
            result.generations[0].message.response_metadata['finish_reason'] = 'length'
            return result

    content = '{"optimized_script_text":"李四到了。","change_summary":"修复"}'
    for model in (Truncated(content), _MockChatModel(content + '损坏片段')):
        with pytest.raises(ValueError, match="无法读取完整修复稿"):
            optimize_source(model, {'script_text': '李四来了。', 'consistency': {
                'check_scope': 'source_consistency', 'issues': [{'excerpt': '李四来了。', 'resolution': 'repair'}]}})


def test_check_missing_answer_cannot_clear_source():
    import pytest
    for reply in ('{}', '{"has_issues":false}', '{"issues":[],"has_issues":false}'):
        with pytest.raises(ValueError, match='返回不完整'):
            check_consistency(_MockChatModel(reply), {'script_text': '灯亮。'})


def test_check_requires_complete_nonblank_line_coverage():
    import pytest
    for lines, flag, message in [([1], False, '部分未查'), ([1, 1, 3], False, '结果无效'),
                                 ([1, 4], False, '结果无效'), ([1, 3], True, '结果无效')]:
        reply = json.dumps(dict(issues=[], has_issues=flag, checked_lines=lines))
        with pytest.raises(ValueError, match=message):
            check_consistency(_MockChatModel(reply), {'script_text': '灯亮。\n  \n灯灭。'})


def test_check_anchors_repeated_phrase_in_code_points():
    import pytest
    source = '  🌙灯亮。\n灯亮。 '
    issue = dict(excerpt="灯亮。", description="灯已坏", suggestion="熄灯")

    def report(evidence):
        reply = dict(checked_lines=[1, 2], issues=[dict(issue, evidence=evidence)], has_issues=True)
        return check_consistency(_MockChatModel(json.dumps(reply)), {'script_text': source})

    for evidence in ([], [dict(chunk_id='source', start_char=5)], [dict(chunk_id='source', start_char=7, end_char=9)]):
        with pytest.raises(ValueError, match='结果无效'):
            report(evidence)
    anchor, = report([dict(chunk_id='source', start_char=7)]).issues[0].evidence
    assert (anchor.start_char, anchor.end_char, anchor.quote) == (7, 10, '灯亮。')
