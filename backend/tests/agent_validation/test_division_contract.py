"""V1 在公开划分操作检查无损归一与关联换号，不代替真实 Worker 外发证据。"""
import json

from langchain_core.messages import AIMessage

from app.services.one_shot_agents import CHAPTER_DIVISION


def test_reorder_repeated_lines_without_creating_layout_scene():
    class Model:
        calls = 0

        def invoke(self, messages):
            self.calls += 1
            assert self.calls == 1
            return AIMessage(content=json.dumps(dict(
                scenes=[dict(title='尾', excerpt='结束。', purpose='收尾', predecessor_number=3),
                        dict(title='首', excerpt='雨🌧。', purpose='开场'),
                        dict(title='次', excerpt='雨🌧。', purpose='承接'),
                        dict(title='分隔', excerpt='---', purpose='版式')],
                source_notes=[dict(excerpt='不航拍。')],
                shooting_notes=[dict(text='不航拍。', source_numbers=[1], scene_numbers=[1], kind='explicit')])))

    result = CHAPTER_DIVISION.invoke(Model(), dict(
        chapter_id='c', script_text='雨🌧。\n---\n雨🌧。结束。不航拍。', source_version='v', division_baseline={}))
    assert [s.title for s in result.scenes] == ['首', '次', '尾']
    assert result.scenes[-1].predecessor_number == 2
    assert result.shooting_notes[0].scene_numbers == [3]


def test_draft_only_requests_missing_text_and_remaps_failed_clues():
    class Model:
        def invoke(self, messages):
            script = json.loads(messages[-1].content)['script_text']
            sent.append(script)
            if script == '开门。':
                scene = dict(title='开门', excerpt=script, purpose='开场', clues=[])
            else:
                scene = dict(title='关门', excerpt='关门。', purpose='收尾',
                             clues=[dict(kind='fact', excerpt='开门。', summary='开门')])
            return AIMessage(content=json.dumps(dict(scenes=[scene], shooting_notes=[])))

    sent = []
    result = CHAPTER_DIVISION.invoke(Model(), dict(
        chapter_id='c', script_text='开门。关门。', source_version='v', division_baseline={}, storyboard_division=True))
    assert sent == ['开门。关门。', '开门。']
    assert [s.title for s in result.scenes] == ['开门', '关门']
    assert result.model_dump()['attachment_issues'] == [dict(field='clues', status='failed', scene_number=2)]
    assert not result.scenes[-1].clues


def test_draft_patch_cannot_attach_to_unrelated_scene():
    class Model:
        def invoke(self, messages):
            script = json.loads(messages[-1].content)['script_text']
            if script == '禁拍。':
                return AIMessage(content=json.dumps(dict(
                    scenes=[], source_notes=[dict(excerpt=script, category='shooting')],
                    shooting_notes=[dict(text='禁拍', source_numbers=[1], scene_numbers=[1], kind='explicit')])))
            return AIMessage(content=json.dumps(dict(
                scenes=[dict(title='雨', excerpt='雨。', purpose='开场', clues=[])], shooting_notes=[])))

    result = CHAPTER_DIVISION.invoke(Model(), dict(
        chapter_id='c', script_text='禁拍。雨。', source_version='v', division_baseline={}, storyboard_division=True))
    assert not result.shooting_notes
    assert result.model_dump()['attachment_issues'] == [dict(field='shooting_notes', status='failed')]
