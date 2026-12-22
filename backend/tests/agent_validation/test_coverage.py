"""合成镜头按 Unicode 半开区间核对。"""
import json

import pytest

from app.core.contracts.source_analysis import AnalysisInput, Reading
from app.services.directing.errors import DirectingOutputError

from .handover import validate

TITLE = '镜1 近景 3秒'
BODY = '门开。'
END = '门关。'
SOURCE = '\n'.join([TITLE, BODY, TITLE, END])
ORDER = [TITLE, BODY, TITLE, END]
FULL = [(0, 8), (9, 12), (13, 21), (22, 25)]


def test_complete():
    result = check([TITLE, BODY, TITLE, END])
    assert [(row.start, row.end) for row in result.classifications] == FULL


def check(excerpts, shared=False):
    basis = AnalysisInput(raw_text=SOURCE, identities=[], classifications=[], explanations=[], decisions=[])
    text = json.dumps(coverage_answer(excerpts, shared), ensure_ascii=False)
    print('无模型，无预置身份、成果或决定，未运行任务。原文', repr(SOURCE), '候选', text)
    Reading.model_validate_json(text)
    print('结构通过。人工完整覆盖', FULL, '同名标题分属第 1、3 行。')
    result = validate(basis, text)
    print('现行顺序定位通过', [(r.start, r.end, r.excerpt) for r in result.classifications])
    print('现行特征位置', [(f.kind, f.start, f.end) for f in result.features])
    return result


def test_shared():
    print('ADR 0067 人工预期：首行标题 [0,8) 只覆盖一次，拍法 [3,5)、时长 [6,8) 共享依据。')
    result = check([TITLE, BODY, TITLE, END], shared=True)
    assert [(row.start, row.end) for row in result.classifications] == FULL
    assert [(f.kind, f.start, f.end) for f in result.features] == [('拍法', 3, 5), ('时长', 6, 8)]


@pytest.mark.parametrize('excerpts, expected, conflict, reason', [
    pytest.param([TITLE, '近景', '3秒', BODY, TITLE, END], ORDER, 1,
                 'ADR 0067 允许共享标注，整行只计一次。第 1 行拍法 [3,5)、时长 [6,8) 重计。第 3 行也有同文，无法仅凭摘录确定意图。',
                 id='duplicate'),
    pytest.param([TITLE, TITLE, END], ORDER, 1, '漏第 2 行 [9,12)，下一标题在 [13,21)。', id='gap'),
    pytest.param([TITLE, END, TITLE, BODY], ORDER, 1, '第 4 行 [22,25) 提前，越过 [9,21)。', id='order'),
    pytest.param([TITLE, BODY, TITLE, '门关', '关。'], [TITLE, BODY, TITLE, '门关', '。'], 4,
                 '第 4 行 [23,25) 与 [22,24) 重叠于 [23,24)。', id='overlap'),
])
def test_conflict(excerpts, expected, conflict, reason):
    with pytest.raises(DirectingOutputError) as rejection:
        check(excerpts)
    print('现行顺序定位拒绝', rejection.value)
    assert all(s in SOURCE for s in excerpts)
    # 只与人工分段逐项对照。末行拆开的样本允许“门关”后续接“。”。
    mismatch = next(i for i, pair in enumerate(zip(excerpts, expected)) if pair[0] != pair[1])
    print('独立对照，非内部执行轨迹。首个不符摘录', excerpts[mismatch], '应接', expected[mismatch],
          '后续无法核验', excerpts[mismatch + 1:])
    assert mismatch == conflict
    print('人工首处冲突', reason)


def coverage_answer(excerpts, shared=False):
    rows = [dict(excerpt=s, category='剧本结构' if s.startswith('镜') else
                 '剧情正文' if s.endswith('。') else '拍摄要求') for s in excerpts]
    if shared:
        rows[0]['features'] = [
            dict(kind=kind, detail=quote, purpose='制作', duration='瞬时', anchor='提及',
                 quote=quote, story_time='现在', layer='现实')
            for kind, quote in [('拍法', '近景'), ('时长', '3秒')]]
    return dict(classifications=rows)
