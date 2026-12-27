# 36.3 章节公开入口独立回放

717cfd270，独立工作树，无 .env，SQLite、合成历史角色、独立进程内图片存储、本地回环、真实 API 与 Worker。复用 36 公开边界，不改应用。一次通过。以下保留当时使用的临时脚本，入口以 CHAPTER 和 object-batch 为准。

提取任务 11788988ebe34c2fb02a8b3c75d30b63。公开 object-batch 提取少年林渡和老年林渡，返回同一 story 440dba5ddb023156bbc4d8c706372193b6263ae2a00dac1f47f8f62369656012，两个不同形象。通过 context 采用并选 red、blue 主图。generate 任务 b1d82b28110f48dfaade9b67e1923484，实收设计中 story_id 相同、appearance_id 不同。逐段撰写通过本场对象编号与 image_binding 传递形象，不要求原始 story_id 字段出现在撰写请求。两笔各一条 reference.character，第一笔林渡、red，第二笔林渡（2）、blue，均无另一对象编号。重读草稿 review_status 为 passed。顺序实收 10351、21830、14232、10010、10171、15971 B，含首笔提取。独立正控命中文本、图片与视频，业务仅命中文字。只核对单场同身份两形象明确选图，不证明跨场、歧义决策或真实模型效果。

## 重放

在该提交独立工作树 backend 下，将以下 Python 块保存到 tests/agent_validation/test_probe36.py。PYTHON 指向项目开发解释器。

```sh
test ! -e .env && d=$(mktemp -d /private/tmp/jf36probe.XXXXXX) && env -i PATH="$PATH" HOME="$d" TMPDIR="$d" PYTHONDONTWRITEBYTECODE=1 "$PYTHON" -m pytest --noconftest -qs tests/agent_validation/test_probe36.py
```

