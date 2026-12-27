"""整理预演以实际草稿和正式投影规则核对成员。"""
from uuid import uuid4

from app.core.contracts.directing.scene_objects import StoryGroup, StoryLink
from app.models.directing import StoryboardDraft
from app.models.task import Task
from app.services.chapters.storyboard_organization import draft_scene_context, preview
from app.services.chapters.storyboards import read_draft


def scenario():
    scenes = [dict(id=key, title=key, span=dict(start=i * 5, end=i * 5 + 5)) for i, key in enumerate('abc')]
    row = StoryboardDraft(id=uuid4().hex, name='雨天', stage='configure', revision=1,
                          raw_text='红伞落地。红伞举起。红伞收起。', scenes=scenes)
    members = {scene['id']: dict(id=scene['id'], scene=scene['id'], kind='prop', story=scene['id'],
                                 name='红伞', appearance='default', label=None, description='', fresh=True,
                                 excerpt=row.raw_text[i * 5:i * 5 + 5], task='task', group_name=None,
                                 guard=(None, None), unknown=False, edited=False, protected=False, adopted=False, requested=False)
               for i, scene in enumerate(scenes)}
    return row, members


def project(row, members, edges, **proposal):
    task = Task(id='organization', input_snapshot={})
    positions = {key: (item['story'], item['scene'], item['appearance']) for key, item in members.items()}
    links = [StoryLink(left=a, right=b, basis=basis, left_quote=members[a]['excerpt'],
                       right_quote=members[b]['excerpt']) for a, b, basis in edges]
    groups = [StoryGroup(members=list(dict.fromkeys(k for a, b, _ in edges for k in (a, b))),
                         evidence='红伞', links=links, **proposal)]
    result = dict(participants=list(members))
    before = read_draft(row)
    entries = preview(row, task, members, groups, result, draft_scene_context(before), positions, [])
    assert read_draft(row) == before
    return {item['id']: item for item in entries}, result['links']


def test_cross_scene_duplicate_does_not_join_distinct_stories():
    entries, _ = project(*scenario(), [('a', 'b', 'duplicate')])
    assert entries['b']['story'] == 'b'
    assert entries['b']['reason'] == 'invalid_evidence'
    assert entries['c']['reason'] == 'unfinished'


def test_retained_member_protects_identity_through_a_third_member():
    row, members = scenario()
    members['a'].update(source_identity_id='one', fresh=False, adopted=True)
    members['b']['story'] = 'a'
    members['c']['source_identity_id'] = 'two'
    entries, links = project(row, members, [('b', 'c', 'identity')])
    assert entries['c']['story'] == 'c'
    assert entries['c']['reason'] == links[0]['reason'] == 'protected'
    assert not links[0]['effective']


def test_distinct_appearances_leave_unlabelled_member_pending_in_either_order():
    row, members = scenario()
    members['a'].update(appearance='open', label='撑开')
    members['b'].update(appearance='closed', label='收拢')
    for order in (members, dict(reversed(members.items()))):
        entries, links = project(row, order, [('a', 'b', 'identity'), ('b', 'c', 'identity')])
        assert entries['c']['appearance'] == 'default'
        assert entries['c']['reason'] == 'ambiguous'
        assert all(link['effective'] for link in links)


def test_independent_pair_survives_duplicate_chain():
    row, members = scenario()
    row.contexts = {'a': {'independent_pairs': [['a', 'c']]}}
    for item in members.values():
        item['scene'] = 'a'
        item['excerpt'] = '红伞落地。'
    row.contexts['a'].update(partial_object_task='task', pending_object_ids=['a', 'b', 'c'])
    entries, _ = project(row, members, [('b', 'a', 'duplicate'), ('b', 'c', 'duplicate')])
    assert entries['a']['reason'] == entries['c']['reason'] == 'independent'


