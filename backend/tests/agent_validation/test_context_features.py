"""T06、T12 上下文特征的归属与读取。"""
import pytest

from app.core.story_relations import Endpoint
from app.services.story_facts.coverage import Selection
from app.services.story_facts.features import Feature, Subject, event_features
from app.services.story_facts.relations import chapter_relation


@pytest.mark.parametrize('code,label', [('wears', '佩戴'), ('carries', '携带')])
def test_tracked_item_reads_existing_relation(code, label):
    source = (Selection('p', '林渡戴着眼镜，携带背包'),)
    owner = Subject('participant', 'lin', 'arrival')
    ordinary = Feature(owner, '门口', source, '戴着眼镜')
    assert ordinary.read() == '戴着眼镜'
    item = 'glasses' if code == 'wears' else 'bag'
    link = chapter_relation(code, Endpoint('lin', 'person'), Endpoint(item, 'object'))
    tracked = Feature(owner, '门口', source, link)
    assert tracked.value is link
    assert tracked.read() == (label, item)


@pytest.mark.parametrize('kind', ['mention', 'annotation', 'participant', 'event'])
def test_unidentified_clues_locate_both_passages(kind):
    clue = Feature(Subject(kind, 'e' if kind == 'event' else 'x',
                           'e' if kind == 'participant' else None),
                   '夜间', (Selection('a', '白发'), Selection('b', '沙哑')),
                   '白发与沙哑声音是否来自同一人？', question=True)
    assert clue.locate('白发。声音沙哑', {'a': (0, 3), 'b': (3, 7)}) == [(0, 2), (5, 7)]
    assert clue.read() is None
    with pytest.raises(ValueError):
        clue.locate('白发。声音清亮', {'a': (0, 3), 'b': (3, 7)})


def test_event_features_do_not_replace_profile_or_other_participants():

    source = (Selection('p', '林渡黑眼，青年染发，老年白发，众人穿黑衣，一人穿白衣，室内换装，后来黑发'),)
    profile = Feature(Subject('identity', 'lin'), '长期', source, '黑眼')
    features = [profile]
    for key, description in [('young', '染发'), ('old', '白发'), ('crowd', '黑衣'), ('member', '白衣')]:
        features.append(Feature(Subject('participant', key, 'arrival'), '门口', source, description))
    features.append(Feature(Subject('participant', 'young', 'later'), '门口', source, '黑发'))
    features.append(Feature(Subject('event', 'arrival'), '室内', source, '换装'))
    assert {f.subject.ref: f.read() for f in event_features(features, 'arrival', '门口')} == {
        'young': '染发', 'old': '白发', 'crowd': '黑衣', 'member': '白衣'}
    assert event_features(features, 'arrival', '室内') == [features[-1]]
    assert profile.read() == '黑眼'


def test_missing_context_or_unconfirmed_relation_cannot_supply_state():
    with pytest.raises(ValueError):
        Subject('participant', 'a')
    with pytest.raises(ValueError):
        Subject('identity', 'a', 'e')
    who = Subject('participant', 'a', 'e')
    link = chapter_relation('wears', Endpoint('a', 'person'), Endpoint('g', 'object'),
                            basis='uncertain')
    assert Feature(who, '门口', (Selection('p', '似乎戴了眼镜'),), link).read() is None
