"""历史 80 票的合成对照，未读取真实响应。"""
import json

import pytest

from app.services.chapters.event_review import EventReview

from .handover import inputs


@pytest.mark.parametrize("text,finish,reason", [
    ("", "stop", "空输出"), ("{}", None, "完整性不明"),
    ("{", "stop", "无法解析"), ('{"x":1,"x":2}', "stop", "无法解析"),
])
def test_unchecked_output(text, finish, reason):
    report = EventReview.from_response(inputs(True), text, finish)
    assert report.blocked == reason
    assert not report.structure_checked and not report.location_checked
    assert report.verified is None