def test_selected_member_preview_accounts_for_unselected_anchor():
    import json
    from .controlled import BACKEND, provider, wait_for, workload
    from .test_shooting_batch import data, prepare

    def propose(request):
        message = next(msg for msg in request['messages'] if msg['role'] == 'user')
        items = json.loads(message['content'])['organization_members']
        a, b = sorted(items, key=lambda item: item['scene'])
        link = dict(left=a['id'], right=b['id'], left_quote=a['excerpt'], right_quote=b['excerpt'], basis='identity')
        return json.dumps(dict(groups=[dict(members=[a['id'], b['id']], evidence='落地', links=[link])]))

    assert not (BACKEND / '.env').exists()
    replies = iter([('{"clues":[]}', 'stop'), (propose, 'stop')])
    with workload(replies, provider_handler=provider) as (client, _, receipts, launch):
        path, draft = prepare(client)
        query = dict(project_id='project')
        for scene, name in [('a', '红伞'), ('b', '蓝帽')]:
            body = dict(revision=draft['revision'], scene_id=scene, scope='object', object_id='new',
                        choices={'new': None}, object_kind='prop', object_action='add', object_name=name,
                        object_span=dict(start=0, end=5))
            draft = data(client.put(path + '/context', params=query, json=body))

        def read():
            return data(client.get(path + '/cross-scene-objects', params=query))

        before = read()
        visible = {row['candidate']['id']: row['task_id'] for row in before['items']}
        selected = next(row['candidate']['id'] for row in before['items'] if row['scene_id'] == 'a')
        body = dict(request_id=str(uuid4()), revision=draft['revision'], scope='custom',
                    members={selected: visible[selected]}, visible=visible)
        task, = data(client.post(path + '/object-organization', params=query, json=body))['organization_tasks']
        worker = launch()
        result = '/api/v1/film/tasks/' + task
        wait_for(worker, lambda: data(client.get(result + '/status'))['status'] in ('failed', 'succeeded'))
        outcome = data(client.get(result + '/result'))
        assert outcome['status'] == 'succeeded', outcome
        assert outcome['usage']['plan']['requests'] == len(receipts) == 2
        opened = read()
        assert before['items'] == opened['items']
        assert before['revision'] == opened['revision']
        member, = opened['report']['preview']
        link, = opened['report']['links']
        print(task, member, link)
        assert member['id'] == selected
        assert member['reason'] == link['reason'] == 'suggestion'
        assert not link['effective']


def test_classification_precedes_cross_scene_identity_check():
    row, members = scenario()
    members['b']['kind'] = 'scene'
    edges = [('a', 'b', 'identity')]
    entries, links = project(row, members, edges)
    assert entries['b']['reason'] == 'invalid_evidence' and not links[0]['effective']
    entries, links = project(row, members, edges, corrected_kind='prop')
    assert entries['b']['reason'] == 'changed' and links[0]['effective']


def test_valid_duplicate_redirects_cross_scene_evidence_to_survivor():
    row, members = scenario()
    members['b'].update(scene='a', excerpt='红伞落地。')
    row.contexts = {'a': dict(partial_object_task='task', pending_object_ids=['a', 'b'])}
    entries, links = project(row, members, [('a', 'b', 'duplicate'), ('b', 'c', 'identity')])
    assert entries['b']['reason'] == 'merged'
    assert entries['c']['story'] == 'a' and links[0]['effective']


def test_missing_proof_identifies_only_unsupported_endpoint():
    row, members = scenario()
    members['c']['excerpt'] = '红伞'
    entries, links = project(row, members, [('a', 'b', 'identity'), ('b', 'c', 'identity')])
    assert links[0]['effective'] and entries['b']['story'] == 'a'
    assert not links[1]['effective'] and links[1]['missing'] == ['c']
    assert entries['c']['reason'] == 'invalid_evidence'


def test_recheck_after_manual_release_obeys_new_counterevidence():
    row, members = scenario()
    pair = [('a', 'b', 'identity')]
    members['b']['protected'] = True
    entries, _ = project(row, members, pair)
    assert entries['b']['reason'] == 'protected'
    members['b']['protected'] = False
    entries, links = project(row, members, pair)
    assert links[0]['effective'] and entries['b']['story'] == 'a'
    unchanged = entries['c']
    members['a']['source_identity_id'] = 'first'
    members['b']['source_identity_id'] = 'second'
    entries, links = project(row, members, pair)
    assert entries['c'] == unchanged
    assert not links[0]['effective'] and entries['b']['reason'] == 'protected'
