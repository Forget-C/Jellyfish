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
