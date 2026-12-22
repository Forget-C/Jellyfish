"""镜头定位的合成候选与独立人工对照。"""

TITLE = '镜1 近景 3秒'
BODY = '门开。'
END = '门关。'
SOURCE = '\n'.join([TITLE, BODY, TITLE, END])
ORDER = [TITLE, BODY, TITLE, END]
FULL = [(0, 8), (9, 12), (13, 21), (22, 25)]
DUPLICATE = [TITLE, '近景', '3秒', BODY, TITLE, END]


def first_conflict(excerpts, expected):
    return next((index, actual, wanted) for index, (actual, wanted) in enumerate(zip(excerpts, expected))
                if actual != wanted)


def coverage_answer(excerpts, shared=False):
    rows = [dict(excerpt=s, category='剧本结构' if s.startswith('镜') else
                 '剧情正文' if s.endswith('。') else '拍摄要求') for s in excerpts]
    if shared:
        rows[0]['features'] = [
            dict(kind=kind, detail=quote, purpose='制作', duration='瞬时', anchor='提及',
                 quote=quote, story_time='现在', layer='现实')
            for kind, quote in [('拍法', '近景'), ('时长', '3秒')]]
    return dict(classifications=rows)