```python
"""从交互工作台核对制作能力、分段与冲突保留。"""
import asyncio
import json

import pytest

from .controlled import BACKEND, CHAPTER, wait_for
from .storyboard_receipts import storyboard_workload
from .shooting_baseline import DIRECTING, stream_provider

FIRST = '兄弟走到桌边站定。'
SECOND = '两人面对面交谈。'


async def seed_looks(database):
    from PIL import Image
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from app.models.studio import Character, CharacterImage, FileItem

    engine = create_async_engine(f'sqlite+aiosqlite:///{database}')
    try:
        async with async_sessionmaker(engine).begin() as db:
            for age, color in zip(('少年', '老年'), ('red', 'blue')):
                image = database.parent / f'{color}.png'
                Image.new('RGB', (8, 8), color).save(image)
                db.add(Character(id=color, project_id='project', name='林渡' + age, style='真人都市'))
                db.add(FileItem(tenant_id='default', owner_user_id='admin', id=color, type='image',
                                name=image.name, storage_key=image.name, content_type='image/png',
                                size_bytes=image.stat().st_size))
                await db.flush()
                db.add(CharacterImage(character_id=color, file_id=color, is_primary=True))
    finally:
        await engine.dispose()


from uuid import uuid4
from hashlib import sha256
from .test_shooting_batch import data
def test_probe():
    scenario='looks'
    legal = scenario != 'conflict'
    later = scenario in ('later', 'edited', 'retry')
    unavailable = scenario == 'retry'
    middle = scenario == 'middle'
    rewrite = scenario == 'rewrite'
    revised = '镜中老年林渡缓缓抬头。'
    reviews = []
    looks = scenario == 'looks' or middle or rewrite
    drafts = []
    assert not (BACKEND / '.env').exists()
    first, second = (FIRST, SECOND) if legal else ('从零到第六秒，' + FIRST, '随后两人连续交谈四秒。')
    if looks:
        first, second = '少年林渡走到桌边站定。', '镜中老年林渡抬头。'
    lines = [first, second]
    if middle or rewrite:
        lines.append('少年林渡转身离开。')
    source = ''.join(lines)
    ids = []
    modes_used = ['subject_reference'] * len(lines) if looks else ['text_to_video', 'first_frame']

    def reply(request):
        inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        if rewrite and request.get('tools'):
            if any(m['role'] == 'tool' for m in request['messages']):
                return '已处理分镜。'
            return [dict(type='function', id='repair', function=dict(name='repair_storyboard_issue',
                    arguments=json.dumps(dict(issue=0, approach='让老年林渡缓缓抬头。'))))]
        if 'organization_inputs' in inputs:
            state = dict(position='桌边', facing='彼此', held_objects='无', motion='停在原处', sound='保留店内底噪')
            return json.dumps(dict(shots=[dict(id='conversation', segments=[
                dict(id='arrival', excerpt=first, seconds=5 if legal else 6, ratio='16:9',
                     resolution='720p', mode=modes_used[0], end_state=state),
                dict(id='dialogue', excerpt=second, seconds=5 if legal else 4, ratio='16:9',
                     resolution='720p', mode=modes_used[1], start_state=state, cut_reason='站定后开始交谈', **({'end_state': state} if middle or rewrite else {})),
                *([dict(id='exit', excerpt=lines[2], seconds=5, ratio='16:9', resolution='720p',
                        mode=modes_used[2], start_state=state, cut_reason='抬头后离开')] if middle or rewrite else []),
            ])]))
        if 'prompt_unit' in inputs:
            return json.dumps(dict(segments=[dict(kind='text', text=revised if 'review_findings' in inputs else inputs['prompt_unit']['excerpt'])],
                                   designs=[dict(card_id=item['card']['id'], placement='before') for item in inputs['designs']]))
        if 'storyboard_draft' in inputs:
            reviews.append(inputs)
            if rewrite and len(reviews) == 1:
                return json.dumps(dict(issues=[dict(kind='conflict', shot_ids=['conversation'],
                    requirements='抬头节奏需要明确', suggestion='修正提示词',
                    prompt_unit_ids=[inputs['video_prompts'][1]['card_id']])]))
            return json.dumps(dict(issues=[]))
        if looks and not ids:
            return json.dumps(dict(objects=[dict(kind='character', name='林渡', excerpt=line, local_group='lin',
                                                 appearance_kind='age', appearance_name=line[:2])
                                            for line in (first, second)]))
        drafts.append(source)
        shot = dict(id='conversation', excerpt=source, estimated_seconds=5 * len(lines))
        if looks:
            shot.update(object_ids=ids, occurrences=[dict(id='arrival', excerpt=first, object_ids=ids[:1]),
                                                      dict(id='dialogue', excerpt=second, object_ids=ids[1:])])
        if middle or rewrite:
            shot['occurrences'].append(dict(id='exit', excerpt=lines[2], object_ids=ids[:1]))
        return json.dumps(dict(shots=[shot]))

    with storyboard_workload(reply, provider_handler=stream_provider, isolated_images=True) as (client,database,receipts,launch):
        asyncio.run(seed_looks(database))
        modes=dict(subject_reference=dict(ratios=['16:9'],duration_by_resolution={'720p':[5]},max_references=1,reference_kinds=['image']))
        data(client.post('/api/v1/llm/models',json=dict(id='target',name='viduq2',category='video',provider_id='video',capability_profile=dict(video_modes=modes))))
        data(client.patch(CHAPTER,json=dict(raw_text=source,expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        path=CHAPTER+'/storyboard-drafts/'+str(uuid4())
        def api(method,suffix='',**kw):
            return data(client.request(method,path+suffix,params=dict(project_id='project'),json=kw or None))
        draft=api('PUT',revision=0,source_version=sha256(source.encode()).hexdigest(),stage='configure',scenes=[dict(id='a',title='a',selected=True,span=dict(start=0,end=len(source)))])
        client.headers['X-Storyboard-Window']=str(uuid4())
        api('POST','/editor',action='open')
        task=api('POST','/object-batch',revision=draft['revision'],request_id=str(uuid4()),targets={'a':None})['object_task_ids']['a']
        worker=launch()
        def result(task):
            url='/api/v1/film/tasks/'+task
            wait_for(worker,lambda:data(client.get(url+'/status'))['status'] in ('succeeded','failed'))
            return data(client.get(url+'/result'))
        res=result(task)
        print('extract',task,res.get('error'),res.get('result',{}).get('assignments'))
        ids.extend(item['id'] for item in res['result']['objects'])
        draft=api('PUT','/context',revision=api('GET')['revision'],scene_id='a',model_id='target',model_changed=True,object_task=task,object_action='adopt',choices=dict(zip(ids,['red','blue'])),expected_images=dict(zip(ids,['red','blue'])))
        print('objects',draft['contexts']['a']['objects'])
        run=api('POST','/generate',revision=draft['revision'],request_id=str(uuid4()))
        assert run['runs'],run['blocked_scenes']
        task=run['runs'][0]['task_id']
        res=result(task)
        print('generation',task,res.get('error'),[r['size'] for r in receipts])
        inputs=[json.loads(next(m['content'] for m in reversed(r['request']['messages']) if m['role']=='user')) for r in receipts]
        young,old=inputs[1]['objects']
        assert young['story_id']==old['story_id'] and young['appearance_id']!=old['appearance_id']
        writers=[u for u in inputs if 'prompt_unit' in u]
        assert len(writers)==2
        for i,w in enumerate(writers):
            print('ref',w['references'])
            assert w['prompt_unit']['shot']['object_ids']==[ids[i]]
            assert w['references'][0]['card']['image_binding']['file_id']==['red','blue'][i]
            assert ids[1-i] not in str(w)
        assert api('GET')['runs'][0]['review_status']=='passed'
```
