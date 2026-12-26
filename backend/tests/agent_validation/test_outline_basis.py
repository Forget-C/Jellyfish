"""AN-10 给定全章材料时，大纲接单和实际可引用的事实必须一致。"""
import pytest
from fastapi import HTTPException

from app.core.contracts.source_analysis import AnalysisInput
from app.services.chapters.outline import outline_facts
from app.services.chapters.tasks import require_fact_sources


def test_outline_basis():
    raw = '阿旧出场。灯亮。'
    person = dict(start=0, end=2, excerpt='阿旧', name='阿旧', id='person')
    event = dict(start=5, end=7, excerpt='灯亮', action='灯亮', nature='实际发生', layer='现实',
                 participants=[])
    row = dict(start=0, end=8, excerpt=raw, category='剧情正文')
    inputs = AnalysisInput(raw_text=raw, classifications=[row], identities=[], decisions=[], explanations=[],
                           authorized=[[0, 8]], outline_only=True,
                           prior=dict(identity_reading=[person], events=[event]))

    def reject(reason):
        with pytest.raises(HTTPException) as error:
            require_fact_sources(inputs, None, 'project', None)
        assert error.value.status_code == 422 and reason in error.value.detail

    inputs.classifications = [dict(row, end=5, excerpt='阿旧出场。')]
    reject('片段分类，请先补齐本章内容分类（原文第 6 至 8 字）')
    inputs.classifications = [row]
    inputs.prior['identity_reading'] = [dict(person, needs_review=True)]
    reject('全文身份')
    inputs.prior['identity_reading'] = [person]
    stale = [dict(event, pending_review=True), dict(event, excerpt='灯灭'), dict(event, nature='待定')]
    inputs.prior['events'] = stale
    reject('本章剧情事实')
    inputs.prior['events'] = [*stale, event]
    require_fact_sources(inputs, None, 'project', None)
    assert outline_facts(inputs) == ([event], [])
    inputs.raw_text = '阿旧出场。灯灭。'
    reject('内容分类')
    inputs.classifications = [dict(row, excerpt=inputs.raw_text)]
    inputs.prior['events'] = [event]
    reject('本章剧情事实')
