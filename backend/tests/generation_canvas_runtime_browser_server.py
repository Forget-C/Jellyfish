"""Isolated real HTTP + TaskWorker fixture, controlled external providers."""
import asyncio
from typing import Any
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from time import monotonic, sleep
from types import SimpleNamespace
import uvicorn
from fastapi import Body
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from pydantic import PrivateAttr
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool
from app.core.db import Base
from app.dependencies import get_db
from app.main import app
from app.models.llm import Model, Provider
from app.models.studio import Project
from app.services.task_service import TaskService
from app.task_worker import TaskWorker, WorkerLimits
import app.task_worker as worker_module
from app.services.directing import task_budget

if operation := os.getenv('CANVAS_TEST_OPERATION'):
    task_budget.OPERATION_LIMITS.update({
        'output': dict(requests=4, output=100000),
        'corrections': dict(corrections=0),
        'seconds': dict(seconds=3),
        'tools': dict(tools=1),
        'input': dict(input=1_000_001),
        'single': dict(requests=1),
        'last-slot': dict(requests=3),
        'shared': dict(requests=2),
        'requests': dict(requests=4),
        'retry': dict(requests=6),
    }[operation])

database_url = os.environ.get('CANVAS_BROWSER_DATABASE_URL')
parsed = None
if database_url:
    from sqlalchemy.engine import make_url
    parsed = make_url(database_url)
    if parsed.get_backend_name() != 'mysql' or not (parsed.database or '').startswith('jellyfish_check'):
        raise ValueError('browser MySQL evidence requires an explicit jellyfish_check database')
# Reload can cancel an SQLite stream while SQLAlchemy is closing its connection.
# Use a fresh connection for each checkout in the file-backed browser fixture.
engine = create_async_engine(database_url, isolation_level='READ COMMITTED') if database_url else create_async_engine(
    'sqlite+aiosqlite:///' + os.environ['CANVAS_BROWSER_DATABASE'], poolclass=NullPool)
project_id = os.environ.get('CANVAS_BROWSER_PROJECT_ID', 'canvas-project')
provider_id = project_id + '-provider' if database_url else 'canvas-runtime-provider'
model_id = project_id + '-text' if database_url else 'canvas-runtime-text'
sessions = async_sessionmaker(engine, expire_on_commit=False)
cutover = os.getenv('PORTRAIT_CUTOVER')
portrait_fixture = os.getenv('PORTRAIT_BROWSER_FIXTURE') == '1'
storyboard_video_fixture = os.environ.get('CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE')
storyboard_design_stacks = os.environ.get('CANVAS_BROWSER_STORYBOARD_DESIGN_STACKS') == '1'
storyboard_planning_fixture = os.environ.get('CANVAS_BROWSER_STORYBOARD_PLANNING') == '1'
worker_tick = asyncio.Lock()


def inspect_check_media(blocks):
    """读取实收画面以核对出站顺序，不用预期卡名代替实收。"""
    import subprocess
    from base64 import b64decode
    from io import BytesIO
    from PIL import Image

    pixels, audio, glasses = [], [], []
    for part in blocks:
        data = b64decode(part[part['type']]['url'].split(',')[1])
        if part['type'] == 'video_url':
            audio.append(bool(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'a',
                '-show_entries', 'stream=index', '-of', 'csv=p=0', 'pipe:0'], input=data)))
            data = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', 'pipe:0', '-frames:v', '1',
                                            '-f', 'image2pipe', '-vcodec', 'png', '-'], input=data)
        frame = Image.open(BytesIO(data)).convert('RGB')
        pixels.append(frame.getpixel((0, 0)))
        if part['type'] == 'video_url':
            for x, side in ((24, '左'), (104, '右')):
                if all(min(frame.getpixel((x + offset, 41))) > 180 for offset in (4, 24)):
                    glasses.append(side + '侧人物前有眼镜')
    return pixels, audio, glasses


def judgment_results(requirements):
    """受控报告只验证结论、证据和建议的传递，不从合成色片识别动作。"""
    rows = {
        'judgment-0': dict(outcome='nonconforming', message='第三次落手前已经转身',
                           visible_evidence='人物先转身，随后手第三次落下', evidence_start_ms=1000, evidence_end_ms=3000,
                           suggestion='可能原因是动作提示未标明时点，可复核转身提示'),
        'judgment-1': dict(outcome='indeterminate', message='脸部被遮挡，无法判断表情',
                           visible_evidence='前景遮脸', evidence_start_ms=3000, evidence_end_ms=4000),
        'judgment-3': dict(outcome='conforming', message='未见眨眼', visible_evidence='采样间隙',
                           evidence_start_ms=4000, evidence_end_ms=4100),
        'judgment-4': dict(outcome='indeterminate', message='无法判断归属和认知',
                           visible_evidence='左侧人物向右侧人物递出眼镜', evidence_start_ms=5000, evidence_end_ms=6000),
    }
    return [dict(item_id=item['item_id'], **rows[item['field_id']]) for item in requirements]


def group_check_reply(payload, blocks):
    import httpx

    pixels, audio, glasses = inspect_check_media(blocks)
    control['check_calls'].append({**payload, 'pixels': pixels, 'audio': audio})
    if 'left' in payload:
        end = payload['left'].get('duration_ms', 3000)
        reply: dict[str, Any] = {'outcome': 'risk', 'message': '接缝待核对', 'suggestion': '人工复核音轨',
                 'left': {'description': '红色片尾', 'start_ms': end - 1000, 'end_ms': end},
                 'right': {'description': '蓝色片头', 'start_ms': 0, 'end_ms': 1000}}
        if os.getenv('CANVAS_JOINT_HISTORY'):
            # 用实际收件决定描述，再逐侧缺失时点，核对业务是否拒绝完整结论。
            for (side, suffix), pixel in zip((('left', '片尾'), ('right', '片头')), pixels, strict=True):
                reply[side]['description'] = ('红色' if pixel[0] > 240 else '蓝色') + suffix
            attempt = sum('left' in call for call in control['check_calls'])
            if attempt == 3:
                del reply['left']['end_ms']
            elif attempt == 4:
                del reply['right']['start_ms']
    else:
        evidence = [{'token': row['token'], 'description': row.get('text') or '画面可见',
                     **({'start_ms': 0, 'end_ms': 1000} if row['modality'] == 'video' else {})}
                    for row in payload['materials']]
        if len(glasses) == len(evidence):
            for entry, description in zip(evidence, glasses, strict=True):
                entry['description'] = description
        outcome = 'conforming' if os.getenv('CANVAS_REDO_CHECK') else 'risk'
        reply = {'results': [{'item_id': row['item_id'], 'message': '组合已核对', 'outcome': outcome,
                              'evidence': evidence} for row in payload['requirements']]}
    return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {
        'role': 'assistant', 'content': json.dumps(reply)}}]})


control: dict[str, Any] = {'release': 0, 'release_for': {}, 'fail_next': False, 'calls': [], 'stream_connections': 0, 'disconnect_epoch': 0, 'duplicate_next': False, 'check_release': False, 'check_calls': []}
if os.getenv('CANVAS_TEST_SCALE'):
    from sqlalchemy import event
    from threading import Lock
    scale_lock = Lock()
    seen_queries = set()
    control.update(sql_queries=0, repeated_reads=0, extraction_active=0, extraction_peak=0, format_repairs=0)

    @event.listens_for(engine.sync_engine, 'before_cursor_execute')
    def count_queries(_conn, _cursor, statement, params, _context, _many):
        control['sql_queries'] += 1
        if statement.startswith('SELECT'):
            query = hash((statement, repr(params)))
            control['repeated_reads'] += int(query in seen_queries)
            seen_queries.add(query)

if storyboard_video_fixture or portrait_fixture:
    control.update(video_posts=[], media_calls=[], media_fail_next=False, media_hold=bool(cutover))
    if cutover == 'resume':
        control.update(pause_worker=True, restart_worker=True)
object_candidate_fixture = os.environ.get('CANVAS_BROWSER_OBJECT_CANDIDATE') == '1'
if object_candidate_fixture:
    control['object_extraction_calls'] = 0
storyboard_recovery_fixture = os.environ.get('CANVAS_BROWSER_STORYBOARD_RECOVERY') == '1'
if storyboard_recovery_fixture:
    control.update(storyboard_calls=0, storyboard_release=0, storyboard_fail_on=0, legacy_storyboard_disabled=False,
                   legacy_storyboard_attempts=0)
    control.update(storyboard_review_calls=0, storyboard_review_release=100, storyboard_review_fail_on=0,
                   storyboard_review_conflict_on=0)
    control.update(storyboard_repair_on=0, storyboard_repair_calls=0, storyboard_repair_release=False,
                   storyboard_recheck_calls=0, storyboard_recheck_release=False, saved_storyboard_check_calls=0)

if storyboard_planning_fixture:
    control.update(legacy_storyboard_disabled=True, storyboard_planning_drafts=0, storyboard_planning_models=[],
                   storyboard_planning_conflict=False, storyboard_planning_replans=0, storyboard_planning_soft_risk=False)


def planned_storyboard(args):
    """Controlled model output for one real ten-second action and natural cut."""
    first, second = '兄弟走到桌边站定。', '两人面对面交谈。'
    if 'approved_change' in args:
        control['storyboard_planning_replans'] += 1
        assert args['approved_change']['excerpts'] == [first, second]
        return {'shots': [{'id': identity, 'excerpt': text, 'estimated_seconds': 5}
                          for identity, text in zip(('entrance', 'dialogue'), (first, second), strict=True)]}
    if 'organization_inputs' in args:
        control['storyboard_planning_models'].append(args['production_capability']['model_id'])
        state = {'position': '桌边', 'facing': '彼此', 'held_objects': '无',
                 'motion': '停在原处', 'sound': '延续店内底噪'}
        return {'shots': [{'id': 'conversation', 'segments': [
            {'id': 'arrival', 'excerpt': first, 'seconds': 4 if control['storyboard_planning_conflict'] else 5,
             'ratio': '16:9', 'resolution': '720p',
             'mode': 'text_to_video', 'end_state': state},
            {'id': 'dialogue', 'excerpt': second, 'seconds': 6 if control['storyboard_planning_conflict'] else 5,
             'ratio': '16:9', 'resolution': '720p',
             'mode': 'first_frame', 'start_state': state, 'cut_reason': '站定后开始交谈'},
        ]}]}
    if 'storyboard_draft' in args:
        if control['storyboard_planning_soft_risk']:
            return {'issues': [{'kind': 'conflict', 'shot_ids': ['conversation'],
                'requirements': '镜头动势与拍摄空间存在冲突', 'suggestion': '保留可单独接受的视觉风险'}]}
        return {'issues': []}
    assert args['script_text'] == first + second
    control['storyboard_planning_drafts'] += 1
    return {'shots': [{'id': 'conversation', 'excerpt': args['script_text'], 'estimated_seconds': 10}]}


class ControlledModel:
    """Provider chunks remain blocked until the browser observes committed increments."""
    def __init__(self, **params):
        self.params = params

    def bind_tools(self, tools):
        self.tools = tools
        return self

    def invoke(self, messages, **options):
        """为场次准备和分镜浏览器旅程替换外部模型输出。"""
        if messages[-1].type == 'human' and messages[-1].content.startswith('{"candidate":') and '"prompts":' in messages[-1].content:
            control.setdefault('direction_calls', []).append([message.content for message in messages])
            payload = json.loads(messages[-1].content)
            resolved = '敲三声' in payload['candidate'] and len(payload['prompts']) == 2
            return AIMessage(content=json.dumps(dict(resolved=resolved, findings=[])))
        if messages[-1].type == 'human' and messages[-1].content.startswith('{"checks":'):
            control.setdefault('direction_calls', []).append([message.content for message in messages])
            if json.loads(messages[-1].content)['checks'].get('correction'):
                deadline = monotonic() + 40
                while control.get('report_mode') == 'hold-review' and monotonic() < deadline:
                    sleep(.03)
                if json.loads(messages[-1].content)['shots'][0]['sound'].endswith('汽笛尾声'):
                    return AIMessage(content=json.dumps(dict(findings=[], resolved=False, progress='汽笛尾声')))
                return AIMessage(content=json.dumps(dict(findings=[], resolved=True)))
            finding = dict(target='dawn', position=1, severity='risk', basis='清晨空厂', reason='未明确无人',
                           impact='可能出现人物', next_step='注明空镜')
            if control.get('report_mode') == 'missing-empty-shot':
                finding.update(severity='error', basis='工厂空无一人', impact='漏掉必须明确的空镜要求')
            return AIMessage(content=json.dumps(dict(findings=[finding])))
        detailing = messages[-1].type == 'human' and messages[-1].content.startswith('{"basis":') and '"positions":' in messages[-1].content
        if detailing or 'read_direction_scope' in control.get('classification_tools', []):
            usage = control.get('budget_usage')
            control.setdefault('direction_calls', []).append([message.content for message in messages])
            if detailing:
                batch = json.loads(messages[-1].content)
                if batch['positions'] == [2, 3]:
                    deadline = monotonic() + 40
                    while control.get('report_mode') == 'hold-draft' and monotonic() < deadline:
                        sleep(.03)
                    return AIMessage(content='{"shots":[', response_metadata={'finish_reason': 'length'})
                item = batch['basis']['scenes'][0]['items'][batch['positions'][0]-1]
                shot = dict(item_ids=[item['id']], picture='晨光下空厂' + item['text'], sound='远处一声汽笛',
                            intent='以声衬静', technique='固定全景留白', duration=4)
                return AIMessage(content=json.dumps(dict(shots=[shot])), response_metadata={'finish_reason': 'stop'})
            if messages[-1].type != 'tool':
                # 让公开场所修改或项目撤权先于 Worker 的工具查询落地。
                deadline = monotonic() + 40
                while control.get('report_mode') == 'hold-scope' and monotonic() < deadline:
                    sleep(.03)
                return AIMessage(content='', usage_metadata=usage, tool_calls=[dict(id='scope', name='read_direction_scope', args={})],
                                 response_metadata={'finish_reason': 'tool_calls'})
            scope = json.loads(messages[-1].content)
            if 'storyboard' in scope:
                if prompts := scope['storyboard'].get('prompt_review'):
                    first = prompts[0]['position']['position']['position_id']
                    if scope['storyboard'].get('inspection'):
                        return AIMessage(content=json.dumps(dict(text=prompts[0]['text'].replace('敲两声', '敲三声'),
                            codes=[r['code'] for r in prompts[0]['references']], check='补足次数')))
                    if len(prompts) == 1:
                        findings = [dict(position=first, layer='引用', location='图1', reference=1,
                                         category='设计冲突', evidence='背影来源与正面特写不符', impact='主体姿态错误')]
                    else:
                        cases = [('漏击', '敲两声', '规定三声', '节拍缺失'), ('提前转身', '两声就转身', '第三声后', '悬念提前揭开'),
                                 ('越界', '第八秒', '七秒结束', '动作被截断'), ('跨段重复', '转身', '下一段再转身', '动作重复'),
                                 ('承接跳变', '已在走廊', '下段尚未转身', '位置突变'), ('声音断裂', '声音中断', '第三声须落完', '声音被剪断')]
                        findings = [dict(position=first, layer='正文', location=name, evidence=word + ' · ' + basis,
                                         impact=impact, category='技术错误' if name == '越界' else '设计冲突')
                                    for name, word, basis, impact in cases if word in prompts[0]['text']]
                    return AIMessage(content=json.dumps(dict(findings=findings)))
                if writing := scope['storyboard'].get('writing'):
                    deadline = monotonic() + 40
                    while control.get('report_mode') == 'hold-writing' and monotonic() < deadline:
                        sleep(.03)
                    reply = dict(text='桌左青年，柔光', check='双人站位不变', codes=[r['code'] for r in writing['references']])
                    if writing['position'].get('start_seconds') == 7 and control.get('writing_faults'):
                        reply.update(control['writing_faults'].pop(0))
                    return AIMessage(content=json.dumps(reply))
                if scope['storyboard'].get('structure'):
                    if scope['storyboard']['structure']['action'] == 'merge':
                        first, second = scope['storyboard']['shots']
                        return AIMessage(content=json.dumps(dict(shot_id=first['id'], second=second['id'], reason='还原节奏')))
                    if scope['storyboard']['structure']['action'] == 'split':
                        key = scope['storyboard']['shots'][0]['id']
                        return AIMessage(content=json.dumps(dict(shot_id=key, seconds=1, reason='衔接留白')))
                    if scope['storyboard']['structure']['action'] == 'add':
                        key = scope['storyboard']['shots'][0]['id']
                        return AIMessage(content=json.dumps(dict(shot_id=key, picture='补空厂远景', seconds=1, reason='衔接留白')))
                    if scope['storyboard']['structure']['action'] == 'handoff':
                        key = scope['storyboard']['shots'][0]['id']
                        if scope['storyboard']['structure'].get('cut_ids'):
                            return AIMessage(content=json.dumps(dict(shot_id=key, ends=[7], reason='第三声后接续',
                                start_state='右手持伞', end_state='第三声已落，尚未转身')))
                        return AIMessage(content=json.dumps(dict(shot_id=key, ends=[7, 12], reason='第三声后接续')))
                    key = scope['storyboard']['shots'][1]['id']
                    source = next(iter(scope['storyboard']['cues'][key]))
                    return AIMessage(content=json.dumps(dict(shot_id=key, source=source, seconds=0.5, reason='切到窗边')))
                if scope['storyboard'].get('inspection', {}).get('correction'):
                    if scope['storyboard']['inspection'].get('retry') and '仅剩一次' not in messages[1].content:
                        return AIMessage(content=json.dumps(dict(append='汽笛尾声')))
                    return AIMessage(content=json.dumps(dict(append='汽笛渐弱')))
                if scope['storyboard'].get('inspection'):
                    return AIMessage(content=json.dumps(dict(findings=[])))
                if scope['storyboard'].get('arrange'):
                    order = [dict(item_ids=[item['id']], beat='鸣笛' if i == 0 else '灯',
                                  before=str(i), after=str(i + 1)) for i, item in enumerate(scope['scenes'][0]['items'])]
                    return AIMessage(content=json.dumps(dict(order=order)))
                item = scope['scenes'][0]['items'][0]
                shot = dict(item_ids=[item['id']], picture='晨光下空厂', sound='远处一声汽笛', intent='以声衬静',
                            technique=scope['storyboard']['design'].get('camera', {}).get('text', '静态空镜') + '留白', duration=4)
                return AIMessage(content=json.dumps(dict(shots=[shot]), ensure_ascii=False))
            if 'objects' in scope:
                proposals = [dict(name='木椅', reason='需要特写'), dict(name='花瓶', reason='易碎道具')]
                if scope['objects']['question'] == 'independent':
                    proposals.append(dict(name='眼镜', reason='不属于本条'))
                return AIMessage(content=json.dumps(dict(target=scope['target'], proposals=proposals), ensure_ascii=False))
            if 'problem' in scope:
                if '再查' in scope['suggestion']:
                    return AIMessage(content='', tool_calls=[dict(id='again', name='read_direction_scope', args={})],
                                     response_metadata={'finish_reason': 'tool_calls'})
                advice = dict(requires=[], item='pass', method='focus', evidence='沿桌后向窗边，眼镜保持镜脚朝右',
                              staging='保持桌边站位与先后顺序', director='保留交接节奏，允许偏离正面',
                              impact='放宽正面要求后可以看清镜脚', alternative='移动设备会增加费用',
                              recommendation='保持站位，等待递出时跟焦，避免改变剧情')
                camera = dict(status='candidate', target=scope['target'], excerpt=scope['scenes'][0]['items'][0]['text'],
                              text='从侧窗拍交接', coordination=dict(gaze='目光跟随眼镜', movement='沿桌后入画',
                                                              axis='桌边同框', visibility='绕开南窗设备'))
                if '升高' in scope['suggestion']:
                    camera['text'] = '升高镜头俯拍交接'
                    advice.update(method='raise', recommendation='改为从上方观察')
                if '提前揭示' in scope['suggestion']:
                    advice.update(requires=['reveal', 'cost'], impact='提前露脸会改变揭示时机，移动设备还需追加费用',
                                  recommendation='保留原处理，先核实是否允许提前揭示')
                    camera['text'] = '移动设备，正面露脸'
                return AIMessage(content=json.dumps(dict(review=advice, camera=camera), ensure_ascii=False))
            if 'parts' in scope:
                deadline = monotonic() + 40
                while control.get('report_mode') == 'hold-team' and monotonic() < deadline:
                    sleep(.03)
                proposals = {}
                for key, part in scope['parts'].items():
                    text = {'art': '东侧留空，晨光从院门穿入', 'camera': '固定全景，保留雾中高光', 'sound': '远处鸟鸣'}[key]
                    proposals[key] = dict(target=part['target'], excerpt=part['scenes'][0]['items'][0]['text'],
                                          text=text, status='candidate')
                    if key == 'sound':
                        proposals[key]['sound'] = dict(layers=text)
                return AIMessage(content=json.dumps(proposals, ensure_ascii=False), usage_metadata=usage)
            item = scope['scenes'][0]['items'][0]
            text = '贴近阿旧，保持环境静默。' if scope['target'] else '以眼镜交接引导视线，保持克制的环境声。'
            if scope.get('performance'):
                item = next(row for row in scope['scenes'][0]['items']
                            if any(person['id'] == scope['target'] for person in row['participants']))
                text = ('为掩饰拿走钥匙，先收住呼吸，沉默两拍再答，语气平稳。' if scope['target'] == 'voice'
                        else '想确认钥匙下落却误认对方是弟弟，听见否认仍未确信，目光移向桌面，仅此刻紧张手抖。')
            if scope.get('camera'):
                framing = '钥匙居下' if scope['requirements'].get('video_ratio') == '9:16' else '钥匙居右'
                text = f'中景从远端客观观察，透视收紧，{framing}，缓推转焦钥匙，压暗窗外高光，冷调保留灯下暖色，路径待核。'
            if scope.get('art'):
                text = '九十年代，灰砖旧厂。磨损的铁架边挂着湿工装，入口上方钨丝灯照着积水，钥匙独立备道具。待核实灯架高度。'
            mode = control.get('report_mode')
            status = mode if mode in ('blocked', 'unnecessary') else 'candidate'
            excerpt = '不属于该稿' if mode == 'wrong-excerpt' else item['text']
            if status != 'candidate':
                text = '表达要求冲突' if status == 'blocked' else '沿用既有要求'
            if status == 'blocked' and '提前露灯' in scope.get('suggestion', ''):
                text = '提前露灯与第八场先听开关声、避免提前露灯的决定冲突'
            candidate = dict(target=scope['target'], excerpt=excerpt, text=text, status=status)
            if scope.get('camera', {}).get('blocking') and scope['target'] == 'office':
                candidate.update(text='反向中景跟焦眼镜，保留桌边交接。',
                                 coordination=dict(gaze='桌左者视线由画右指向画左的镜脚，用手未定',
                                                   movement='桌右者沿桌后从画左入画向右靠近，不出画',
                                                   axis='连续绕桌越轴，以双人同框交代新方向，双方没有换位',
                                                   visibility='南窗设备遮挡，机位先侧移避开，再收紧构图'))
                if status == 'blocked':
                    candidate.pop('coordination')
                    candidate.update(text='限定南窗正面与设备遮挡冲突，无法看清递出眼镜',
                                     excluded=['raise', 'shift', 'crop'], attempts='试过抬高机位仍受挡，横移会偏离正面，缩紧构图会丢失交接')
                if mode == 'malformed':
                    candidate['coordination']['axis'] = ' '
            if scope.get('performance') and scope['target'] == 'voice' and status == 'candidate':
                candidate['alternatives'] = ['为保护同伙而隐瞒']
            if scope.get('blocking') and status == 'candidate':
                candidate.update(text='铃响后', blocking=dict(
                    trigger='铃响后', continuity='沿桌后向窗边，眼镜保持镜脚朝右', outcome='caught',
                    moves=[dict(participant='left', start='桌左', facing='朝右', focus='镜脚', path='原地伸手',
                                speed='慢', contact='递出', reaction='松指', end='留在桌左'),
                           dict(participant='right', start='桌右', facing='朝左', focus='眼镜', path='避开窗框沿桌后靠近',
                                speed='迟半拍', contact='接取', reaction='低头观察', end='窗边', needs_passage=True)]))
            if scope.get('editing') and status == 'candidate':
                coverage = '听筒细节、站台环境和阿青反应'
                candidate.update(text=coverage, editing=dict(coverage=coverage, transition='尾音桥接，停顿后切阿青反应'),
                                 story_change='提前揭示来电者身份？')
            if scope.get('sound') and status == 'candidate':
                candidate.update(text='听筒人声优先，远处列车声压低', sound=dict(
                    layers='听筒人声优先，远处列车声压低', delivery='急促，右侧电话音，字音清晰',
                    coverage='首段至省略号，铃声打断，次段续至句末，末字与列车声重叠',
                    audience='观众独听完整澄清', audible='阿青在隔音门外不可听', heard='阿青没听到',
                    understood='阿青未获澄清', believed='阿青原判断不变', implementation='后期混录'))
            if any(row.get('cue') for row in scope['scenes'][0]['items']) and status == 'candidate':
                if scope.get('sound'):
                    candidate.update(text='第三声拉近', sound=dict(layers='第三声拉近'))
                if scope.get('performance'):
                    candidate.update(text='第三声结束后停半秒再转身')
                if scope.get('editing'):
                    candidate.pop('story_change', None)
                    candidate.update(text='第三声切门内', editing=dict(coverage='第三声切门内'))
            if scope.get('camera', {}).get('reveal'):
                check = dict(conflict='清晰露脸或画面文字、字幕出现姓名违反本场禁令',
                             risk='玻璃反光、对白称呼与沙哑尾音可能泄露身份',
                             hint='服装袖章是导演允许的暗示', reference='正面照仅供体态，不构成冲突',
                             impact='压暗反射并收紧构图，称呼和声音辨识度仍需试听', requires=[])
                candidate.update(text='取肩后背影，压暗玻璃反射，遮挡正脸与姓名牌，保留袖章')
                if mode == 'change-reveal':
                    check.update(requires=['reveal', 'manual'], impact='提前露脸会推翻人工决定，让观众与守卫同时认出林渡')
                    candidate.update(text='正面特写，提前露脸')
                return AIMessage(content=json.dumps(dict(reveal=check, camera=candidate), ensure_ascii=False))
            if mode == 'partial-team':
                if scope.get('art'):
                    candidate.update(text='东侧留空，晨光从院门穿入')
                if scope.get('camera'):
                    candidate.update(excerpt='别场依据')
                if scope.get('sound'):
                    candidate = dict(target=scope['target'], excerpt=excerpt, status='blocked', text='衣料声缺少造型依据')
            if mode == 'hold-direction':
                deadline = monotonic() + 20
                while control.get('report_mode') == mode and monotonic() < deadline:
                    sleep(.03)
            if mode == 'options':
                candidate['alternatives'] = ['只拍灯丝，暂时不露人物。']
            return AIMessage(content=json.dumps(candidate, ensure_ascii=False), usage_metadata=usage)
        if (fixture := os.getenv("CANVAS_TEST_SOURCE_REVIEW")) and (
                not os.getenv('CANVAS_BROWSER_ANALYSIS')
                or messages[1].content.startswith(('## 原文剧本', '## 一致性检查结果'))
                or 'idea' in json.loads(messages[1].content)):
            prompt = messages[1].content
            control.setdefault("source_calls", []).append(prompt)
            if control["fail_next"]:
                raise ValueError("Controlled source recheck failure")
            key = "repair" if prompt.startswith("## 一致性检查结果") else "check"
            if prompt.startswith('{') and 'idea' in json.loads(prompt):
                key = 'idea'
            elif 'ScriptSimplificationResult' in messages[0].content:
                key = 'simplify'
            if (expected := os.getenv('CANVAS_BROWSER_EXPECT_SOURCE')) and key in ('check', 'repair'):
                assert f'## 原文剧本\n{expected}\n\n##' in prompt
                if key == 'repair':
                    selected = json.loads(prompt.split('\n', 1)[1].split('\n\n## 原文剧本')[0])['issues']
                    assert [item['excerpt'] for item in selected] == [
                        item['excerpt'] for item in json.loads(fixture)['check']['issues']]
            response = json.loads(fixture)[key]
            if key == 'check' and 'checked_lines' not in response:
                source = prompt.split('## 原文剧本\n', 1)[1].rsplit('\n\n## 补充解释', 1)[0]
                response['checked_lines'] = [i for i, line in enumerate(source.split('\n'), 1) if line.strip()]
            if key == 'idea' and 'variants' in response:
                response = {'candidate': response['variants'][json.loads(prompt)['suggestion']]}
            return AIMessage(content=json.dumps(response, ensure_ascii=False))
        if os.getenv('CANVAS_BROWSER_ANALYSIS'):
            # 联验同章已有方案时，分镜对象提取仍使用独立的受控对象响应。
            if control.get('organization_sources') and 'script_text' in json.loads(messages[1].content):
                return AIMessage(content=self._respond(messages, **options).content)
            control.setdefault('analysis_calls', []).append(messages[1].content)
            # 大纲与批次联验时，只对明确选中的两章使用批次样本，原章仍走完整的来源检查。
            batch_chapters = json.loads(os.getenv('CANVAS_BROWSER_BATCH_CHAPTERS') or '{}')
            if os.getenv('CANVAS_BROWSER_BATCH_REVIEW') and control.get('report_mode') in ('fail-correction', 'pass-correction'):
                payload = json.loads(messages[1].content)
                issue = dict(left=1, right=2, unit=1, excerpt='工程师林渡和律师付宁', reason='是否另有其人')
                if payload.get('review_questions') and ('散场' if batch_chapters else '见面') in messages[1].content:
                    reply = json.loads(batch_chapters.get('analysis') or os.environ['CANVAS_BROWSER_ANALYSIS'])
                    reply['identities'][0]['reason'] = '同名章初判' if batch_chapters else '见面章初判'
                    reply['recheck'] = [issue, dict(issue, right=4, excerpt='校长陈明',
                                                    reason='称谓取舍留给作者', creator_choice=True)]
                    return AIMessage(content=json.dumps(reply), response_metadata={'finish_reason': 'stop'})
                if payload.get('correction'):
                    finish = 'length' if control['report_mode'] == 'fail-correction' else 'stop'
                    return AIMessage(content=json.dumps(dict(comparisons=[dict(issue, basis='明确不同')])),
                                     response_metadata={'finish_reason': finish})
            if os.getenv('CANVAS_BROWSER_BATCH_REVIEW') and json.loads(messages[1].content).get('review_questions'):
                tools = [msg.content for msg in messages if msg.type == 'tool']
                hold = 'hold-batch-result' if tools else 'hold-batch-query'
                if control.get('report_mode') == 'batch-race':
                    key = ('散场' if '散场' in messages[1].content else '见面') + ('结果' if tools else '查证')
                    control.setdefault('batch_arrivals', []).append([key, tools])
                    deadline = monotonic() + 25
                    while key not in control['release_for']:
                        if monotonic() > deadline:
                            raise TimeoutError(key)
                        sleep(.01)
                if '见面' in messages[1].content and control.get('report_mode') == hold:
                    control['batch_waiting'] = hold
                    deadline = monotonic() + 25
                    while control.get('report_mode') == hold and monotonic() < deadline:
                        sleep(.03)
                    control['batch_waiting'] = None
                mode = os.getenv('CANVAS_BATCH_LIMIT')
                if mode == 'outage':
                    raise ConnectionError('受控服务不可用')
                if not tools or mode == 'single' and '散场' in messages[1].content:
                    return AIMessage(content='', tool_calls=[
                        dict(id='read-batch', name='identity_clues', args={'queries': [
                            dict(name='林渡', project=True), dict(name='林渡', project=True, chapter_indices=[97, 98])
                        ]})
                    ], response_metadata={'finish_reason': 'tool_calls'})
                control.setdefault('batch_tools', []).append(tools)
                reply = json.loads(batch_chapters.get('analysis') or os.environ['CANVAS_BROWSER_ANALYSIS'])
                if os.getenv('CANVAS_CHANGE_ROLE'):
                    reply['identities'][0]['roles'][0]['scope'] = '相遇后'
                if '大家叫他林工' in messages[1].content:
                    reply['identities'][0]['aliases'] = [dict(excerpt='林工', unit=1)]
                reply['identities'][0]['reason'] = '同名章新判断' if '散场' in messages[1].content else '见面章新判断'
                if control.get('report_mode') == 'batch-race' and len(control['release_for']) == 2:
                    reply['identities'][0]['reason'] += '，先行判定'
                return AIMessage(content=json.dumps(reply), response_metadata={'finish_reason': 'stop'},
                                 usage_metadata={'input_tokens': 30, 'output_tokens': 10, 'total_tokens': 40})
            revised = {}
            if expected := os.getenv('CANVAS_BROWSER_EXPECT_SOURCE'):
                # 只对实际收到约定正文或相同顺序的原文单元提供受控判断。
                payload = json.loads(messages[1].content)
                if revision := os.getenv('CANVAS_BROWSER_REVISION'):
                    candidate = json.loads(revision)
                    text = candidate['text']
                    if candidate.get('selection') and payload.get('raw_text') == candidate['selection']:
                        return AIMessage(content=json.dumps(dict(classifications=[
                            dict(category='剧情正文', excerpt=payload['raw_text'])
                        ])), response_metadata={'finish_reason': 'stop'})
                    if (payload.get('raw_text') == text
                            or ('raw_text' not in payload and [r['text'] for r in payload.get('units', [])]
                                == list(filter(None, text.splitlines())))
                            or ('questions' in payload and any(
                                text.startswith(row['excerpt'], row['start'])
                                and not expected.startswith(row['excerpt'], row['start'])
                                for row in payload.get('events', [])))):
                        expected = text
                        revised = {key: json.dumps(value, ensure_ascii=False)
                                   for key, value in candidate['edited'].items()}
                if 'raw_text' in payload:
                    if payload['raw_text'] != expected:
                        raise ValueError('Unexpected chapter text')
                elif 'questions' in payload and 'events' in payload:
                    # 大纲仅收到已采用的判断，以实收的事实原处核对同一章。
                    sources = [*payload['events'], *payload['relations']]
                    if not sources or any(not expected.startswith(row['excerpt'], row['start']) for row in sources):
                        raise ValueError('Unexpected outline sources')
                elif [row['text'] for row in payload.get('units', [])] != list(filter(None, expected.splitlines())):
                    units = payload.get('units', [])
                    if batch_chapters and len(units) == 1 and units[0]['text'] in batch_chapters['texts']:
                        return AIMessage(content=batch_chapters['analysis'], response_metadata={'finish_reason': 'stop'})
                    raise ValueError('Unexpected chapter units')
            if queries := revised.get('IDENTITY_CLUES'):
                if len(messages) == 2:
                    return AIMessage(content='', tool_calls=[dict(
                        id='lookup', name='identity_clues', args=dict(queries=json.loads(queries)))],
                        response_metadata={'finish_reason': 'tool_calls'})
                control['identity_feedback'] = json.loads(messages[-1].content)
            if os.getenv('CANVAS_BROWSER_ANALYSIS_GATE'):
                deadline = monotonic() + 40
                while not Path(os.environ['CANVAS_BROWSER_DATABASE']).with_suffix('.ready').exists():
                    if monotonic() >= deadline:
                        raise TimeoutError('analysis gate')
                    sleep(.03)
            if (fixture := os.getenv('CANVAS_BROWSER_REWRITE')) and 'rewrite' in json.loads(messages[1].content):
                suggestion = json.loads(messages[1].content)['suggestion']
                return AIMessage(content=json.dumps(json.loads(fixture)[suggestion]), response_metadata={'finish_reason': 'stop'})
            if (fixture := os.getenv('CANVAS_BROWSER_SEMANTIC')) and 'semantic' in json.loads(messages[1].content):
                mode = json.loads(messages[1].content)['semantic']
                return AIMessage(content=json.dumps(json.loads(fixture)[mode]), response_metadata={'finish_reason': 'stop'})
            if (novel := os.getenv('CANVAS_BROWSER_NOVEL')) and 'novel' in json.loads(messages[1].content):
                arrangement = json.loads(novel)[json.loads(messages[1].content)['raw_text']]
                return AIMessage(content=json.dumps(arrangement), response_metadata={'finish_reason': 'stop'})
            if conflicts := os.getenv('CANVAS_BROWSER_EXPLANATION_CONFLICTS'):
                payload = json.loads(messages[1].content)
                questions = [json.loads(conflicts)[note['text']] for note in payload['explanations']]
                reply = dict(json.loads(os.environ['CANVAS_BROWSER_ANALYSIS']), questions=questions)
                return AIMessage(content=json.dumps(reply, ensure_ascii=False), response_metadata={'finish_reason': 'stop'})
            if os.getenv('CANVAS_BROWSER_ANALYSIS_TIMEOUT') and len(control['analysis_calls']) == 1:
                from httpx import ReadTimeout
                raise ReadTimeout('controlled analysis timeout')
            if (fixture := revised.get('CLASSIFICATIONS') or os.getenv('CANVAS_BROWSER_CLASSIFICATIONS')) and 'structure' in json.loads(messages[1].content):
                return AIMessage(content=fixture, response_metadata={'finish_reason': 'stop'})
            if fixture := revised.get('FACTS') or os.getenv('CANVAS_BROWSER_FACTS'):
                payload = json.loads(messages[1].content)
                if 'questions' in payload and 'events' in payload and os.getenv('CANVAS_BROWSER_OUTLINE'):
                    reply = revised.get('OUTLINE') or os.environ['CANVAS_BROWSER_OUTLINE']
                    if updates := os.getenv('CANVAS_BROWSER_OUTLINE_UPDATES'):
                        index = control.get('outline_calls', 0)
                        control['outline_calls'] = index + 1
                        if index:
                            reply = json.dumps(json.loads(updates)[index - 1], ensure_ascii=False)
                    return AIMessage(content=reply, response_metadata={'finish_reason': 'stop'})
                if 'review_objects' in payload:
                    review = json.loads(os.getenv('CANVAS_BROWSER_OWNER_REVIEW', '{"findings":[]}'))
                    if payload.get('review_gap') == '补查交接经手者':
                        review = json.loads(os.getenv('CANVAS_BROWSER_OWNER_SUPPLEMENT', '{"findings":[]}'))
                    for finding in review['findings']:
                        for key in ('source', 'target'):
                            finding['claim'][key] = payload['identities'][finding['claim'][key]]['id']
                    return AIMessage(content=json.dumps(review), response_metadata={'finish_reason': 'stop'})
                if 'source_mentions' in payload:
                    if (queries := os.getenv('CANVAS_BROWSER_FACT_SEARCHES')) and len(messages) == 2:
                        return AIMessage(content='', tool_calls=[
                            dict(id=f'lookup-{i}', name='search_source', args=args)
                            for i, args in enumerate(json.loads(queries))
                        ], response_metadata={'finish_reason': 'tool_calls'})
                    if control.get('facts_sent'):
                        fixture = os.getenv('CANVAS_BROWSER_RECHECK_FACTS', fixture)
                    if (payload.get('fact_target') or {}).get('mode') == 'update':
                        fixture = os.getenv('CANVAS_BROWSER_UPDATED_FACTS', fixture)
                    control['facts_sent'] = True
                    facts = json.loads(fixture)
                    ids = [row['id'] for row in payload['identities']]
                    for row in facts.get('waits', []):
                        if clue := row.get('clue'):
                            clue['candidates'] = [ids[index] for index in clue.get('candidates', [])]
                    for row in facts.get('relations', []):
                        for key in ('source', 'target'):
                            row[key] = ids[row[key]]
                    for event in facts.get('events', []):
                        for participant in event['participants']:
                            participant['identity_id'] = ids[participant['identity_id']]
                    return AIMessage(content=json.dumps(facts), response_metadata={'finish_reason': 'stop'})
            if fixture := revised.get('REFERENCES') or os.getenv('CANVAS_BROWSER_REFERENCES'):
                payload = json.loads(messages[1].content)
                if 'references' in payload:
                    if control.get('facts_sent'):
                        fixture = os.getenv('CANVAS_BROWSER_RECHECK_REFERENCES', fixture)
                    refs = json.loads(fixture)
                    for ref in refs:
                        if 'role_index' in ref:
                            owner = payload['identities'][ref['targets'][0]]
                            ref['role_id'] = owner['roles'][ref.pop('role_index')]['id']
                        for key in ('targets', 'candidates'):
                            if key in ref:
                                ref[key] = [payload['identities'][i]['id'] for i in ref[key]]
                    mentions = json.loads(os.getenv('CANVAS_BROWSER_MENTIONS', '[]'))
                    for item in mentions:
                        for candidate in item.get('candidates', []):
                            candidate['target'] = payload['identities'][candidate['target']]['id']
                    return AIMessage(content=json.dumps(dict(references=refs, mentions=mentions)), response_metadata={'finish_reason': 'stop'})
            if revised.get('TRUNCATE_IDENTITY_ONCE') == 'true' and not control.get('identity_truncated'):
                control['identity_truncated'] = True
                return AIMessage(content='{"identities":[', response_metadata={'finish_reason': 'length'})
            return AIMessage(content=revised.get('ANALYSIS') or os.environ['CANVAS_BROWSER_ANALYSIS'],
                             response_metadata={'finish_reason': 'stop'})
        if os.getenv('CANVAS_TEST_MEASURE_TEXT') != '1':
            return self._respond(messages, **options)
        # 只保留文本字节数用于估算，模型未报告的用量不能当作实际 Token 消耗。
        sizes = {'input_bytes': sum(len(message.content.encode()) for message in messages)}
        if control.get('sample_analysis') or control.get('sample_text'):
            args = json.loads(messages[1].content)
            if 'raw_text' in args:
                if not control.get('revised_sample') or 'sample_text' not in control:
                    control['sample_text'] = args['raw_text']
            # 多组样本各自统计全文，复杂改稿同时保留改前、改后两版。
            sources = {control['sample_text'], control.get('revised_sample')} - {None}
            sizes.update(full_text=sum(message.content.count(json.dumps(source, ensure_ascii=escaped)[1:-1])
                                       for message in messages for source in sources for escaped in (True, False)),
                         tool_bytes=sum(len(m.content.encode()) for m in messages if m.type == 'tool'),
                         script_chars=len(args.get('script_text', '')))
        control.setdefault('text_sizes', []).append(sizes)
        response = self._respond(messages, **options)
        sizes['output_bytes'] = len(response.content.encode())
        return response

    def _respond(self, messages, **options):
        from tests.directing.storyboard_prompt_fixture import video_prompt_response
        if control.get('inspect_budget'):
            control.setdefault('budget_output_caps', []).append(options.get('max_tokens'))
            control.setdefault('budget_calls', []).append(messages[0].content.split('任务预算：')[-1].splitlines()[0])
        control['model_invocations'] = control.get('model_invocations', 0) + 1
        control.setdefault('model_names', []).append(self.params.get('model'))
        if response := video_prompt_response(messages):
            control.setdefault('note_prompts', []).append(json.loads(messages[1].content))
            unit = json.loads(messages[1].content)['prompt_unit']
            intent = unit.get('shot_intent', {})
            if intent.get('narrative_role', {}).get('text') == '固定机位':
                content = json.loads(response.content)
                content['segments'][0]['text'] = '固定机位，后门的阿同等待。'
                return SimpleNamespace(content=json.dumps(content, ensure_ascii=False))
            if unit.get('excerpt'):
                content = json.loads(response.content)
                content['segments'][0]['text'] = unit['excerpt']
                return SimpleNamespace(content=json.dumps(content, ensure_ascii=False))
            return response
        if storyboard_planning_fixture:
            return SimpleNamespace(content=json.dumps(planned_storyboard(json.loads(messages[1].content)), ensure_ascii=False))
        if os.environ.get('CANVAS_BROWSER_SCENE_OBJECTS') != '1':
            raise AssertionError('Unexpected direct text request')
        args = json.loads(messages[1].content)
        if '你负责整章原文分析' in messages[0].content:
            if control.get('sample_analysis'):
                return AIMessage(content=json.dumps(control['sample_analysis'], ensure_ascii=False))
            control.setdefault('division_readings', []).append(args['raw_text'])
            return AIMessage(content=json.dumps(dict(classifications=[
                dict(excerpt=args['raw_text'], category='剧情正文')])))
        if (division := control.get('sample_division')) or control.get('sample_analysis'):
            if division and ('division_baseline' in args or 'selected_notes' in args):
                if 'local' in division:
                    if args['script_text'] == '第2场 门口。':
                        return SimpleNamespace(content=json.dumps(division['local']))
                    division = {key: value for key, value in division.items() if key != 'local'}
                return SimpleNamespace(content=json.dumps(division))
            script = args.get('script_text', '').strip()
            if 'existing_assets' in args:
                control.setdefault('note_objects', []).append(args)
                source = control['organization_sources'][script]
                if isinstance(source, dict):
                    output = {'objects': source['repair']} if 'repair_objects' in args else {k: source[k] for k in ('objects', 'issues')}
                    return SimpleNamespace(content=json.dumps(output))
                return SimpleNamespace(content=json.dumps({'objects': source}))
            if 'mode' in args and script and 'storyboard_draft' not in args and 'organization_inputs' not in args:
                import re
                control.setdefault('group_designs', []).append(args)
                cuts = [m.start() for m in re.finditer(r'镜 1-0[1-5]-0[2-4]', script)]
                aliases = {'持炮队员': '一名队员', '调试大屏': '大屏'}
                shots = [{'id': f's{i}', 'excerpt': script[a:b].strip(), 'estimated_seconds': 5,
                          'object_ids': [obj['id'] for obj in args['objects'] if obj['name'] != '阿旧'
                                         and aliases.get(obj['name'], obj['name']) in script[a:b]]}
                         for i, (a, b) in enumerate(zip([0, *cuts], [*cuts, len(script)]))]
                if args.get('original_shots'):
                    for shot, source in zip(shots, args['original_shots']):
                        shot['excerpt'] = source
                if '镜 1-01-01' in script:
                    shots[0]['estimated_seconds'] = 13
                ending = next((line for line in reversed(script.splitlines()) if line.startswith('△')), None)
                if ending:
                    shots[-1]['visible_result'] = {'state': 'fact', 'excerpt': ending, 'text': ending}
                return SimpleNamespace(content=json.dumps({'shots': shots}, ensure_ascii=False))
        if os.getenv('CANVAS_TEST_SCALE'):
            with scale_lock:
                control['format_repairs'] += int(len(messages) > 2 and messages[-1].type != 'tool')
            if 'existing_assets' in args:
                with scale_lock:
                    control['extraction_active'] += 1
                    control['extraction_peak'] = max(control['extraction_active'], control['extraction_peak'])
                sleep(.08)
                with scale_lock:
                    control['extraction_active'] -= 1
        if args.get('script_text', '').startswith('夜幕降临，领奖人') and 'division_baseline' in args:
            scenes = [{'title': title, 'excerpt': text, 'purpose': '领奖人手持同一座金色奖杯'}
                      for title, text in zip(('离馆', '归家'), control['organization_sources'])]
            return SimpleNamespace(content=json.dumps({'scenes': scenes}))
        if args.get('script_text', '').startswith('甲组。怪手从屏幕探出。') and 'existing_assets' in args:
            prior = args.get('prior_members', [])
            hand = next((o for o in prior if o['excerpt'] == '怪手从屏幕探出。'), None)
            match = {'previous_id': hand['id'], 'previous_quote': '从屏幕探出',
                     'current_quote': '随即拉拽林渡', 'continuity': 'action'} if hand else {}
            return SimpleNamespace(content=json.dumps({'objects': [
                {'kind': 'character', 'name': '怪手', 'excerpt': '那只手随即拉拽林渡。', 'description': '拉拽林渡', **match},
                {'kind': 'character', 'name': '保安', 'excerpt': '远处保安惊叫。'},
                {'kind': 'character', 'name': '女经理', 'excerpt': '女经理走近。', 'local_group': 'manager'},
                {'kind': 'character', 'name': '女经理', 'excerpt': '接着女经理递出手机。', 'local_group': 'manager'},
            ]}))
        if args.get('script_text') in ('甲组。开机。', '乙组。关机。') and 'existing_assets' in args:
            control.setdefault('clue_inputs', []).append(args)
            return SimpleNamespace(content=json.dumps({'objects': [
                dict(kind='prop', name='终端', excerpt=args['script_text'], description='工位终端')]}))
        if 'chapter_scenes' in args:
            control.setdefault('clue_calls', []).append(args)
            if control.get('fail_clues'):
                raise RuntimeError('controlled analysis failure')
            clues = []
            if args['chapter_scenes'][0]['text'] == '台边摆着一把旧椅子。':
                clues = [{'summary': '后场举椅，需要保留旧椅子', 'evidence': [
                    {'scene_id': 'a', 'excerpt': '旧椅子'}, {'scene_id': 'b', 'excerpt': '举起旧椅子'}]}]
            return SimpleNamespace(content=json.dumps({'clues': clues}))
        if 'existing_assets' in args and args.get('script_text') in ('台边摆着一把旧椅子。', '他举起旧椅子。', '窗外天亮。'):
            control.setdefault('clue_inputs', []).append(args)
            objects = []
            if args.get('chapter_clues'):
                objects.append({'kind': 'prop', 'name': '旧椅子', 'excerpt': '旧椅子', 'description': '木椅'})
            return SimpleNamespace(content=json.dumps({'objects': objects}))
        if 'organization_repair' in args:
            data = args['organization_repair']
            if control.get('report_mode') in ('bridge', 'bridge-fix'):
                link = data['rejected_links'][0]
                if messages[-1].type != 'tool':
                    control.setdefault('repairs', []).append(data)
                    scene = next(item['scene'] for item in data['members'] if item['id'] == link['missing'][0])
                    return AIMessage(content='', tool_calls=[dict(id='bridge', name='read_organization_scene',
                                                                  args={'scene': scene})])
                lookup = json.loads(messages[-1].content)
                control.setdefault('organization_evidence', []).append(lookup)
                quote = '异怪举起椅子，前景的工程师抬头' if control['report_mode'] == 'bridge-fix' else '他撑地的手一滑。'
                return AIMessage(content=json.dumps({'groups': [dict(
                    members=[link['left'], link['right']], evidence='举椅到落椅，工程师在林渡前方',
                    links=[dict(left=link['left'], right=link['right'], basis='action',
                                left_quote=quote, right_quote=link['right_quote'])])]}))
            if control.get('report_mode') == 'fail-repair':
                raise RuntimeError('controlled repair failure')
            if messages[-1].type == 'tool':
                control.setdefault('organization_evidence', []).append(json.loads(messages[-1].content))
            else:
                control.setdefault('repairs', []).append(data)
                if control.get('report_mode') == 'exhaust-tools':
                    return AIMessage(content='', tool_calls=[
                        dict(id=f'lookup-{i}', name='read_organization_scene', args={'scene': scene})
                        for i, scene in enumerate(data['scenes'][:17])])
                deadline = monotonic() + (315 if os.getenv('CANVAS_TEST_REPAIR_TIMEOUT') else 45)
                while control.get('report_mode') == 'hold-repair' and monotonic() < deadline:
                    sleep(.03)
                if control.get('report_mode') == 'repair':
                    control['repair_tools'] = [tool['function']['name'] for tool in getattr(self, 'tools', [])]
                    return AIMessage(content='', tool_calls=[dict(id='lookup', name='read_organization_scene',
                        args={'scene': next(m['scene'] for m in data['members'] if m['id'] == data['issues'][0]['id'])})])
            if control.get('report_mode') == 'repair':
                issue = data['issues'][0]
                if issue['reason'] == 'invalid_evidence':
                    left, right = issue['related'][0], issue['id']
                    body = json.dumps({'groups': [dict(members=[left, right], evidence='调试',
                        links=[dict(left=left, right=right, basis='action', left_quote='负责调试设备', right_quote='负责调试设备')])]})
                    return AIMessage(content=f'```json\n{body}\n```')
                return AIMessage(content=json.dumps({'groups': [], 'decisions': [dict(
                    member=issue['id'], outcome='ambiguity', evidence='无可靠身份线索')]}))
            return AIMessage(content='{"groups":[]}')
        if 'organization_members' in args:
            control.setdefault('organization_calls', []).append(args)
            if control.get('fail_props') == 'timeout' and len(control['organization_calls']) == 2:
                from httpx import ReadTimeout
                sleep(1.1)
                raise ReadTimeout('controlled timeout')
            if control.get('fail_props') is True and all(row['kind'] == 'prop' for row in args['organization_members']):
                raise RuntimeError('controlled prop failure')
            if os.getenv('CANVAS_TEST_LEGACY_COPY') or control.get('report_mode') == 'complex':
                groups = []
                names = ('异怪', '工程师', '旧椅子') if control.get('report_mode') == 'complex' else ('林渡', '工程师', '怪手', '异怪')
                for name in names:
                    rows = [item for item in args['organization_members'] if item['name'] == name]
                    if len(rows) < 2:
                        continue
                    groups.append(dict(members=[item['id'] for item in rows], evidence='连续出场', formal_name=name,
                        links=[dict(left=rows[0]['id'], right=item['id'], left_quote=rows[0]['excerpt'],
                                    right_quote=item['excerpt'],
                                    basis='duplicate' if rows[0]['scene'] == item['scene'] else 'action')
                               for item in rows[1:]]))
                return SimpleNamespace(content=json.dumps({'groups': groups}))
            if control.get('sample_division') or control.get('sample_analysis'):
                rows = args['organization_members']
                aliases = {'怪手': '异怪', '屏幕里的手': '异怪', '椅子': '旧椅子', '屏幕': '调试大屏'}
                groups, decisions = [], []
                for name in dict.fromkeys(aliases.get(row['name'], row['name']) for row in rows):
                    members = [row for row in rows if aliases.get(row['name'], row['name']) == name]
                    if len(members) == 1:
                        decisions.append(dict(member=members[0]['id'], outcome='independent', evidence='独立制作对象'))
                        continue
                    groups.append(dict(members=[m['id'] for m in members], formal_name=name,
                        evidence='同一工位连续行动', links=[dict(left=a['id'], right=b['id'], basis='action',
                            left_quote=a['excerpt'], right_quote=b['excerpt']) for a, b in zip(members, members[1:])]))
                return SimpleNamespace(content=json.dumps({'groups': groups, 'decisions': decisions}, ensure_ascii=False))
            if control.get('report_mode') == 'timeout' and len(control['organization_calls']) == 2:
                deadline = monotonic() + 315
                while control.get('report_mode') == 'timeout' and monotonic() < deadline:
                    sleep(.25)
            deadline = monotonic() + 45
            while control.get('hold_organization') and monotonic() < deadline:
                sleep(.03)
            if control.get('fail_organization'):
                raise RuntimeError('controlled organization failure')
            if not control.get('organization_sources'):
                return SimpleNamespace(content='{"groups":[]}')
            if control.get('report_mode') == 'posts':
                left, right, *rest = args['organization_members']
                link = dict(left=left['id'], right=right['id'], basis='continuity',
                            left_quote=left['excerpt'], right_quote=right['excerpt'])
                group = dict(members=[left['id'], right['id']], evidence='门岗交接', links=[link])
                if rest:
                    group.update(split_members=[right['id']], evidence='两位保安同时出现，应拆分',
                                 counter_scene=rest[0]['scene'], counter_quote=rest[0]['excerpt'])
                return SimpleNamespace(content=json.dumps({'groups': [group], 'decisions': [
                    dict(member=row['id'], outcome='independent', evidence='集体镜头') for row in rest]}))
            if control.get('report_mode') == 'workshop':
                left, right = args['organization_members']
                link = dict(left=left['id'], right=right['id'], basis='related',
                            left_quote=left['excerpt'], right_quote=right['excerpt'])
                return SimpleNamespace(content=json.dumps({'groups': [
                    dict(members=[left['id'], right['id']], evidence='A机位于流水线车间，各自需要制作', links=[link])]}))
            if control.get('report_mode') == 'with-detail':
                owner, other = [item for item in args['organization_members'] if item['name'] == '工程师']
                detail = next((item for item in args['organization_members'] if item['name'] == '手表'), None)
                return SimpleNamespace(content=json.dumps({'groups': [
                    dict(members=[owner['id'], item['id']], evidence='终端', links=[
                        dict(left=owner['id'], right=item['id'], basis=basis,
                             left_quote=owner['excerpt'], right_quote=item['excerpt'])])
                    for item, basis in [(detail, 'detail'), (other, 'action')] if item]}))
            if control.get('report_mode') == 'machine':
                left, right = args['organization_members']
                link = dict(left=left['id'], right=right['id'], basis='continuity',
                            left_quote=left['excerpt'], right_quote=right['excerpt'])
                return SimpleNamespace(content=json.dumps({'groups': [
                    dict(members=[left['id'], right['id']], corrected_kind='prop', evidence='同一传送带停转又重启', links=[link])]}))
            if control.get('report_mode') in ('screens-first', 'screens'):
                groups = []
                for name, evidence, description in [('大屏', 'A17机房', ''), ('小张', '工号6754', '短发；维修服'), ('小王', '工号8832', '短发')]:
                    rows = [item for item in args['organization_members'] if item['name'] == name]
                    if rows:
                        groups.append(dict(members=[item['id'] for item in rows], evidence=evidence, description=description,
                                           temporary_members=[item['id'] for item in rows if control['report_mode'] == 'screens' and item['label'] and item['label'] != '破裂']))
                return SimpleNamespace(content=json.dumps({'groups': groups}))
            if control.get('report_mode') == 'detail':
                owner, detail = args['organization_members']
                link = dict(left=owner['id'], right=detail['id'], basis='detail',
                            left_quote=owner['excerpt'], right_quote=detail['excerpt'])
                return SimpleNamespace(content=json.dumps({'groups': [
                    dict(members=[owner['id'], detail['id']], evidence='环境照明', links=[link])]}))
            if control.get('report_mode') in ('duplicates', 'automatic_duplicates'):
                automatic = control.get('report_mode') == 'automatic_duplicates'
                rows = args['organization_members']
                groups = []
                for scene in (('d',) if automatic else ('a', 'c')):
                    pair = [item for item in rows if item['scene'] == scene]
                    if len(pair) != 2:
                        continue
                    first, second = pair
                    selected = [first, second]
                    links = [dict(left=first['id'], right=second['id'], basis='duplicate',
                                  left_quote=first['excerpt'], right_quote=second['excerpt'])]
                    target = 'e' if automatic else 'b'
                    if scene != 'c' and (other := next((item for item in rows if item['scene'] == target), None)):
                        selected.append(other)
                        links.append(dict(left=second['id'], right=other['id'], basis='action',
                                          left_quote=second['excerpt'], right_quote=other['excerpt']))
                    groups.append(dict(members=[item['id'] for item in selected], evidence='动作延续', links=links))
                return SimpleNamespace(content=json.dumps({'groups': groups}))
            if control.get('report_mode') == 'numbered':
                groups = []
                for number in range(18):
                    text = f'第{number:02d}号旅客拿起旅行箱。'
                    keys = [item['id'] for item in args['organization_members'] if item['excerpt'] == text]
                    if not keys:
                        continue
                    groups.append({'members': keys, 'evidence': text})
                return SimpleNamespace(content=json.dumps({'groups': groups}))
            if control.get('report_mode') in ('bridge', 'bridge-fix'):
                rows = sorted(args['organization_members'], key=lambda item: item['scene'])
                return SimpleNamespace(content=json.dumps({'groups': [dict(
                    members=[item['id'] for item in rows], evidence='举椅到落椅，工程师在林渡前方',
                    links=[dict(left=a['id'], right=b['id'], basis='action',
                                left_quote='他撑地的手一滑' if a['scene'] == 'c' else a['excerpt'],
                                right_quote='椅子落向工程师' if b['scene'] == 'd' else (
                                    '他撑地的手一滑' if b['excerpt'] == '他' else b['excerpt'])) for a, b in zip(rows, rows[1:])])]}))
            if control.get('report_mode') in ('engineers', 'repair'):
                rows = args['organization_members']
                if control['report_mode'] == 'repair':
                    rows = rows[:4]
                return SimpleNamespace(content=json.dumps({'groups': [dict(
                    members=[item['id'] for item in rows], evidence='同一位工程师调试设备',
                    links=[dict(left=rows[0]['id'], right=item['id'], basis='action',
                                left_quote='负责调试设备', right_quote=(
                                    {'b': '工程师核查终端。', 'd': '助理工程师核查终端。'}.get(item['scene'], '负责调试设备')
                                    if control['report_mode'] == 'engineers' else
                                    '不存在的动作' if item['scene'] == 'd' else '负责调试设备'))
                           for item in rows[1:]])]}))
            if control.get('report_mode') in ('pairs', 'more-pairs'):
                groups = []
                details = ['左眉有疤', '手持金色奖杯']
                if control['report_mode'] == 'more-pairs':
                    details.append('戴红帽手捧蓝花')
                for evidence in details:
                    keys = [item['id'] for item in args['organization_members'] if evidence in item['excerpt']]
                    if len(keys) >= 2:
                        groups.append({'members': keys, 'evidence': evidence})
                if os.getenv('CANVAS_TEST_SCALE'):
                    linked = {key for group in groups for key in group['members']}
                    return SimpleNamespace(content=json.dumps({'groups': groups, 'decisions': [
                        dict(member=item['id'], outcome='independent', evidence='各有独立的旅客编号')
                        for item in args['organization_members'] if item['id'] not in linked]}))
                return SimpleNamespace(content=json.dumps({'groups': groups}))
            if control.get('report_mode') == 'malformed' and len(messages) == 2:
                return AIMessage(content='{"groups":42}')
            if control.get('report_mode') == 'malformed':
                return AIMessage(content='{"groups":[]}')
            if control.get('budget_usage'):
                return AIMessage(content='{"groups":[]}', usage_metadata=control['budget_usage'])
            if control.get('report_mode') == 'single-group':
                keys = [item['id'] for item in args['organization_members'] if item['name'] in ('北客', '东客')]
                return SimpleNamespace(content=json.dumps({'groups': [{'members': keys, 'evidence': '交接包裹'}]}))
            if control.get('report_mode') == 'coverage':
                rows = args['organization_members']
                return SimpleNamespace(content=json.dumps({'groups': [], 'decisions': [
                    dict(member=rows[0]['id'], outcome='independent', evidence='北客只在此场出现'),
                    dict(member=rows[1]['id'], outcome='ambiguity', evidence='银章也可能是制服配饰'),
                ]}))
            if control.get('report_mode') == 'exhaust-tools':
                return AIMessage(content=json.dumps({'groups': [], 'decisions': [
                    dict(member=item['id'], outcome='independent', evidence='各有独立的旅客编号')
                    for item in args['organization_members'][:-1]]}))
            if control.get('report_mode') in ('empty', 'timeout') or os.getenv('CANVAS_TEST_OPERATION') == 'tools':
                return SimpleNamespace(content='{"groups":[]}')
            if control.get('report_mode') == 'reject':
                keys = [item['id'] for item in args['organization_members']]
                return SimpleNamespace(content=json.dumps({'groups': [{'members': keys, 'evidence': '不在原文里'}]}))
            if any(obj['name'] == '江工' for obj in args['organization_members']):
                rows = [obj for obj in args['organization_members'] if obj['name'] != '工程师']
                chains = [rows] if len(rows) == 5 else [rows[:2], rows[2:]]
                if control.get('report_mode') in ('continuous', 'overlap') and len(rows) == 5:
                    chains = [rows[:3], rows[2:]]
                return SimpleNamespace(content=json.dumps({'groups': [
                    {'members': [obj['id'] for obj in chain], 'formal_name': '江远' if len(chain) == 5 else None,
                     'evidence': '拎箱到一号线后取出仪表并转到二号线调试',
                     'links': [{'left': a['id'], 'right': b['id'], 'basis': 'action',
                                'left_quote': a['excerpt'], 'right_quote': b['excerpt']} for a, b in zip(chain, chain[1:])]}
                    for chain in chains]}))
            if any(obj['name'] == '桥客' for obj in args['organization_members']):
                by_name = {o['name']: o['id'] for o in args['organization_members']}
                chain = ['北客', '东客', '桥客', '南客', '西客']
                return SimpleNamespace(content=json.dumps({'groups': [
                    {'members': [by_name[name] for name in chain], 'evidence': '同一运送任务',
                     'links': [{'left': by_name[a], 'right': by_name[b], 'basis': 'action',
                                'left_quote': a + '交接', 'right_quote': b + '交接'}
                               for a, b in zip(chain, chain[1:])]},
                    {'members': [by_name[name] for name in ('学徒', '小工', '工人')], 'evidence': '同一枚银章'},
                    {'members': [by_name[name] for name in ('老张', '张师傅')], 'evidence': '左手金表'},
                ]}))
            if any(obj['name'] == '快递员' for obj in args['organization_members']):
                actors = [o for o in args['organization_members'] if o['name'] != '保安']
                guards = [o['id'] for o in args['organization_members'] if o['name'] == '保安']
                return SimpleNamespace(content=json.dumps({'groups': [
                    {'members': [o['id'] for o in actors], 'formal_name': '沈星',
                     'evidence': '穿过侧门后继续同一投递动作',
                     'links': [{'left': actors[0]['id'], 'right': actors[1]['id'], 'basis': 'action',
                                'left_quote': '提箱钻入侧门', 'right_quote': '从门内出来递出包裹'}]},
                    {'members': guards, 'evidence': '保安'},
                ]}))
            if any(obj['name'] == '丙客' for obj in args['organization_members']):
                members = args['organization_members']
                guests = [item['id'] for item in members if item['name'].endswith('客')]
                doctor = [item['id'] for item in members if item['name'] in ('林渡', '林医生')]
                pupils = [item['id'] for item in members if '明' in item['name']]
                groups = [{'members': guests, 'evidence': '左眉有疤'}, {'members': pupils, 'evidence': '手持金色奖杯'}]
                if len(doctor) == 2:
                    groups.append({'members': doctor, 'evidence': 'X8192', 'formal_name': '林渡'})
                return SimpleNamespace(content=json.dumps({'groups': groups}))
            incremental = any(obj['name'] == '小林' for obj in args['organization_members'])
            pair = ('林医生', '小林' if incremental else '林渡')
            people = [obj for obj in args['organization_members'] if obj['name'] in pair]
            assert len(people) == (2 if incremental else 3 + sum(obj.get('label') == '老年' for obj in people))
            return SimpleNamespace(content=json.dumps({'groups': [{
                'members': [item['id'] for item in people], 'formal_name': '林渡',
                'evidence': '小林就是林医生' if incremental else '林医生就是林渡',
                'description': '微笑着挥手' if incremental else '左眉有疤',
            }]}))
        if (args.get('script_text', '').startswith('带走终端。') and 'division_baseline' in args
                or args.get('selected_notes', [{}])[0].get('excerpt') == '终端留在工位。'):
            result = {'shooting_notes': [
                {'text': '终端留在工位', 'source_numbers': [1], 'scene_numbers': [1], 'kind': 'conflict',
                 'conflict_excerpt': '带走终端'},
                {'text': '末镜黑屏', 'source_numbers': [2], 'scene_numbers': 'chapter', 'kind': 'handoff'},
                {'text': '下集阿旧出场', 'source_numbers': [2], 'scene_numbers': 'chapter', 'kind': 'explicit'},
                {'text': '桌布待定', 'source_numbers': [3], 'scene_numbers': 'chapter', 'kind': 'explicit'},
            ]}
            if 'division_baseline' in args:
                result.update(scenes=[{'title': title, 'excerpt': text, 'purpose': '工位操作'}
                                      for title, text in [('离开', '带走终端。'), ('结束', '关机。')]],
                              source_notes=[{'excerpt': text, 'category': category} for category, text in [
                                  ('continuity', '终端留在工位。'), ('cross_episode', '末镜黑屏。下集阿旧出场。'),
                                  ('pending', '桌布待定。')]])
            else:
                assert '带走终端' in str(args['scene_evidence'])
            return SimpleNamespace(content=json.dumps(result, ensure_ascii=False))
        if 'selected_notes' in args:
            calls = control.setdefault('note_extractions', [])
            calls.append(args)
            if len(calls) == 1:
                raise RuntimeError('controlled note extraction failure')
            return SimpleNamespace(content=json.dumps({'shooting_notes': [
                {'text': '终端不动', 'source_numbers': [1], 'scene_numbers': [1], 'kind': 'explicit'},
                {'text': '仰拍工位', 'source_numbers': [1], 'scene_numbers': [1], 'kind': 'suggestion'},
            ]}, ensure_ascii=False))
        if args.get('script_text') == '甲组。开机。乙组。关机。甲组。待机。' and 'division_baseline' in args:
            return SimpleNamespace(content=json.dumps({'scenes': [
                {'title': title, 'excerpt': text, 'purpose': '工位操作'} for title, text in [
                    ('开机', '甲组。开机。'), ('关机', '乙组。关机。'), ('待机', '甲组。待机。')]]}))
        if args.get('script_text', '').startswith('甲组。开机。乙组。关机。') and 'division_baseline' in args:
            return SimpleNamespace(content=json.dumps({
                'scenes': [{'title': title, 'excerpt': text, 'purpose': '工位操作，前后场为同一台终端'}
                           for title, text in [('开机', '甲组。开机。'), ('关机', '乙组。关机。')]],
                'source_notes': [{'excerpt': '场记：终端全程留在工位。', 'category': 'continuity'},
                                 {'excerpt': '制作版本 2。', 'category': 'production'}],
                'shooting_notes': [
                    {'text': '终端全程留在工位', 'source_numbers': [1], 'scene_numbers': 'chapter', 'kind': 'explicit'},
                    {'text': '低机位跟拍', 'source_numbers': [1], 'scene_numbers': 'chapter', 'kind': 'suggestion'},
                    {'text': '制作版本 2', 'source_numbers': [2], 'scene_numbers': 'chapter', 'kind': 'explicit'},
                ],
            }, ensure_ascii=False))
        if args.get('script_text', '').startswith('第1场｜雨夜') and 'division_baseline' in args:
            deadline = monotonic() + 75
            if control.get('division_failure') == 'invalid':
                while control.get('hold_division') and monotonic() < deadline:
                    sleep(.03)
                return SimpleNamespace(content='invalid')
            if failure := control.get('division_failure'):
                import httpx
                if failure == 'timeout':
                    raise httpx.ReadTimeout('controlled timeout')
                httpx.Response(429, request=httpx.Request('POST', 'https://fixture.test/v1/chat/completions')).raise_for_status()
            while control.get('hold_division') and monotonic() < deadline:
                sleep(.03)
            *scenes, note = args['script_text'].splitlines()
            return SimpleNamespace(content=json.dumps({
                'scenes': [{'title': text.split('｜')[0], 'excerpt': text, 'purpose': '画面叙事',
                            'needs_review': index == 2,
                            'clues': [{'kind': 'fact', 'excerpt': '雨落。', 'summary': '雨落。'},
                                      {'kind': 'inference', 'excerpt': '窗外', 'summary': '窗外可能有人'},
                                      {'kind': 'fact', 'excerpt': '雨伞', 'summary': '雨伞'}]}
                           for index, text in enumerate(scenes)],
                'shooting_notes': [{'kind': 'explicit', 'text': '雨伞始终留在门口。', 'source_numbers': [1],
                                    'scene_numbers': [1, 5]}],
                'source_notes': [{'excerpt': note, 'category': 'continuity'}],
            }, ensure_ascii=False))
        if args.get('script_text') == '甲组。阿玉。乙组。阿玉。' and 'division_baseline' in args:
            control.setdefault('basis_divisions', []).append(args)
            return SimpleNamespace(content=json.dumps({'scenes': [
                {'title': title, 'excerpt': title + '。阿玉。', 'purpose': '场次'} for title in ('甲组', '乙组')]}))
        if args.get('script_text', '').startswith('阿青推门。') and 'division_baseline' in args:
            assert args['script_text'] == '阿青推门。十年前另一个阿青在家。接着跨进门。门仍开着。天亮。日落。星起。夜深。天明。'
            titles = ['开门', '插叙', '进门', '门口', '早', '晚', '星', '夜', '明']
            links = [None, None, 1, 1, 5, 99, 8, 7, None]
            excerpts = args['script_text'][:-1].split('。')
            if control.get('division_change') == 'renumber':
                titles[:3] = ['往事', '跨过门槛']
                excerpts[:2] = ['。'.join(excerpts[:2])]
                links = [None, 1, 1, None, None, None, None, None]
            elif control.get('division_change') == 'remove':
                titles[:3] = ['回忆与跨门']
                excerpts[:3] = ['。'.join(excerpts[:3])]
                links = [None, 1, None, None, None, None, None]
            return SimpleNamespace(content=json.dumps({'scenes': [
                {'title': title, 'excerpt': text + '。', 'purpose': '场次',
                 **({'predecessor_number': link, 'continuity_reason': '延续开门后的动作'} if link else {})}
                for title, text, link in zip(titles, excerpts, links, strict=True)
            ]}, ensure_ascii=False))
        if args.get('script_text') == '背景设定：雨季。' and 'division_baseline' in args:
            return SimpleNamespace(content=json.dumps({'scenes': [], 'source_notes': [
                {'category': 'background', 'excerpt': args['script_text']}]}))
        if args.get('script_text') == '窗外大雨。' and 'division_baseline' in args:
            return SimpleNamespace(content=json.dumps({'scenes': [
                {'title': '雨夜', 'excerpt': '窗外大雨。', 'purpose': '近景'}]}, ensure_ascii=False))
        if args.get('script_text') == '空镜。' or args.get('script_text') == control.get('invalid_excerpt_text') and 'mode' in args:
            return SimpleNamespace(content=json.dumps({'shots': [{'id': 'invalid', 'excerpt': '原文不存在的场景'}]}))
        if 'shooting_preparation' in args and args['script_text'] == '转身。起身。站定。':
            if any(note['choice'] == 'delegate' for note in args['shooting_preparation']['notes']):
                raise RuntimeError('controlled shooting analysis failure')
            return SimpleNamespace(content=json.dumps({'issues': [
                {'id': 'room', 'kind': 'optional', 'category': 'path', 'problem': '通道方向',
                 'suggestion': '保持左侧通道畅通', 'excerpt': '转身。', 'scope': 'chapter', 'proposed_change': 'add'},
                {'id': 'chair', 'kind': 'supported', 'category': 'position', 'problem': '支撑位置',
                 'suggestion': '起身时扶住椅背', 'excerpt': '起身。', 'scope': 'excerpt', 'proposed_change': 'add'},
                {'id': 'repeat', 'kind': 'optional', 'category': 'position', 'problem': '动作发生位置',
                 'suggestion': '保持动作连贯', 'excerpt': '身。', 'scope': 'excerpt', 'proposed_change': 'add'},
                {'id': 'update', 'kind': 'supported', 'category': 'visibility', 'problem': '窗边亮度',
                 'suggestion': '柔和窗边自然光', 'excerpt': '站定。', 'scope': 'chapter', 'proposed_change': 'update',
                 'note_id': args['shooting_preparation']['notes'][0]['id']},
                {'id': 'shadow', 'kind': 'optional', 'category': 'visibility', 'problem': '阴影方向',
                 'suggestion': '背向光源', 'proposed_change': 'add'},
                {'id': 'light', 'kind': 'conflict', 'category': 'visibility', 'problem': '光线冲突',
                 'suggestion': '关闭顶灯', 'scope': 'chapter', 'proposed_change': 'add'},
            ]}))
        if 'shooting_preparation' in args and args['script_text'] == '序。窗外大雨。':
            return SimpleNamespace(content=json.dumps({'issues': [{'id': 'light', 'kind': 'optional',
                'category': 'visibility', 'problem': '视线不明', 'suggestion': '注意前景', 'scope': 'chapter', 'proposed_change': 'add'}]}))
        if args.get('script_text') == '大雨。' and 'approved_change' in args:
            change = args['approved_change']
            if change['kind'] == 'split':
                assert change['excerpts'] == ['大', '雨。']
                shots = [{'id': 'first', 'excerpt': '大'}, {'id': 'second', 'excerpt': '雨。'}]
            elif change['kind'] == 'reorder':
                shots = list(reversed(args['prior_draft']['shots']))
            else:
                assert change['kind'] == 'merge'
                shots = [{'id': 'joined', 'excerpt': '大雨。'}]
            return SimpleNamespace(content=json.dumps({'shots': shots}))
        if 'identity_options' in args:
            evidence = args['creator_evidence']
            choice = 'undecided'
            if evidence:
                choice = 'independent' if '独立角色' in evidence[0] else 'effect'
            return SimpleNamespace(content=json.dumps({'effect_possible': True, 'choice': choice,
                'evidence': evidence[0] if evidence else ''}, ensure_ascii=False))
        if 'pending_notes' in args:
            if control.get('storyboard_ending') == 'conflict':
                target = args['field_index'].index(['shots', 8, 'visible_result'])
                return SimpleNamespace(content=json.dumps({'assessments': [
                    {'index': 0, 'kind': 'assertion', 'assertions': [target]}]}))
            return SimpleNamespace(content=json.dumps({'assessments': [
                {'index': i, 'kind': 'open', 'assertions': []} for i in range(len(args['pending_notes']))]}))
        if control.get('local_review') and 'storyboard_draft' in args and 'repair_targets' not in args:
            key = 'recheck' if 'recheck_shot_ids' in args else 'initial'
            control.setdefault('local_checks', []).append(args.get('recheck_shot_ids', []))
            return SimpleNamespace(content=json.dumps({'issues': control['local_review'][key]}, ensure_ascii=False))
        if 'repair_targets' in args and storyboard_recovery_fixture:
            control['storyboard_repair_calls'] += 1
            deadline = monotonic() + 45
            while not control['storyboard_repair_release'] and monotonic() < deadline:
                sleep(.03)
            [target] = args['repair_targets']
            text = '沿原轴线保持机位' if args.get('saved_canvas_check') else '保持原地，固定机位切近'
            return SimpleNamespace(content=json.dumps({'edits': [{**target, 'text': text}]}, ensure_ascii=False))
        if args.get('saved_canvas_check') and storyboard_recovery_fixture:
            control['saved_storyboard_check_calls'] += 1
            if 'recheck_shot_ids' in args:
                return SimpleNamespace(content='{"issues": []}')
            shot = next(card for card in args['storyboard_draft']['cards'] if card['type'] == 'direction.shot' and card['narrative_role']['state'] == 'proposal')
            return SimpleNamespace(content=json.dumps({'issues': [{'kind': 'conflict', 'shot_ids': ['front'],
                'requirements': '切近后要保持原轴线', 'suggestion': '沿原轴线保持机位',
                'repair_targets': [{'shot_id': 'front', 'design_id': shot['id'], 'field_id': 'narrative_role'}]}]}, ensure_ascii=False))
        if control.get('question_kind') and 'approved_change' in args:
            change = args['approved_change']
            control['approved_camera'] = change
            control['question_kind'] = None
            return SimpleNamespace(content=json.dumps({'edits': [{'shot_id': 'group', 'design_id': None,
                'field_id': 'beat', 'text': change['direction']}]}))
        if 'storyboard_draft' in args:
            if control.get('group_shots'):
                control['reviewed_shots'] = args['storyboard_draft']['shots']
            if kind := control.get('question_kind'):
                return SimpleNamespace(content=json.dumps({'issues': [{'kind': kind, 'shot_ids': ['group'],
                    'requirements': '前门光线可以更柔和' if kind == 'suggestion' else '静止与入场要求冲突',
                    'suggestion': '使用柔光' if kind == 'suggestion' else '固定机位'}]}, ensure_ascii=False))
            if storyboard_recovery_fixture:
                from httpx import ReadTimeout
                if 'recheck_shot_ids' in args:
                    control['storyboard_recheck_calls'] += 1
                    deadline = monotonic() + 45
                    while not control['storyboard_recheck_release'] and monotonic() < deadline:
                        sleep(.03)
                    return SimpleNamespace(content='{"issues": []}')
                control['storyboard_review_calls'] += 1
                call = control['storyboard_review_calls']
                deadline = monotonic() + 45
                while control['storyboard_review_release'] < call and monotonic() < deadline:
                    sleep(.03)
                if control['storyboard_review_fail_on'] == call or control['storyboard_review_release'] < call:
                    raise ReadTimeout('controlled review failure')
                if control['storyboard_review_conflict_on'] == call:
                    return SimpleNamespace(content=json.dumps({'issues': [{'kind': 'conflict',
                        'shot_ids': [args['storyboard_draft']['shots'][0]['id']],
                        'requirements': '静止与入场要求冲突', 'suggestion': '保留站位，仅切换景别'}]}, ensure_ascii=False))
                if control['storyboard_repair_on'] == call:
                    return SimpleNamespace(content=json.dumps({'issues': [{'kind': 'conflict', 'shot_ids': ['front'],
                        'requirements': '运镜与保持站位矛盾', 'suggestion': '固定机位',
                        'repair_targets': [{'shot_id': 'front', 'design_id': 'camera', 'field_id': 'viewpoint'}]}]}, ensure_ascii=False))
            return SimpleNamespace(content='{"issues": []}')
        if os.environ.get('CANVAS_BROWSER_STORYBOARD_SCOPE') == '1':
            from tests.directing.storyboard_scope_fixture import START, END, complex_design
            if 'organization_inputs' in args:
                result = {'shots': [{'id': 'rear', 'segments': [
                    {'id': 'take-out', 'excerpt': START, 'seconds': 9, 'ratio': '16:9'},
                    {'id': 'lift', 'excerpt': END, 'seconds': 9, 'ratio': '16:9'},
                ]}]}
            elif 'mode' in args:
                result = complex_design(args['objects'][0]['id'])
                result['designs'] = result['designs'][:6]
                result['missed_objects'].append({'id': 'box', 'kind': 'prop', 'name': '铜匣', 'excerpt': '打开铜匣'})
                result['shots'][0]['object_ids'].append('box')
                result['designs'].append({'id': 'box-continuity', 'topic': 'continuity', 'object_id': 'box',
                    'fields': {'before': {'state': 'fact', 'text': '打开铜匣', 'excerpt': '打开铜匣',
                                          'scope': {'shot_ids': ['rear'], 'occurrence_ids': ['lift'], 'phase': 'video'}},
                               'following_constraints': {'state': 'proposal', 'text': '铜匣出画后仍保持打开',
                                                         'scope': {'shot_ids': ['rear'], 'occurrence_ids': ['lift'], 'phase': 'video'}}}})
            else:
                result = {'objects': [{'kind': 'character', 'name': '林舟', 'description': '码头勘查者',
                                       'excerpt': '林舟在码头', 'asset_id': 'object-browser-character'}]}
            return SimpleNamespace(content=json.dumps(result, ensure_ascii=False))
        from tests.storyboard_timing_fixture import ACTIONS, SCRIPT
        if args.get('script_text') == SCRIPT and 'mode' in args:
            return SimpleNamespace(content=json.dumps({'shots': [
                {'id': 'door', 'excerpt': SCRIPT, 'estimated_seconds': 15}]}))
        if 'organization_inputs' in args and control.get('group_production'):
            deadline = monotonic() + 30
            while control.get('hold_production') and monotonic() < deadline:
                sleep(.03)
            return SimpleNamespace(content=json.dumps({'shots': control['group_production']}, ensure_ascii=False))
        if args.get('organization_inputs', [{}])[0].get('excerpt') == SCRIPT:
            state = {'position': '门边', 'facing': '门', 'held_objects': '无', 'motion': '手搭在门把上', 'sound': '室内底噪'}
            segments = [{'id': f'beat-{i}', 'excerpt': action, 'mode': 'text_to_video', 'resolution': '720p',
                         'ratio': '16:9', 'seconds': 5} for i, action in enumerate(ACTIONS)]
            for i, reason in enumerate(('手搭上门把后响起敲击', '停住后收回手')):
                segments[i]['end_state'] = state
                segments[i + 1].update(start_state=state, cut_reason=reason)
            return SimpleNamespace(content=json.dumps({'shots': [{'id': 'door', 'segments': segments}]}))
        if args['script_text'] == '空镜。' and 'mode' not in args:
            return SimpleNamespace(content='{"objects": []}')
        if '化作千只分身围攻' in args['script_text']:
            if 'mode' not in args:
                result = {'objects': [{'kind': 'character', 'name': '孙悟空', 'excerpt': '孙悟空举棒'}]}
            else:
                hero = args['objects'][0]['id']
                shots = [{'id': f's{index}', 'excerpt': sentence + '。', 'object_ids': [hero]}
                         for index, sentence in enumerate(args['script_text'].rstrip('。').split('。'), 1)]
                if 'video_timing' in args:
                    for shot in shots:
                        shot['estimated_seconds'] = 5
                for shot in shots[4:6]:
                    shot['object_ids'].append('clones')
                shots[0]['designs'] = [{'id': 'gold', 'topic': 'lighting', 'object_id': hero,
                    'fields': {'light_direction': {'state': 'proposal', 'text': '金光照亮孙悟空的脸'}}}]
                shots[8]['visible_result'] = {'state': 'undecided', 'text': '白芒之后谁胜谁负？'}
                if control.get('storyboard_identity_only'):
                    del shots[8]['visible_result']
                    if control['storyboard_identity_only'] != 'source-name-with-light':
                        del shots[0]['designs']
                    shots[5]['object_ids'].remove(hero)
                    shots[4]['designs'] = [{'id': 'encircle', 'topic': 'performance', 'object_id': 'clones',
                        'fields': {'physical_action': {'state': 'proposal', 'text': '分身从四面围攻'}}}]
                clone_name = '分身' if control.get('storyboard_identity_only') in ('source-name', 'source-name-with-light', 'two-identities') else '孙悟空的分身'
                result = {'shots': shots, 'missed_objects': [{'id': 'clones', 'name': clone_name,
                    'kind': 'character', 'excerpt': shots[4]['excerpt']}]}
                if control.get('storyboard_identity_only') == 'shared-identity':
                    result['designs'] = shots[4].pop('designs')
                    result['designs'][0]['fields']['physical_action']['scope'] = {'shot_ids': ['s5', 's6']}
                if control.get('storyboard_identity_only') == 'two-identities':
                    result['missed_objects'].append({'id': 'change', 'name': '七十二变', 'kind': 'character',
                        'excerpt': '孙悟空施展七十二变'})
                    shots[4]['object_ids'].append('change')
                if control.get('storyboard_ending'):
                    result.pop('missed_objects')
                    for shot in shots:
                        shot['object_ids'] = [hero]
                        shot.pop('designs', None)
                        shot['estimated_seconds'] = 5
                    shots[-1]['visible_result']['reason'] = '保留悬念。'
                    if control['storyboard_ending'] == 'conflict':
                        shots[7]['visible_result'] = {'state': 'undecided', 'text': '谁赢了？奥特曼负伤。'}
                        shots[8]['visible_result'] = {'state': 'proposal', 'text': '奥特曼拖着受伤的腿离场。'}
            return SimpleNamespace(content=json.dumps(result, ensure_ascii=False))
        if args.get('script_text', '').startswith(('甲组。', '乙组。')) and 'mode' in args:
            control.setdefault('group_designs', []).append(args)
            if control.get('group_members'):
                control['group_instruction'] = messages[0].content.split('JSON Schema')[0]
            if shots := control.get('group_shots', {}).get(args['script_text']):
                missed = control.get('group_missed', {}).get(args['script_text'], [])
                return SimpleNamespace(content=json.dumps({'shots': shots, 'missed_objects': missed}, ensure_ascii=False))
            shot = {'id': 'group', 'excerpt': args['script_text'], 'object_ids': [obj['id'] for obj in args['objects'][:1]]}
            if args['script_text'] == '甲组。阿玉。小春。起身。':
                shot['visible_result'] = {'state': 'fact', 'text': '起身。', 'excerpt': '起身。'}
            if 'video_timing' in args or args['script_text'] in ('甲组。阿玉。小春。起身。', '乙组。门边。'):
                shot['estimated_seconds'] = 5
            return SimpleNamespace(content=json.dumps({'shots': [shot]}))
        if args.get('script_text', '').startswith('戊组。') and 'mode' not in args:
            return SimpleNamespace(content=json.dumps({'objects': [
                {'kind': 'character' if name.startswith('人物') else 'prop', 'name': name, 'excerpt': name + '。'}
                for name in args['script_text'].rstrip('。').split('。')[1:]]}))
        if args.get('script_text', '').startswith('丁组。') and 'mode' not in args:
            known = next(item for item in args['confirmed_stories'] if item['name'] == '甲成员06')
            return SimpleNamespace(content=json.dumps({'objects': [
                {'kind': 'character', 'name': '甲成员06', 'excerpt': '甲成员06。', 'story_id': known['id']},
                {'kind': 'character', 'name': '甲成员07', 'excerpt': '甲成员07。'},
                *[{'kind': 'prop', 'name': name, 'excerpt': name + '。', 'description': '展柜道具'}
                  for name in ('花瓶', '铜灯', '茶杯', '砚台', '木盒')],
                {'kind': 'character', 'name': '游客', 'excerpt': '游客。', 'asset_id': 'object-browser-character'}]}))
        if args.get('script_text', '').startswith('丙组。') and 'mode' not in args:
            known = next(item for item in args['confirmed_stories'] if item['name'] == '甲成员06')
            return SimpleNamespace(content=json.dumps({'objects': [
                {'kind': 'character', 'name': '甲成员06', 'excerpt': '甲成员06。', 'story_id': known['id']},
                {'kind': 'character', 'name': '甲成员07', 'excerpt': '甲成员07。'}]}))
        if (args.get('script_text', '').startswith(('甲组。', '乙组。')) or
                args.get('script_text') in control.get('organization_sources', {})) and 'mode' not in args:
            text = args['script_text']
            if text.startswith('甲组。开门。'):
                control['inline_text'] = text
                return SimpleNamespace(content=json.dumps({'objects': [
                    {'kind': 'character', 'name': word, 'excerpt': word} for word in ('开门', '阿旧', '关门')
                    if word in text]}))
            if text in ('甲组。阿玉。', '乙组。阿玉。'):
                control.setdefault('basis_extractions', []).append(args)
            deadline = monotonic() + 45
            control['group_waiting'] = True
            while control.get('hold_reference_update') and monotonic() < deadline:
                sleep(.03)
            control['group_waiting'] = False
            if text == control.get('fail_object_text'):
                raise RuntimeError('controlled object extraction failure')
            if text == '甲组。小张进门。小张点头。小张离开。':
                return SimpleNamespace(content=json.dumps({'objects': [
                    {'kind': 'character', 'name': '小张', 'excerpt': excerpt, 'description': outfit}
                    for excerpt, outfit in [('小张进门。', '红衣'), ('小张点头。', '蓝衣'), ('小张离开。', '黑衣')]]}))
            if text in control.get('organization_sources', {}):
                control.setdefault('note_objects', []).append(args)
                return SimpleNamespace(content=json.dumps({'objects': control['organization_sources'][text]}))
            if control.get('group_members'):
                control['extraction_instruction'] = messages[0].content.split('JSON Schema')[0]
            names = control.get('group_members') or text.rstrip('。').split('。')[1:]
            return SimpleNamespace(content=json.dumps({'objects': [
                name if isinstance(name, dict) else
                {'kind': 'character', 'name': name, 'excerpt': name + '。', 'description': control.get('group_description') or text[0] + '组服装'}
                for name in names]}))
        if control.get('fail_object_text') and args.get('script_text') == control['fail_object_text'] and 'mode' not in args:
            raise RuntimeError('controlled object extraction failure')
        if args.get('script_text') in ('阿青进门。', '阿青换装。', '阿青离场。'):
            text = args['script_text']
            if 'mode' not in args:
                return SimpleNamespace(content=json.dumps({'objects': [
                    {'name': '阿青', 'kind': 'character', 'excerpt': text,
                     'description': control.get('group_description') or ('受伤的阿青' if text == '阿青离场。' else '')}]}))
            if args.get('objects'):
                shot = {'id': 'enter', 'excerpt': text, 'object_ids': [args['objects'][0]['id']]}
                if 'video_timing' in args:
                    shot['estimated_seconds'] = 5
                return SimpleNamespace(content=json.dumps({'shots': [shot]}))
            return SimpleNamespace(content=json.dumps({
                'missed_objects': [{'id': 'qing', 'kind': 'character', 'name': '阿青', 'excerpt': text}],
                'shots': [{'id': 'enter', 'excerpt': text, 'object_ids': ['qing']}]}))
        if args.get('script_text') == '窗外大雨。' and 'mode' not in args:
            deadline = monotonic() + 45
            while control.get('hold_reference_update') and monotonic() < deadline:
                sleep(.03)
            return SimpleNamespace(content=json.dumps({'objects': [{'name': '小雨', 'kind': 'character', 'excerpt': '窗外'}]}))
        if args.get('script_text') == '窗外大雨。' and args.get('objects'):
            assert args['shooting_notes'][0]['text'] == '雨景使用低机位'
            return SimpleNamespace(content=json.dumps({'shots': [{'id': 'rain', 'excerpt': '窗外大雨。',
                'object_ids': [args['objects'][0]['id']]}]}))
        if args.get('script_text') in ('起身。', '转身。', '站定。', '穿衣。', '出门。', '挥手。', '入场。', '落座。') and 'mode' in args:
            text = args['script_text']
            if args.get('continuity'):
                control.setdefault('continuity_inputs', []).append(args['continuity'])
            control.setdefault('storyboard_note_requests', {})[text] = args.get('shooting_notes', [])
            return SimpleNamespace(content=json.dumps({'shots': [{'id': 'entry', 'excerpt': text,
                'visible_result': {'state': 'fact', 'text': text, 'excerpt': text}}]}))
        if args.get('script_text') == '静候五秒。' and 'mode' in args:
            return SimpleNamespace(content=json.dumps({'shots': [
                {'id': 'pause', 'excerpt': '静候五秒。', 'estimated_seconds': 5}]}))
        if args.get('script_text') in ('窗外大雨。', '序。', '窗外', '大雨。') and 'mode' in args:
            shot = {'id': 'rain', 'excerpt': args['script_text']}
            if 'video_timing' in args:
                control.setdefault('rain_timings', []).append(args['video_timing'])
                shot['estimated_seconds'] = 5
            return SimpleNamespace(content=json.dumps({'shots': [shot]}))
        assert '前门的阿同' in args['script_text']
        if os.environ.get('CANVAS_BROWSER_STORYBOARD_REEXTRACT') == '1' and '放下信封' in args['script_text']:
            revised = '前门的阿同放下信封。'
            return SimpleNamespace(content=json.dumps({'shots': [{'id': 'front', 'excerpt': revised}]}, ensure_ascii=False))
        if control.get('storyboard_structure_choices') and args.get('mode') == 'complete':
            subject = next(item['id'] for item in args['objects'] if item['kind'] == 'character')
            if '测试依据不足' in messages[-1].content:
                return SimpleNamespace(content=json.dumps({'structure_choices': [], 'reason': '镜头缺少人物出镜依据，请调整适用范围。'}))
            selected = ('"selected_option": {' in messages[-1].content
                        or '保留等待设计，仅补齐参与对象关联' in messages[-1].content)
            if len(messages) > 2 and not selected:
                return SimpleNamespace(content=json.dumps({'structure_choices': [{
                    'id': 'include-subject', 'title': '补充镜头参与对象',
                    'impact': '镜头 only 增加已准备人物，保留等待设计和镜头结构。',
                    'instruction': '将设计主体加入镜头 only 的 object_ids'}]}))
            return SimpleNamespace(content=json.dumps({'shots': [{
                'id': 'only', 'excerpt': args['script_text'], 'estimated_seconds': 5, 'object_ids': [subject] if selected else [],
                'designs': [{'id': 'blocking', 'topic': 'blocking', 'object_id': subject,
                             'fields': {'position': {'state': 'proposal', 'text': '保持原地等待'}}}]}]}))
        if args.get('approved_change', {}).get('direction') == '两个镜头都使用固定机位':
            edits = [{'shot_id': 'front', 'design_id': 'camera', 'field_id': 'viewpoint'},
                     {'shot_id': 'back', 'design_id': None, 'field_id': 'beat'}]
            assert all(item in args['editable_fields'] for item in edits)
            return SimpleNamespace(content=json.dumps({'edits': [{**item, 'text': '固定机位'} for item in edits]}))
        if retained := args.get('structure_resume'):
            draft = retained['draft']
            shared = next((design for design in draft['designs'] if design['id'] == 'shared-blocking'), None)
            if shared:
                shared['fields']['position']['scope']['shot_ids'] = ['front']
                return SimpleNamespace(content=json.dumps(draft, ensure_ascii=False))
            if retained.get('correction_notes') == '补回前门阿同的参与关联，保留动作设计。':
                first = draft['shots'][0]
                first['object_ids'].insert(0, first['designs'][0]['object_id'])
                return SimpleNamespace(content=json.dumps(draft, ensure_ascii=False))
        if args.get('mode') in ('complete', 'faithful'):
            if storyboard_recovery_fixture and len(messages) == 2:
                from httpx import ConnectError
                control['storyboard_calls'] += 1
                call = control['storyboard_calls']
                deadline = monotonic() + 45
                while control['storyboard_release'] < call and monotonic() < deadline:
                    sleep(.03)
                if control['storyboard_fail_on'] == call or control['storyboard_release'] < call:
                    raise ConnectError('controlled storyboard provider failure')
            objects = {item['excerpt']: item['id'] for item in args['objects']}
            front = objects['前门的阿同']
            extra = [{'id': 'return', 'excerpt': '他绕过门廊。', 'object_ids': [front]}] if os.environ.get('CANVAS_BROWSER_STORYBOARD_REFERENCES') == '1' else []
            designs = [{'id': 'action', 'topic': 'performance', 'object_id': front,
                        'fields': {'physical_action': {'state': 'fact', 'text': '拿着信封', 'excerpt': '拿着信封'}}}]
            if os.environ.get('CANVAS_BROWSER_STORYBOARD_REEXTRACT') == '1':
                designs.append({'id': 'movement', 'topic': 'movement', 'fields': {'movement_start': {
                    'state': 'fact', 'text': '前门的阿同拿着信封。', 'excerpt': '前门的阿同拿着信封。',
                }}})
            if args['mode'] == 'complete':
                designs.append({'id': 'camera', 'topic': 'camera', 'fields': {'viewpoint': {
                    'state': 'proposal', 'text': '低机位跟拍', 'excerpt': '前门的阿同拿着信封。', 'reason': '突出手部动作',
                }}})
            if control.get('storyboard_grounded_repair_on', 0) == control.get('storyboard_calls') and args['mode'] == 'complete':
                designs[-1]['object_id'] = front
                designs.extend([
                    {'id': 'side-light', 'topic': 'lighting', 'object_id': front,
                     'fields': {'light_direction': {'state': 'proposal', 'text': '侧光从左方照入'}}},
                    {'id': 'follow', 'topic': 'movement', 'object_id': front,
                     'fields': {'movement_path': {'state': 'proposal', 'text': '镜头跟随前门的阿同'}}},
                ])
            if example := control.get('design_subject_case'):
                light: dict[str, Any] = {'id': 'unresolved-light', 'topic': 'lighting',
                         'object_id': front if example == 'blocked' else 'unknown',
                         'fields': {'light_direction': {'state': 'proposal', 'text': '侧光从左方照入'}}}
                if example == 'blocked':
                    light['fields']['exposure_color'] = {'state': 'proposal', 'text': '使用青色'}
                if example == 'redundant':
                    light.update(object_id=front)
                    light['fields']['light_direction']['text'] = '金光仅照亮前门的阿同'
                    light['fields']['exposure_color'] = {'state': 'proposal', 'text': '使用青色'}
                if example == 'negative':
                    light.update(object_id=front)
                    light['fields']['light_direction']['text'] = '不要照亮前门的阿同'
                if example == 'conflict':
                    light.update(object_id=front)
                    light['fields']['light_direction']['text'] = '金光仅照亮信封'
                designs.append(light)
            missed = {'id': 'door', 'kind': 'scene', 'name': '前门', 'excerpt': '前门的阿同拿着信封。'}
            if args['mode'] == 'complete' and len(messages) == 2 and not self.params.get('interactive_fixture'):
                missed = {'id': 'door', 'kind': 'character', 'name': '阿同', 'excerpt': '前门的阿同'}
            result = {'missed_objects': [missed], 'shots': [
                {'id': 'front', 'excerpt': '前门的阿同拿着信封。', 'object_ids': [front, objects['拿着信封'], 'door'], 'designs': designs},
                {'id': 'back', 'excerpt': '后门的阿同等待。', 'object_ids': [objects['后门的阿同']]},
                *extra,
            ]}
            if 'video_timing' in args and self.params.get('interactive_fixture'):
                for shot in result['shots']:
                    shot['estimated_seconds'] = 5
            if args['mode'] == 'complete' and storyboard_recovery_fixture:
                result['shots'][0]['narrative_role'] = {'state': 'proposal', 'text': '保留原有轴线'}
            if self.params.get('interactive_fixture') and control.get('storyboard_invalid_name_on') == control.get('storyboard_calls'):
                missed['name'] = '阿同的前门'
                result['shots'][1]['object_ids'].append(missed['id'])
            if self.params.get('interactive_fixture') and control.get('storyboard_shared_subject_on') == control.get('storyboard_calls'):
                result['designs'] = [{'id': 'shared-blocking', 'topic': 'blocking', 'object_id': front,
                    'fields': {'position': {'state': 'proposal', 'text': '靠门停留',
                        'scope': {'shot_ids': ['front', 'back']}}}}]
            if self.params.get('interactive_fixture') and control.get('storyboard_local_subject_on') == control.get('storyboard_calls'):
                result['shots'][0]['object_ids'].remove(front)
            revision = control.get('visual_continuity_revision') if storyboard_video_fixture else None
            if revision in ('source', 'target'):
                result['shots'].pop(0 if revision == 'source' else 1)
            if revision == 'design':
                result['shots'][1]['designs'] = [{'id': 'wait', 'topic': 'performance',
                    'object_id': objects['后门的阿同'], 'fields': {
                        'physical_action': {'state': 'fact', 'text': '等待', 'excerpt': '等待'},
                    }}]
            if storyboard_design_stacks:
                result['designs'] = [{'id': 'light', 'topic': 'lighting', 'fields': {
                    'light_direction': {'state': 'proposal', 'text': '保持柔和侧光', 'excerpt': '前门的阿同拿着信封。',
                                        'reason': '保持镜头衔接', 'scope': {'shot_ids': ['front', 'back']}},
                }}]
            if storyboard_design_stacks and control.get('add_storyboard_content'):
                for shot, excerpt in zip(result['shots'][:2], ('前门的阿同拿着信封。', '后门的阿同等待。'), strict=True):
                    shot.setdefault('designs', []).append({
                        'id': 'new-focus', 'topic': 'focus', 'adoption': 'dependency',
                        'fields': {'depth_focus': {'state': 'proposal', 'text': '保持主体清晰', 'excerpt': excerpt, 'reason': '方便核对动作'}},
                    })
                result['shots'].append({'id': 'look-back', 'excerpt': '阿同回头。', 'object_ids': [front]})
            return SimpleNamespace(content=json.dumps(result, ensure_ascii=False))
        if object_candidate_fixture:
            control['object_extraction_calls'] += 1
            if control['object_extraction_calls'] > 1:
                return SimpleNamespace(content=json.dumps({'objects': [
                    {'kind': 'character', 'name': '阿同', 'description': '前门等候', 'excerpt': '前门的阿同',
                     'asset_id': 'object-browser-character'},
                    {'kind': 'character', 'name': '阿同', 'description': '后门等候', 'excerpt': '后门的阿同'},
                    {'kind': 'scene', 'name': '前门', 'excerpt': '前门'},
                ]}, ensure_ascii=False))
        return SimpleNamespace(content=json.dumps({'objects': [
            {'kind': 'character', 'name': '阿同', 'description': '前门等候', 'excerpt': '前门的阿同',
             'asset_id': 'object-browser-character'},
            {'kind': 'character', 'name': '阿同', 'description': '后门等候', 'excerpt': '后门的阿同'},
            {'kind': 'prop', 'name': '信封', 'description': '手持物件', 'excerpt': '拿着信封'},
        ]}, ensure_ascii=False))

    async def astream(self, messages):
        if database_url and self.params.get('model') != model_id:
            yield SimpleNamespace(content='unrelated isolated fixture')
            return
        control['calls'].append({key: self.params.get(key) for key in ('model', 'temperature', 'base_url', 'max_retries')}
                                | {'text': messages[0].content})
        fail = control['fail_next']
        control['fail_next'] = False
        yield SimpleNamespace(content='第一段')
        while control['release_for'].get(messages[0].content, control['release']) < 1:
            await asyncio.sleep(.03)
        yield SimpleNamespace(content='第二段')
        while control['release_for'].get(messages[0].content, control['release']) < 2:
            await asyncio.sleep(.03)
        if fail:
            raise RuntimeError('controlled provider failure')
        yield SimpleNamespace(content='第三段')


    async def ainvoke(self, messages):
        data = json.loads(messages[1].content)
        if 'requirements' in data and 'text' in data:
            return SimpleNamespace(content=json.dumps({'results': [
                {'item_id': item['item_id'], 'outcome': 'nonconforming', 'message': '与指定的握伞手相反',
                 'suggestion': '改为右手握伞', 'submitted_excerpt': '左手持伞'} for item in data['requirements']
            ]}))
        if 'requirements' in data:
            control['check_calls'].append('R01')
            return SimpleNamespace(content=json.dumps({'results': [
                {'item_id': item['item_id'], 'outcome': 'conforming', 'message': '已核对历史正文',
                 'submitted_excerpt': data['output_text']} for item in data['requirements']
            ]}))
        field = data['requirement']['field_id']
        calls = control['check_calls']
        first_duration = field == 'estimated_duration' and field not in calls
        calls.append(field)
        while not control['check_release']:
            await asyncio.sleep(.03)
        if first_duration:
            return SimpleNamespace(content='malformed')
        return SimpleNamespace(content=json.dumps({
            'outcome': 'risk', 'message': '本项设计仍需核对',
            'submitted_excerpt': data['requirement']['text'],
        }))


async def database():
    async with sessions() as db:
        try:
            yield db
            await db.commit()
        except Exception:
            await db.rollback()
            raise


@app.post('/test/history/retained/{canvas_id}')
async def retained_history(canvas_id: str):
    """为已独立保存的章节画布附上退出流程的历史失败任务。"""
    from app.models.generation_canvas import GenerationCanvas
    from app.models.task import Task
    from app.services.generation_canvas.retirement_upgrade import RETIRED_STAGE, EXPIRED_REASON
    async with sessions.begin() as db:
        row = await db.get(GenerationCanvas, canvas_id)
        assert row.project_id == project_id and row.document['fixed_source']['chapter_id']
        db.add(Task(id='retired-image', project_id=project_id, tenant_id='default', initiator_user_id='admin',
                    kind='image_generation', status='failed', stage=RETIRED_STAGE, error_message=EXPIRED_REASON,
                    input_snapshot={'canvas_id': canvas_id, 'card_id': 'retired-model'}))


@app.post('/test/history/criterion/{canvas_id}')
async def import_criterion_fixture(canvas_id: str):
    """在隔离空画布中升级一张带历史限制的要求卡。"""
    from app.models.generation_canvas import GenerationCanvas
    from app.services.generation_canvas.retirement_upgrade import upgrade_manual_acceptance
    async with sessions.begin() as db:
        row = await db.get(GenerationCanvas, canvas_id)
        assert not row.document.get('cards')
        card = {'id': 'legacy', 'type': 'direction.criterion', 'name': '旧要求',
                'scope': {'condition': '夜间有效'}, 'source_locator': '第三章原文',
                'acceptance_requirements': [{'id': 'hand', 'content': '@视频1 左手握伞'}]}
        row.document = {**row.document, 'cards': [card]}
        row.card_types = {'legacy': 'direction.criterion'}
        await db.flush()
        await db.run_sync(lambda session: upgrade_manual_acceptance(session.connection()))


@app.post('/test/history/storyboard/{task_id}')
async def import_failed_storyboard_fixture(task_id: str):
    """Replay the pre-repair failure format in the isolated browser database."""
    from app.models.task import Task
    from app.services.directing.storyboard_structure import retained_structure
    assert storyboard_recovery_fixture
    async with sessions() as db:
        task = await db.get(Task, task_id)
        assert task.stage == 'awaiting_storyboard_answer'
        original = json.loads(task.result['storyboard_structure']['output'])
        assert len(original['shots']) == 9
        original['shots'][0]['designs'][0]['fields']['light_direction']['text'] = '一束窄金光照亮孙悟空的脸'
        # Historical models also produced owner-prefixed names with a source-grounded count.
        original['missed_objects'][0]['name'] = '孙悟空分身（千只）'
        original['shots'][2]['designs'] = [{'id': 'track', 'topic': 'movement',
            'object_id': original['shots'][0]['designs'][0]['object_id'],
            'fields': {'movement_start': {'state': 'proposal', 'text': '镜头绕过双方，追随落下的兵器。'}}}]
        task.result = {'storyboard_structure': retained_structure(json.dumps(original, ensure_ascii=False),
                                                                 ['补漏对象名称必须来自原文'])}
        task.status = task.stage = 'failed'
        task.storyboard_interaction = {}
        task.error_message = '本次分镜处理预算已用尽，已保留草案与复查结果。'
        await db.commit()
    return {'task_id': task_id}


@app.post('/test/tools/chat/completions')
async def incomplete_tool_provider(body: dict = Body(...)):
    """受控接入能发起工具调用，但不会使用工具回传的令牌。"""
    control['tool_probes'] = control.get('tool_probes', 0) + 1
    if control.get('probe_unavailable'):
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=429, content={})
    if body['messages'][-1]['role'] == 'tool':
        return {'choices': [{'message': {'role': 'assistant', 'content': 'unused'}}]}
    call = {'id': 'probe', 'type': 'function', 'function': {'name': 'verify_capability', 'arguments': '{}'}}
    return {'choices': [{'message': {'role': 'assistant', 'tool_calls': [call]}}]}


@app.get('/test/runtime-controls')
async def read_control():
    return control


def interrupt_archive(step):
    # 同一原任务依次遇到四种单次中断，每次故障由真实 Worker 接续。
    pending = control.get('archive_pending', [])
    if step in pending:
        pending.remove(step)
        control['archive_faults'].append(step)
        return True
    return False


@app.post('/test/runtime-controls')
async def set_control(body: dict = Body(...)):
    if storyboard_video_fixture and body.get('pause_publication'):
        control.update(archive_pending=['publish'], archive_faults=[], pause_on_publish=True)
    if body.get('archive_interruptions'):
        control.update(archive_pending=['poll', 'download', 'save', 'publish'], archive_faults=[])
    if 'delivery_fault' in body:
        control['delivery_fault'] = body['delivery_fault']
    if portrait_fixture and os.getenv('CANVAS_BROWSER_MEDIA_STORAGE') and body.get('cleanup_files'):
        # 仅在本地媒体适配器启用时推进一轮真实删除，区分删除登记与字节清理。
        from app.services.file_cleanup import FileCleaner
        await FileCleaner(sessions).run_once()
    if portrait_fixture and 'writing_faults' in body:
        control['writing_faults'] = body['writing_faults']
    if 'pause_worker' in body:
        # 暂停应答前等待当前领取轮次结束，避免随后提交的任务被这轮取走。不等待已启动的执行任务。
        async with worker_tick:
            control['pause_worker'] = body['pause_worker']
    if portrait_fixture and body.get('hold_first_poll'):
        control['late_worker_done'] = False
        control['hold_poll_start'] = len(control['media_calls'])
    if (portrait_fixture or storyboard_video_fixture) and 'hold_execution' in body:
        if control.get('hold_execution') != body['hold_execution']:
            control['execution_checks'] = 0
        control['hold_execution'] = body['hold_execution']
        control['allow_checks'] = body.get('allow_checks', 0)
    if os.getenv('CHAPTER_IDENTITY_TEST') and 'subject' in body:
        control['subject'] = body['subject']
        control['denied_projects'] = body.get('denied_projects', [])
        control['unavailable_projects'] = body.get('unavailable_projects', [])
        control['read_only'] = body.get('read_only', False)
        control['membership_invalid'] = body.get('membership_invalid', False)
        control['denied_actions'] = body.get('denied_actions', [])
        control['unavailable_actions'] = body.get('unavailable_actions', [])
        control['denied_task'] = body.get('denied_task')
        control['denied_chapter'] = body.get('denied_chapter')
        control['denied_execution'] = body.get('denied_execution')
    if os.getenv('STORY_ACCESS_TEST') and 'denied_story_project' in body:
        control['denied_story_project'] = body['denied_story_project']
    if os.getenv('STORY_ACCESS_TEST') and 'denied_production_project' in body:
        control['denied_production_project'] = body['denied_production_project']
    if body.get('disconnect'):
        control['disconnect_epoch'] += 1
    if 'reject_canvas_receipts' in body and not database_url:
        # 让隔离存储在最后一次写入时拒绝回执，应用和 Worker 仍走真实事务与回滚。
        async with engine.begin() as connection:
            await connection.exec_driver_sql('DROP TRIGGER IF EXISTS reject_canvas_receipts')
            if body['reject_canvas_receipts']:
                await connection.exec_driver_sql('''
                    CREATE TRIGGER reject_canvas_receipts BEFORE INSERT ON generation_canvas_save_receipts
                    BEGIN SELECT RAISE(ABORT, 'storage unavailable'); END''')
    if body.get('direction_limit'):
        task_budget.TOOL_LIMIT = 2
    if body.get('expire_events'):
        from sqlalchemy import delete
        from app.models.generation_canvas import CanvasEvent
        async with sessions.begin() as db:
            await db.execute(delete(CanvasEvent))
    for key in ('sample_analysis', 'revised_sample', 'probe_unavailable', 'local_review', 'question_kind', 'restart_worker', 'interrupt_received', 'budget_usage', 'inspect_budget', 'division_failure', 'hold_division', 'sample_division', 'fail_props', 'fail_clues', 'report_mode', 'group_missed', 'group_shots', 'group_production', 'hold_production', 'hold_organization', 'fail_organization', 'organization_sources', 'division_change', 'group_members', 'group_description', 'invalid_excerpt_text', 'fail_object_text', 'hold_reference_update', 'release', 'release_for', 'fail_next', 'duplicate_next', 'check_release', 'hold_file_check'):
        if key in body:
            control[key] = body[key]
    if os.getenv('CANVAS_BROWSER_PRIVATE_BUCKET') == '1' and ('delivery_png' in body or 'selection_mp4' in body):
        # 在本轮独占的测试桶内临时移走合成原件，保留原字节供恢复。
        from app.core import storage
        import re
        video = 'selection_mp4' in body
        file_id = body['selection_mp4' if video else 'delivery_png']
        if not re.fullmatch(r'[a-f0-9]{32}', file_id):
            raise ValueError('Expected a synthetic media id')
        key = f'files/{file_id}.png'
        if video:
            from app.models.studio import FileItem
            async with sessions() as db:
                item = await db.get(FileItem, file_id)
                if not item or item.type != 'video' or not item.storage_key.startswith('generated/'):
                    raise ValueError('Expected a generated fixture video')
                key = item.storage_key
        offline = f'{key}.offline'
        source, target = (offline, key) if body.get('restore') else (key, offline)
        await storage.upload_file(key=target, data=await storage.download_file(key=source),
                                  content_type='video/mp4' if video else 'image/png')
        await storage.delete_file(key=source)
    if storyboard_video_fixture or portrait_fixture:
        for key in ('truncate_second_image', 'media_fail_next', 'media_submit_reply', 'media_hold', 'media_hold_prompts', 'hold_first_poll', 'hold_next_poll', 'media_cancel_reply', 'media_poll_reply', 'media_download_reply', 'hold_download', 'media_upload_loss', 'visual_continuity_revision', 'unavailable_media_key', 'offline_media_key', 'fail_media_upload'):
            if key in body:
                control[key] = body[key]
    if storyboard_design_stacks and 'add_storyboard_content' in body:
        control['add_storyboard_content'] = body['add_storyboard_content']
    if storyboard_planning_fixture:
        for key in ('storyboard_planning_conflict', 'storyboard_planning_soft_risk'):
            if key in body:
                control[key] = body[key]
    if storyboard_recovery_fixture:
        for key in ('storyboard_release', 'storyboard_fail_on', 'legacy_storyboard_disabled', 'storyboard_review_release',
                    'storyboard_review_fail_on', 'storyboard_review_conflict_on', 'storyboard_repair_on',
                    'storyboard_repair_release', 'storyboard_recheck_release', 'storyboard_structure_choices',
                    'storyboard_invalid_name_on', 'storyboard_grounded_repair_on', 'storyboard_shared_subject_on',
                    'storyboard_local_subject_on', 'design_subject_case', 'storyboard_identity_only', 'storyboard_ending'):
            if key in body:
                control[key] = body[key]
    return control


class ConfirmationFeedbackProvider:
    async def ainvoke(self, messages):
        submission = json.loads(messages[1].content)
        text = submission['input']
        if text == '为什么要核对分身？':
            result = {'intent': 'answer', 'reply': '两镜都引用了分身，它们应采用同一身份。'}
        elif text == '把镜头四至六都改成固定机位':
            result = {'intent': 'expand', 'change': {'kind': 'change_shooting', 'shot_ids': ['s4', 's5', 's6'],
                                                     'direction': '镜头四至六使用固定机位'}}
        elif text == '为什么建议固定机位？':
            result = {'intent': 'answer', 'reply': '固定机位保留已准备的前门角色依据。'}
        elif text == '为什么要重做全部镜头？':
            result = {'intent': 'answer', 'reply': '补漏对象名称超出当前草案的局部纠错能力。'}
        elif text == '把前门和后门都改成固定机位。':
            result = {'intent': 'expand', 'change': {'kind': 'change_shooting', 'shot_ids': ['front', 'back'],
                                                  'direction': '两个镜头都使用固定机位'}}
        else:
            result = {'intent': 'revise'}
        return AIMessage(content=json.dumps(result, ensure_ascii=False))


class HarnessProvider(BaseChatModel):
    """Respond to the real harness at the model boundary."""

    # 原文夹具只接受纯文本，不能先向分镜工具通道发送一次会被拒的请求。
    tools_available: bool = not bool(os.getenv("CANVAS_TEST_SOURCE_REVIEW"))
    _controlled: ControlledModel = PrivateAttr()

    def __init__(self, **params):
        super().__init__(callbacks=params.get('callbacks') if os.getenv('CANVAS_TEST_SOURCE_REVIEW') else None)
        self._controlled = ControlledModel(**params, interactive_fixture=True)

    @property
    def _llm_type(self) -> str:
        return 'controlled-storyboard-provider'

    def bind_tools(self, tools, **kwargs):
        return self.bind(tools=tools, **kwargs)

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        if (os.getenv('CANVAS_BROWSER_ANALYSIS')
                and not messages[1].content.startswith('## 一致性检查结果')):
            control['classification_tools'] = [tool['function']['name'] for tool in kwargs.get('tools', [])]
            control['classification_prompt'] = messages[0].content
            return ChatResult(generations=[ChatGeneration(message=self._controlled.invoke(messages))])
        if '你负责整章原文分析' in messages[0].content:
            response = self._controlled.invoke(messages)
            message = AIMessage(content=response.content, response_metadata={'finish_reason': 'stop'})
            return ChatResult(generations=[ChatGeneration(message=message)])
        if kwargs.get('tools'):
            control['harness_invocations'] = control.get('harness_invocations', 0) + 1
            inputs = json.loads(next(message.content for message in reversed(messages) if message.type == 'human'))
            if (control.get('local_review') or {}).get('batch'):
                if any(message.type == 'tool' for message in messages):
                    message = AIMessage(content='已保留问题。')
                else:
                    suggestion = '机位保持不动' if inputs.get('answer') else '固定机位'
                    message = AIMessage(content='', tool_calls=[{'id': 'camera', 'name': 'ask_storyboard_question',
                        'args': {'issue': 0, 'question': '是否固定机位？', 'suggestion': suggestion, 'independent': [2]}}])
            elif control.get('local_review') and len(inputs['issues']) == 2 and not any(message.type == 'tool' for message in messages):
                message = AIMessage(content='', tool_calls=[{'id': 'early-question', 'name': 'ask_storyboard_question',
                    'args': {'issue': 1, 'question': '保留全景吗？', 'suggestion': '保留全景'}}])
            elif control.get('local_review') and not any(
                    message.type == 'tool' and message.tool_call_id == 'local-review' for message in messages):
                message = AIMessage(content='', usage_metadata=control['local_review'].get('deplete'),
                    tool_calls=[{'id': 'local-review', 'name': 'repair_storyboard_issue',
                    'args': {'issue': 0, 'approach': '保持原地，固定机位切近'}}])
            elif control.get('question_kind') and inputs.get('answer'):
                message = AIMessage(content='保留其他设计。')
            elif control.get('question_kind') and not any(message.type == 'tool' for message in messages):
                message = AIMessage(content='', tool_calls=[{'id': 'choose-camera', 'name': 'ask_storyboard_question',
                    'args': {'issue': 0, 'question': '前门的镜头使用固定机位吗？', 'suggestion': '保持原地，固定机位切近',
                             'alternatives': [{'kind': 'change_shooting', 'shot_ids': ['group'], 'direction': '保持静止，切到近景'},
                                              {'kind': 'change_reference', 'shot_ids': ['group'], 'reference_ids': ['missing']} ]}}])
            elif storyboard_planning_fixture:
                if inputs.get('production_conflicts') and not inputs.get('answer') and not any(
                        message.type == 'tool' for message in messages):
                    message = AIMessage(content='', tool_calls=[{'id': 'capability-question', 'name': 'ask_storyboard_question',
                        'args': {'issue': 0, 'question': '是否改为切镜？', 'suggestion': '在站定处切镜',
                                 'change': {'kind': 'split', 'shot_ids': ['conversation'],
                                            'excerpts': ['兄弟走到桌边站定。', '两人面对面交谈。'], 'seconds': [5, 5]}}}])
                else:
                    message = AIMessage(content='已保留当前设计。')
            elif any(any(marker in issue.get('requirements', '') for marker in (
                    '补漏对象名称必须来自原文', '镜头参与对象必须明确存在', '设计 shot:front:design:action')) for issue in inputs.get('issues', [])):
                message = AIMessage(content='已保留草案。')
            elif not any(message.type == 'tool' for message in messages) and any(
                    '设计 scene:design:shared-blocking' in issue.get('requirements', '') for issue in inputs.get('issues', [])):
                message = AIMessage(content='', tool_calls=[{'id': 'guess-shared-scope', 'name': 'repair_storyboard_issue',
                    'args': {'issue': 0, 'approach': '将共享走位的范围限制到前门镜头'}}])
            elif any(message.type == 'tool' for message in messages):
                message = AIMessage(content='已处理问题。')
            elif (inputs.get('answer') or {}).get('action') == 'reject':
                message = AIMessage(content='已保留草案。')
            elif answer := inputs.get('answer'):
                assert answer['opinion'] == '保持原地，固定机位切近'
                message = AIMessage(content='', tool_calls=[{'id': 'browser-repair', 'name': 'repair_storyboard_issue',
                    'args': {'issue': 0, 'approach': answer['opinion']}}])
            else:
                message = AIMessage(content='', tool_calls=[{'id': 'browser-question', 'name': 'ask_storyboard_question',
                    'args': {'issue': 0, 'question': '前门的镜头使用固定机位吗？', 'suggestion': '保持原地，固定机位切近'}}])
            return ChatResult(generations=[ChatGeneration(message=message)])
        response = self._controlled.invoke(messages, **kwargs)
        metadata = {}
        if os.getenv("CANVAS_TEST_SOURCE_REVIEW") and messages[1].content.startswith("## 一致性检查结果"):
            deadline = monotonic() + 20
            while control.get("report_mode") == "hold-repair" and monotonic() < deadline:
                sleep(.03)
            if control.get("report_mode") == "truncate-repair":
                metadata["finish_reason"] = "length"
        usage = control.get('budget_usage') if control.get('budget_usage') and 'prompt_unit' in json.loads(messages[1].content) else None
        if fixture := os.getenv('CANVAS_TEST_SOURCE_USAGE'):
            usage = json.loads(fixture)
        return ChatResult(generations=[ChatGeneration(message=AIMessage(content=response.content, usage_metadata=usage, response_metadata=metadata))])


def controlled_model(**params):
    from app.services.directing.task_budget import active_budget
    # 整章分析和划分时的缺口补分析都通过真实的 Deep Agents 入口。
    if getattr(active_budget.get(), 'kind', None) in ('chapter_analysis', 'directing_divide'):
        return HarnessProvider(**params)
    # 联验时章节分析已走上方代理入口，独立画布试拍使用普通文字流。
    if os.getenv('CANVAS_BROWSER_TRIAL_TEXT'):
        return ControlledModel(**params)
    if os.getenv("CANVAS_TEST_SOURCE_REVIEW") or os.getenv('CANVAS_BROWSER_ANALYSIS'):
        return HarnessProvider(**params)
    if params.get('streaming') and params.get('callbacks') and 'http_async_client' in params:
        return HarnessProvider(**params)
    return ControlledModel(**params)


@asynccontextmanager
async def lifespan(_app):
    if not (portrait_fixture and os.getenv("PORTRAIT_TEXT_HTTP")) and not os.getenv("CANVAS_DIRECT_CHECK"):
        worker_module.build_langchain_chat = controlled_model
    elif os.getenv('CANVAS_DIRECT_CHECK') and os.getenv('CANVAS_BROWSER_ANALYSIS'):
        # 联验章节分析和产物验收时，视觉模型继续走受控 HTTP 端。
        build_chat = worker_module.build_langchain_chat

        def combined_model(**params):
            if params.get('model') == 'qwen3-vl-plus':
                return build_chat(**params)
            return controlled_model(**params)

        worker_module.build_langchain_chat = combined_model
    from app.services.directing import storyboard_confirmation_feedback
    storyboard_confirmation_feedback.build_langchain_chat = lambda **_: ConfirmationFeedbackProvider()
    original_script = worker_module.generate_script_result

    def controlled_script(kind, *args):
        if kind == 'directing_storyboard' and control.get('legacy_storyboard_disabled'):
            control['legacy_storyboard_attempts'] = control.get('legacy_storyboard_attempts', 0) + 1
            raise AssertionError('The old storyboard extraction Agent is disabled')
        return original_script(kind, *args)

    worker_module.generate_script_result = controlled_script
    from app.services.generation_canvas import stream
    original_stream = stream.stream_events
    async def controlled_stream(*args, **kwargs):
        # Real persistent stream; faults live only at the HTTP transport boundary.
        control['stream_connections'] += 1
        epoch = control['disconnect_epoch']
        async for chunk in original_stream(*args, **kwargs):
            if epoch != control['disconnect_epoch']:
                return
            yield chunk
            if control['duplicate_next'] and chunk.startswith('id:'):
                control['duplicate_next'] = False
                yield chunk
    stream.stream_events = controlled_stream
    client = None
    if portrait_fixture or storyboard_video_fixture or os.environ.get('CANVAS_BROWSER_STORYBOARD_REFERENCES') == '1':
        import httpx

        async def media_provider(request):
            if os.getenv('CANVAS_EXTERNAL_UNKNOWN') and request.url.host == 'video.test':
                calls = control['media_calls']
                if request.method == 'POST':
                    control['video_posts'].append(request.url.path)
                    body = json.loads(request.content)
                    calls.append(body)
                    if len(calls) <= 2:
                        raise httpx.ReadError('accepted before disconnect')
                    return httpx.Response(200, json={'data': {'id': 'remote-3'}})
                params = dict(request.url.params)
                control.setdefault('video_queries', []).append(params)
                rows = []
                for i, body in enumerate(calls, 1):
                    key = body['options']['external_task_id']
                    remote = f'remote-{i}'
                    if i != 2 and params in ({'external_task_ids': key}, {'task_ids': remote}):
                        rows.append({'id': remote, 'external_id': key, 'status': 'succeeded',
                                     'outputs': [{'type': 'video', 'url': f'https://media.test/{remote}.mp4'}]})
                return httpx.Response(200, json={'data': rows})
            if request.method == "POST" and request.url.host == "video.test":
                control["video_posts"].append(request.url.path)
            if os.getenv('CANVAS_DIRECT_CHECK') and request.url.path.endswith('/chat/completions'):
                from base64 import b64decode
                from io import BytesIO
                from PIL import Image
                parts = json.loads(request.content)['messages'][1]['content']
                if isinstance(parts, str):
                    payload = json.loads(parts)
                    evidence = {'submitted_excerpt': payload.get('text') or payload['output_text']}
                else:
                    payload = json.loads(parts[0]['text'])
                    if 'left' in payload or 'materials' in payload:
                        return group_check_reply(payload, parts[1:])
                    evidence = {'visible_evidence': '背景颜色可见'}
                    if len(parts) == 2 and parts[1]['type'] == 'video_url':
                        payload['pixels'], payload['audio'], _ = inspect_check_media(parts[1:])
                        evidence.update(evidence_start_ms=0, evidence_end_ms=1000)
                    else:
                        payload['pixels'] = [Image.open(BytesIO(b64decode(part['image_url']['url'].split(',')[1]))).getpixel((0, 0))
                                             for part in parts[1:]]
                control['check_calls'].append(payload)
                while control.get('hold_file_check') and not control['check_release']:
                    await asyncio.sleep(0.05)
                outcome = 'nonconforming' if payload.get('pixels') == [(0, 128, 128)] and not os.getenv('CANVAS_HISTORY_CHECK') else 'risk'
                results = [{'item_id': item['item_id'], 'outcome': outcome, 'message': '核对材料',
                            'suggestion': '保留原件', **evidence} for item in payload['requirements']]
                if os.getenv('CANVAS_JUDGMENT_CHECK'):
                    results = judgment_results(payload['requirements'])
                if payload.get('pixels') and len(results) == 2 and os.getenv('CANVAS_BROWSER_ASSISTANT_PROVIDER'):
                    results[1].update(message='未选花纹问题', suggestion='未选花纹建议', visible_evidence='未选花纹证据')
                return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {
                    'role': 'assistant', 'content': json.dumps({'results': results})}}]})
            if portrait_fixture and not (storyboard_video_fixture and request.url.host in ('video.test', 'media.test')):
                from base64 import b64encode
                from io import BytesIO
                from PIL import Image

                # 旧版、切换后和重启后的 Worker 共用测试进程持有的提供方和请求账本。
                if port := os.getenv('PORTRAIT_LOCAL_PORT'):
                    async with httpx.AsyncClient(trust_env=False) as local:
                        response = await local.request(
                            request.method, f'http://127.0.0.1:{int(port)}{request.url.path}', content=request.content,
                        )
                        return httpx.Response(response.status_code, content=response.content)
                if cutover:
                    assert request.url.host == 'fixture.test'
                    if cutover == 'vidu' and request.url.path.endswith('/cancel'):
                        remote = request.url.path.split('/')[-2]
                        assert request.method == 'POST' and json.loads(request.content) == {'id': remote}
                        reply = control['media_cancel_reply']
                        control['media_calls'].append({'cancel': remote, 'reply': reply})
                        if reply == 'lost':
                            raise httpx.ReadError('controlled cancellation response loss', request=request)
                        if reply == 'accepted':
                            return httpx.Response(202)
                        return httpx.Response(200, json={'state': 'cancelled'})
                    if request.method == 'POST':
                        # 跨进程切换服务时，由旅程提供旧提供方的编号起点，避免重复编号和图片。
                        remote = 'remote-' + str(int(os.getenv('PORTRAIT_REMOTE_OFFSET', '0')) + len(control['media_calls']))
                        call = {'submit': remote}
                        if cutover == 'kling' or (cutover == 'resume' and os.getenv('PORTRAIT_TAKEOVER')):
                            call['body'] = json.loads(request.content)
                        control['media_calls'].append(call)
                        if reply := control.pop('media_submit_reply', None):
                            call.update(reply=reply, body=json.loads(request.content))
                            if reply == 'lost':
                                raise httpx.ReadError('controlled submission response loss', request=request)
                            if reply == 'held_timeout':
                                # Keep the outbound request open while a maintenance client checks the same input.
                                while control['media_hold']:
                                    await asyncio.sleep(.02)
                                call['returned'] = True
                            if reply in ('timeout', 'held_timeout'):
                                raise httpx.ReadTimeout('controlled submission timeout', request=request)
                            if reply == 'missing':
                                return httpx.Response(200, json={'code': 0, 'data': {}})
                            if reply == 'malformed':
                                return httpx.Response(200, json={'task_id': {'invalid': True}})
                            if reply == 'long':
                                return httpx.Response(200, json={'task_id': 'a' * 256})
                            if reply == 'reject':
                                return httpx.Response(400, json={'message': 'controlled refusal'})
                        if cutover == 'vidu':
                            assert request.url.path.endswith('/ent/v2/reference2image')
                            return httpx.Response(200, json={'task_id': remote})
                        if control.pop('media_fail_next', False):
                            return httpx.Response(200, json={'code': 0, 'data': {}})
                        return httpx.Response(200, json={'code': 0, 'data': {'id': remote}})
                    if request.url.path.endswith('.png'):
                        from hashlib import sha256
                        image = BytesIO()
                        Image.new('RGB', (80 + int(request.url.path.split('-')[1][:-4]), 96), 'teal').save(image, 'PNG')
                        control['media_calls'].append({'download': request.url.path, 'digest': sha256(image.getvalue()).hexdigest()})
                        if reply := control.pop('media_download_reply', None):
                            control['media_calls'][-1]['reply'] = reply
                            if reply == 'lost':
                                raise httpx.ReadError('controlled download interruption', request=request)
                            if reply == 'truncated':
                                return httpx.Response(200, content=image.getvalue()[:36], headers={'content-type': 'image/png'})
                            return httpx.Response(410)
                        return httpx.Response(200, content=image.getvalue(), headers={'content-type': 'image/png'})
                    if cutover == 'vidu':
                        remote = request.url.path.split('/')[-2]
                        assert request.url.path.endswith('/creations')
                        control['media_calls'].append({'poll': remote, 'ready': not control['media_hold']})
                        if control['media_hold']:
                            return httpx.Response(200, json={'state': 'processing'})
                        return httpx.Response(200, json={'state': 'success', 'creations': [
                            {'url': f'https://fixture.test/{remote}.png'}]})
                    remote = request.url.params['task_ids']
                    call = {'poll': remote}
                    control['media_calls'].append(call)
                    if control.get('hold_first_poll') and not any(c.get('held') for c in control['media_calls'][control.get('hold_poll_start', 0):]):
                        # 只延迟旧执行者的一次 HTTP 响应，新执行者仍能按同一远端号查询。
                        call['held'] = True
                        while control['hold_first_poll']:
                            await asyncio.sleep(.02)
                        call['returned'] = True
                    elif control.get('hold_next_poll'):
                        call['next'] = True
                        while control['hold_next_poll']:
                            await asyncio.sleep(.02)
                        call['returned'] = True
                    job = {'id': remote, 'status': 'processing'}
                    if reply := control.pop('media_poll_reply', None):
                        call['reply'] = reply
                        job.update(status='failed', message='controlled generation failure')
                        if reply == 'mismatched':
                            job['id'] = 'different-remote'
                    elif not control['media_hold']:
                        job.update(status='succeeded', outputs=[{'type': 'image', 'url': f'https://fixture.test/{remote}.png'}])
                    return httpx.Response(200, json={'data': [job]})
                assert request.method == 'POST' and request.url.host == 'fixture.test'
                payload = json.loads(request.content)
                if os.getenv("PORTRAIT_TEXT_HTTP") and request.url.path.endswith("/chat/completions"):
                    control["calls"].append(payload)
                    if control["fail_next"]:
                        control["fail_next"] = False
                        return httpx.Response(400, json={"error": {"message": "controlled text failure"}})
                    extract = "提取基础外貌" in payload["messages"][0]["content"]
                    message = {"role": "assistant", "content": "清瘦，短发" if extract else "清瘦，利落短发"}
                    return httpx.Response(200, json={"id": "controlled", "model": payload["model"],
                        "choices": [{"index": 0, "message": message, "finish_reason": "stop"}]})
                call = {'path': request.url.path, 'body': payload}
                control['media_calls'].append(call)
                if control.pop('media_submit_reply', None) == 'lost':
                    raise httpx.ReadError('controlled submission response loss', request=request)
                if control['media_fail_next']:
                    control['media_fail_next'] = False
                    return httpx.Response(400, json={'error': {'message': 'controlled image failure'}})
                views = os.environ.get('CANDIDATE_VIEWS') == '1'
                front = payload.get('prompt', '').endswith('视角：正面')
                back = os.getenv('CANDIDATE_PARTIAL') and payload.get('prompt', '').endswith('视角：背面')
                if back and sum(
                    call['body'].get('prompt') == payload['prompt'] for call in control['media_calls']
                ) == 1:
                    return httpx.Response(400, json={'error': {'message': 'controlled back refusal'}})
                # 同角度并发时按实收顺序区分原件，按所选提示词独立放行。
                ordinal = len(control['media_calls'])
                while ((control['media_hold'] and (not views or front))
                       or payload.get('prompt') in control.get('media_hold_prompts', [])):
                    await asyncio.sleep(.02)
                result = BytesIO()
                look = '雪夜' in payload.get('prompt', '')
                if views:
                    Image.new('RGB', (91 if front else 93 if back else 92, 96), 'navy' if front else 'teal').save(result, 'PNG')
                elif os.environ.get('LOOK_ANGLE_FIXTURE') == '1':
                    Image.new('RGB', (80 + ordinal, 96), (0, ordinal * 40, 80)).save(result, 'PNG')
                else:
                    Image.new('RGB', (72 if look else 64, 96), 'navy' if look else 'teal').save(result, 'PNG')
                response_body = {'data': [{'b64_json': b64encode(result.getvalue()).decode()}]}
                if os.environ.get('RECORD_IMAGE_DIGEST') == '1':
                    from hashlib import sha256
                    call['digest'] = sha256(result.getvalue()).hexdigest()
                    if os.getenv('CANVAS_IMAGE_PAIR') and payload.get('n') == 2:
                        second = BytesIO()
                        Image.new('RGB', (64, 96), 'olive').save(second, 'PNG')
                        data = second.getvalue()
                        if control.get('truncate_second_image'):
                            data = data[:40]
                        response_body['data'].append({'b64_json': b64encode(data).decode()})
                        call['second_digest'] = sha256(data).hexdigest()
                if os.getenv('PORTRAIT_TEST_BILLING') == '1':
                    usage = {'input_tokens': 30, 'output_tokens': 10, 'total_tokens': 40}
                    response_body['usage'] = usage
                    charge = {'request': ordinal, 'images': payload['n'], 'usage': usage}
                    control.setdefault('image_charges', []).append(charge)
                return httpx.Response(200, json=response_body)
            if storyboard_video_fixture and request.url.host == 'video.test' and request.url.path.endswith('/cancel'):
                remote = request.url.path.split('/')[-2]
                assert request.method == 'POST' and json.loads(request.content) == {'id': remote}
                control.setdefault('video_cancellations', []).append(remote)
                return httpx.Response(202 if control.get('media_cancel_reply') == 'accepted' else 204)
            if storyboard_video_fixture and request.method == 'POST':
                control['media_calls'].append({'path': request.url.path, 'body': json.loads(request.content)})
                if control['media_fail_next']:
                    control['media_fail_next'] = False
                    return httpx.Response(400, json={'message': 'controlled media failure'})
            if storyboard_video_fixture and request.url.host == 'video.test':
                if request.method == 'POST':
                    reply = control.pop('media_submit_reply', None)
                    if reply == 'hold':
                        control['media_hold'] = True
                    remote = 'storyboard-video'
                    if control.get('media_cancel_reply') or control.get('archive_pending'):
                        remote += '-' + str(len(control['media_calls']))
                    if json.loads(request.content).get('prompt') in control.get('media_hold_prompts', []):
                        remote = 'held-video-' + str(len(control['media_calls']))
                    while control['media_hold']:
                        await asyncio.sleep(.02)
                    if reply == 'lost':
                        raise httpx.ReadError('controlled submission response loss', request=request)
                    return httpx.Response(200, json={'task_id': remote})
                control.setdefault('video_queries', []).append(request.url.path)
                if interrupt_archive('poll'):
                    raise httpx.ReadError('poll interrupted', request=request)
                remote = request.url.path.split('/')[-2]
                if control.get('hold_first_poll') and control.get('held_video') != remote:
                    # 轮询可能先于浏览器读到旧提交完成。只在实际接管任务时重置完成信号。
                    control.update(held_video=remote)
                    while control['hold_first_poll']:
                        await asyncio.sleep(.02)
                if remote.startswith('held-video-'):
                    prompt = control['media_calls'][int(remote.split('-')[-1]) - 1]['body']['prompt']
                    if prompt in control.get('media_hold_prompts', []):
                        return httpx.Response(200, json={'state': 'processing'})
                while (control.get('media_poll_reply') == 'hold_cancelled'
                       and any(remote in request.url.path for remote in control.get('video_cancellations', []))):
                    await asyncio.sleep(.02)
                return httpx.Response(200, json={'status': 'succeeded', 'creations': [{'url': 'https://media.test/storyboard.mp4'}]})
            if storyboard_video_fixture and request.url.host == 'media.test':
                control.setdefault('video_downloads', []).append(request.url.path)
                while control.get('hold_download'):
                    await asyncio.sleep(.02)
                if interrupt_archive('download'):
                    raise httpx.ReadError('download interrupted', request=request)
                return httpx.Response(200, content=Path(storyboard_video_fixture).read_bytes(),
                                      headers={'Content-Type': 'video/mp4'})
            assert request.method == 'POST' and request.url.host == 'fixture.test'
            if os.getenv('CANVAS_FREE_TRIAL_IMAGES') == '1':
                from base64 import b64encode
                from io import BytesIO
                from PIL import Image, ImageDraw

                payload = json.loads(request.content)
                assert payload['size'] == '1024x1024' and payload['n'] in (1, 3)
                images = []
                for index in range(payload['n']):
                    # 试做和重做使用不同底色，白条从左到右表示结果位置。
                    image = Image.new('RGB', (1024, 1024), 'navy' if payload['n'] == 1 else 'teal')
                    x = 128 + index * 320
                    ImageDraw.Draw(image).rectangle((x, 256, x + 127, 767), fill='white')
                    buffer = BytesIO()
                    image.save(buffer, 'PNG')
                    images.append({'b64_json': b64encode(buffer.getvalue()).decode()})
                return httpx.Response(200, json={'data': images})
            if os.getenv('CANVAS_SINGLE_FRAME') == '1' or (storyboard_video_fixture and json.loads(request.content).get('n') == 3):
                from base64 import b64encode
                from io import BytesIO
                from PIL import Image

                # Different pixels make an accidental first-result substitution observable.
                count = json.loads(request.content)['n']
                assert count == (2 if os.getenv('CANVAS_SINGLE_FRAME') == '1' else 3)
                images = []
                colors = ('navy', 'teal', 'gold')
                if os.getenv('CANVAS_HISTORY_CHECK'):
                    control['image_batch'] = control.get('image_batch', 0) + 1
                    colors = [(control['image_batch'], index, 128) for index in range(count)]
                for color in colors[:count]:
                    buffer = BytesIO()
                    Image.new('RGB', (640, 360), color).save(buffer, 'PNG')
                    data = buffer.getvalue()
                    if control.get('truncate_second_image') and len(images) == 1:
                        data = data[:40]
                    images.append({'b64_json': b64encode(data).decode()})
                return httpx.Response(200, json={'data': images})
            return httpx.Response(200, json={'data': [{'b64_json': 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGP4/x8AAwAB//wl3FEAAAAASUVORK5CYII='}]})

        client = httpx.AsyncClient(transport=httpx.MockTransport(media_provider))
    # A held provider request occupies the one real submit slot, leaving another task queued.
    def create_worker():
        options = {}
        if os.getenv("CHAPTER_IDENTITY_TEST"):
            from app.api.identity import get_identity_provider
            from app.api.permissions import get_permission_policy
            options.update(identity_provider=_app.dependency_overrides[get_identity_provider](),
                           policy=_app.dependency_overrides[get_permission_policy]())
        if os.getenv('CANVAS_BATCH_LIMIT'):
            return TaskWorker(sessions, client=client, limits=WorkerLimits(text=1), **options)
        return TaskWorker(sessions, client=client, limits=WorkerLimits(submit=1) if storyboard_video_fixture else None,
                          **options)

    worker = create_worker()
    # 在真实回执事务提交后、同步线程拿回响应前注入退出，浏览器只通过公开任务结果验收。
    from sqlalchemy import event
    from sqlalchemy.orm import Session
    from app.models.task import Task

    if database_url and storyboard_video_fixture:
        from sqlalchemy.exc import OperationalError
        from app.models.generation_canvas import CanvasResultSet

        @event.listens_for(CanvasResultSet, 'after_insert')
        def interrupt_publication(*_):
            if interrupt_archive('publish'):
                if control.pop('pause_on_publish', False):
                    control['pause_worker'] = True
                raise OperationalError(None, None, OSError('publication interrupted'))

    if database_url and os.getenv('CANVAS_BROWSER_DELIVERY_FAILURE') == '1':
        from sqlalchemy.exc import OperationalError

        # 单次故障发生在本轮真实 SQL 执行后、提交前，交由业务事务负责回滚。
        writes = {'pair': 'UPDATE shooting_plans SET', 'canvas': 'UPDATE generation_canvases SET',
                  'usage': 'INSERT INTO file_usages ', 'receipt': 'INSERT INTO plan_delivery_receipts '}

        @event.listens_for(engine.sync_engine, 'after_cursor_execute')
        def interrupt_delivery(_conn, _cursor, statement, _params, _context, _many):
            stage = control.get('delivery_fault')
            if stage in writes and statement.startswith(writes[stage]):
                control.pop('delivery_fault')
                raise OperationalError(statement, None, Exception(1213, 'controlled delivery deadlock'))

    if os.getenv('CANVAS_BROWSER_ROLLBACK_PLAN') == '1':
        from app.models.studio_projects import ShootingPlan

        @event.listens_for(Session, 'after_flush')
        def reject_first_pair_delete(session, _context):
            # 两侧 DELETE 都已发出，提交前让真实事务回滚一次。
            if not control.get('pair_rollback') and any(
                    isinstance(row, ShootingPlan) and row.first_delivery for row in session.deleted):
                control['pair_rollback'] = True
                raise RuntimeError('controlled paired deletion rollback')

    @event.listens_for(Session, 'after_flush')
    def arm_interruption(session, _context):
        if control.get('interrupt_received'):
            for row in session.dirty:
                if isinstance(row, Task) and (row.storyboard_interaction or {}).get('request_state') == 'received':
                    session.info['interrupt_task'] = row.id

    @event.listens_for(Session, 'after_commit')
    def interrupt_received(session):
        if task_id := session.info.pop('interrupt_task', None):
            control.update(interrupt_received=False, restart_worker=True, pause_worker=True)
            worker.jobs[task_id].cancel()

    late_jobs = []

    async def tick():
        nonlocal worker
        while True:
            restart = control.pop('restart_worker', False)
            if restart:
                if restart == 'before_send':
                    # 领取已提交、执行协程尚未启动时模拟退出，下一进程按正常启动流程核实。
                    dispatch = asyncio.create_task(worker.tick())
                    while not worker.jobs and not dispatch.done():
                        await asyncio.sleep(0)
                    for job in worker.jobs.values():
                        job.cancel()
                    await dispatch
                jobs = list(worker.jobs.values())
                if restart in ('takeover', 'takeover_submit'):
                    # 暂扣旧请求的提交回执或轮询结果，直到接管后主动放行。
                    phase = 'submit' if restart == 'takeover_submit' else 'poll'
                    assert len(jobs) == 1 and list(worker.phases.values()) == [phase]
                    control['late_worker_done'] = False
                    late_jobs.extend(jobs)
                    jobs[0].add_done_callback(lambda _: control.update(late_worker_done=True))
                else:
                    for job in jobs:
                        job.cancel()
                    await asyncio.gather(*jobs, return_exceptions=True)
                worker.text_pool.shutdown(wait=False)
                worker = create_worker()
                async with sessions.begin() as db:
                    await TaskService(db).interrupt_previous_workers(worker_id=worker.worker_id)
                control['restarts'] = control.get('restarts', 0) + 1
            async with worker_tick:
                if not control.get("pause_worker"):
                    await worker.tick()
            await asyncio.sleep(.05)
    # 生成后准备验收依赖完整 Worker 循环，单独 tick 不调度审看。
    runner = asyncio.create_task(worker.run() if os.getenv('CANVAS_BROWSER_ASSISTANT_REVIEW') else tick())
    def report_worker_failure(future):
        if not future.cancelled() and future.exception():
            import traceback
            traceback.print_exception(future.exception())
            control['worker_error'] = str(future.exception())
    runner.add_done_callback(report_worker_failure)
    try:
        yield
    finally:
        runner.cancel()
        pending = [*worker.jobs.values(), *late_jobs]
        for job in pending:
            job.cancel()
        await asyncio.gather(runner, *pending, return_exceptions=True)
        worker.text_pool.shutdown(wait=False)
        if client is not None:
            await client.aclose()
        await engine.dispose()


async def prepare():
    from app.bootstrap import bootstrap_all_registries
    bootstrap_all_registries()
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async with sessions.begin() as db:
        db.add(Project(tenant_id='default', id=project_id, name='文本流画布项目', style='真人都市'))
        assistant = os.environ.get('CANVAS_BROWSER_ASSISTANT_PROVIDER')
        db.add(Provider(tenant_id='default', id=provider_id, provider_key='openai', name=provider_id, api_key='fixture-private',
                        base_url=assistant or 'https://fixture.test/v1'))
        await db.flush()
        if os.getenv('CANVAS_TEST_ACTOR_HISTORY'):
            from hashlib import sha256
            from app.models.directing import Sequence
            from app.models.studio_projects import Chapter
            text = '林渡转身。'
            version = sha256(text.encode()).hexdigest()
            digest = sha256(f'{version}:0:{text}'.encode()).hexdigest()
            db.add(Chapter(id='history-chapter', project_id=project_id, index=1, title='旧场次', raw_text=text))
            await db.flush()
            db.add(Sequence(id='history-scene', chapter_id='history-chapter', position=0, title='旧场次',
                            source_start=0, source_end=len(text), source_text=text,
                            source={'kind': 'chapter', 'reference': 'history-chapter', 'version': version},
                            object_preparation={'revision': 1, 'source_digest': digest, 'source_version': version, 'objects': [
                                {'id': 'lin', 'kind': 'character', 'name': '林渡', 'description': '青年',
                                 'excerpt': text, 'span': {'start': 0, 'end': len(text)}}]}))
        if os.getenv("CANVAS_TEST_LEGACY_ACTOR"):
            from app.models.studio_assets import Actor
            db.add(Actor(tenant_id="default", id="legacy-converted", origin="project",
                         source_kind="character", source_id="legacy-role", name="转化旧档"))
            db.add(Actor(tenant_id="default", id="legacy-upload", origin="upload",
                         name="上传旧档", supplementary_info="旧档蓝痣", age_appearance="四十七岁"))
            if os.getenv("CANVAS_TEST_LEGACY_ACTOR") == "reuse":
                db.add(Actor(tenant_id="default", id="legacy-pending", origin="project",
                             source_kind="character", source_id="legacy-role", name="待确认旧档", hair="旧黑发"))
                db.add(Actor(tenant_id="default", id="legacy-active", origin="project",
                             source_kind="character", source_id="legacy-role", name="已确认旧档",
                             hair="银发", age_appearance="中年", details_editable=True))
        if os.getenv("CANVAS_TEST_LEGACY_CHAPTERS"):
            from tests.legacy_chapters import legacy_chapters
            db.add_all(legacy_chapters(project_id))
            if os.getenv("CANVAS_TEST_LEGACY_CHAPTERS") == "facts":
                from tests.legacy_chapters import legacy_fact_record
                await db.flush()
                db.add(legacy_fact_record())
        if legacy_path := os.getenv('CANVAS_TEST_LEGACY_COPY'):
            from app.models.directing import StoryboardDraft
            from app.models.studio_projects import Chapter
            from app.models.task import Task
            assert not database_url
            data = json.loads(Path(legacy_path).read_text(encoding='utf8'))
            db.add(Chapter(id='planning', project_id=project_id, index=0, title='测试1',
                           canvas_serial=1, raw_text=data['raw_text']))
            await db.flush()
            for task in data.pop('tasks'):
                db.add(Task(initiator_user_id="admin", tenant_id="default", project_id=project_id, **task))
            video = dict(model_id='story-video-model', model_name='viduq2')
            for context in data['contexts'].values():
                context.update(video)
            db.add(StoryboardDraft(chapter_id='planning', stage='configure', name='测试1 · 画布 01',
                                   initial_video_model=video, **data))
        if os.getenv('CANVAS_DIRECT_CHECK'):
            db.add(Provider(tenant_id='default', id='vision', provider_key='aliyun_bailian', name='aliyun_bailian',
                            api_key='test', base_url='https://vision.test/compatible-mode/v1'))
            await db.flush()
            db.add(Model(id='view', name='qwen3-vl-plus', provider_id='vision', category='text'))
        db.add(Model(id=model_id, name=model_id if database_url else 'controlled-text', provider_id=provider_id, category='text',
                     params={'temperature': 0.2}, capability_profile={'tool_calling': {'declaration': 'supported'},
                         **({'image_inputs': {'declaration': 'supported'}} if os.getenv('CANVAS_ASSISTANT_FRAME') else {})} if assistant else
                     {'max_input_tokens': int(os.environ['CANVAS_TEST_INPUT_TOKENS'])} if os.getenv('CANVAS_TEST_INPUT_TOKENS') else None))
        # 章节交付的无参考分支也会显式选择视频型号核对分镜编号，不请求真实视频。
        if ((storyboard_video_fixture and not storyboard_planning_fixture) or storyboard_design_stacks
                or os.environ.get('CANVAS_BROWSER_STORYBOARD_REEXTRACT') == '1'
                or os.environ.get('CANVAS_TEST_CONTEXT') == '0'):
            video_key = 'kling' if os.getenv('CANVAS_EXTERNAL_UNKNOWN') else 'vidu'
            db.add(Provider(tenant_id="default", id='story-video-provider', provider_key=video_key, name=video_key, api_key='test', base_url='https://video.test'))
            await db.flush()
            db.add(Model(id='story-video-model', name='kling-4.0' if video_key == 'kling' else 'viduq2', category='video', provider_id='story-video-provider'))
        if storyboard_planning_fixture:
            db.add(Provider(tenant_id="default", id='planning-video-provider', provider_key='vidu', name='video', api_key='test',
                            base_url='https://video.test'))
            await db.flush()
            db.add_all([Model(id='planning-default', name='viduq2', category='video', provider_id='planning-video-provider',
                              capability_profile={'video_modes': {mode: {'duration_by_resolution': {'720p': [5, 8]}}
                                  for mode in ('text_to_video', 'first_frame')}}),
                        Model(id='planning-alternate', name='viduq2-pro', category='video', provider_id='planning-video-provider')])
        if os.getenv('CANVAS_TEST_EMPTY_PROJECT') == '1':
            # 首章验收只配置默认文本模型，不能带入场次用的制作角色和图片。
            from app.models.llm import ModelSettings
            await db.flush()
            db.add(ModelSettings(tenant_id='default', id=1, default_text_model_id=model_id))
        elif os.environ.get('CANVAS_BROWSER_SCENE_OBJECTS') == '1':
            from base64 import b64decode
            from app.models.llm import ModelSettings
            from app.models.studio import Character, CharacterImage, FileItem
            await db.flush()
            image_model = None
            if portrait_fixture or os.environ.get('CANVAS_BROWSER_SCENE_STORYBOARD') == '1':
                image_model = 'story-image-model'
                if os.getenv('LOOK_LIMITS') == '1':
                    db.add(Model(id='single-image', name='gpt-image-1-mini', provider_id=provider_id, category='image',
                                 capability_profile={'image_modes': {'edit': {'max_reference_images': 1}}}))
                if cutover:
                    db.add(Provider(tenant_id='default', id='local-image', provider_key='vidu' if cutover == 'vidu' else 'kling', name='Local',
                                    api_key='fixture', base_url='https://fixture.test/v1'))
                    await db.flush()
                image_provider = 'local-image' if cutover else provider_id
                if assistant and os.getenv('CANVAS_DIRECT_CHECK') and not cutover:
                    image_provider = 'direct-image'
                    db.add(Provider(tenant_id='default', id=image_provider, provider_key='openai', name='Direct image',
                                    api_key='fixture', base_url='https://fixture.test/v1'))
                    await db.flush()
                db.add(Model(id=image_model, name='viduq2' if cutover == 'vidu' else 'kling-v3' if cutover else 'gpt-image-1',
                             provider_id=image_provider, category='image',
                             capability_profile={'image_modes': {'text_to_image': {'max_outputs': 3 if os.getenv('CANDIDATE_PARTIAL') else 2},
                                                                  'edit': {'max_outputs': 1}}}
                             if os.getenv('CANDIDATE_VIEWS') == '1' else None))
                await db.flush()
            if os.environ.get('CANVAS_BROWSER_STORYBOARD_SCOPE') == '1':
                db.add(Provider(tenant_id="default", id='scope-browser-vidu', provider_key='vidu', name='Scope video', api_key='fixture', base_url='https://fixture.test/v1'))
                await db.flush()
                db.add(Model(id='scope-browser-video', name='viduq2', provider_id='scope-browser-vidu', category='video'))
            db.add(ModelSettings(tenant_id='default', id=1, default_text_model_id=model_id, default_image_model_id=image_model))
            db.add(Character(id='object-browser-character', project_id=project_id, name='已有角色', style='真人都市'))
            db.add(FileItem(tenant_id='default', owner_user_id='admin', id='object-browser-image', type='image', name='已有角色图片', storage_key='files/asset.png',
                            content_type='image/png'))
            await db.flush()
            db.add(CharacterImage(character_id='object-browser-character', file_id='object-browser-image',
                                  is_primary=os.environ.get('CANVAS_TEST_CONTEXT') == '1'))
            if os.environ.get('CANVAS_TEST_CONTEXT') == '1':
                db.add(Character(id='costume-character', project_id=project_id, name='换装参考', style='真人都市'))
                db.add(FileItem(tenant_id='default', owner_user_id='admin', id='storyboard-library-image', type='image',
                                name='演员库图片', storage_key='files/library.png', content_type='image/png'))
                db.add(FileItem(tenant_id='default', owner_user_id='admin', id='costume-image', type='image', name='换装图片', storage_key='files/costume.png',
                                content_type='image/png'))
                await db.flush()
                db.add(CharacterImage(character_id='costume-character', file_id='costume-image', is_primary=True))
                Path(os.environ['CANVAS_BROWSER_MEDIA_STORAGE'], 'costume.png').write_bytes(b64decode(
                    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7WQAAAAASUVORK5CYII='))
                media = Path(os.environ['CANVAS_BROWSER_MEDIA_STORAGE'])
                (media / 'library.png').write_bytes((media / 'costume.png').read_bytes())
            Path(os.environ['CANVAS_BROWSER_MEDIA_STORAGE'], 'asset.png').write_bytes(b64decode(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7WQAAAAASUVORK5CYII='))

            if os.getenv('CANVAS_TEST_ACTOR_HISTORY') and os.getenv('CANVAS_TEST_CONTEXT') == '1':
                # 旧场次的原件也用于新选图，须通过实际解码并能区分来源。
                from PIL import Image
                for file_id, width, color in [('object-browser-image', 86, 'red'), ('costume-image', 92, 'blue')]:
                    item = await db.get(FileItem, file_id)
                    path = media / Path(item.storage_key).name
                    Image.new('RGB', (width, 96), color).save(path)
                    item.size_bytes = path.stat().st_size

    # Bootstrap and Uvicorn run on separate loops; no pooled MySQL connection may cross them.
    await engine.dispose()


if __name__ == '__main__':
    if os.getenv('CANVAS_BROWSER_PRIVATE_BUCKET') == '1':
        from app.config import settings
        import re

        if not parsed or not parsed.database or parsed.host != '127.0.0.1':
            raise ValueError('Private browser storage requires isolated local MySQL')
        # 既有演员和多图旅程保留原端口。其余文件保护旅程按票号隔离两段端口。
        if parsed.port in (27401, 27411) and re.fullmatch(r'jellyfish_check_s10b74_\w+', parsed.database):
            ticket, storage_port = 17, parsed.port + 4
        else:
            sample = re.fullmatch(r'jellyfish_check_s12b(1[89]|[2-6][0-9])_[0-9]+', parsed.database)
            if not sample or parsed.port != 33200 + int(sample[1]):
                raise ValueError('Expected a dedicated file protection database and port')
            ticket = int(sample[1])
            storage_port = 33224 if ticket == 20 else 39300 + ticket
        if (settings.s3_endpoint_url != f'http://127.0.0.1:{storage_port}'
                or settings.s3_bucket_name != f"jf{ticket}-{parsed.database.split('_')[-1].lower()}"
                or settings.s3_orphan_cleanup_scope):
            raise ValueError('Only a dedicated loopback fixture bucket is allowed')
        Path(os.environ['CANVAS_BROWSER_MEDIA_STORAGE']).mkdir(parents=True, exist_ok=True)

        if ticket in (30, 65):
            from app.core import storage
            from botocore.exceptions import ClientError

            put = storage.upload_file

            async def interrupted_put(*, key, **kwargs):
                # 首次写入前拒绝，第二次真实写入私有桶后丢失回执。
                generated = key.startswith('generated/')
                if generated and control.pop('fail_media_upload', False):
                    control['pause_worker'] = True
                    control['archive_faults'].append('upload')
                    raise ClientError({'Error': {'Code': 'ServiceUnavailable'}}, 'PutObject')
                await put(key=key, **kwargs)
                if generated and ticket == 65 and interrupt_archive("save"):
                    raise TimeoutError("archive acknowledgement lost")
                if generated and control.pop('media_upload_loss', False):
                    control['pause_worker'] = True
                    control['archive_faults'].append('save')
                    raise TimeoutError('archive acknowledgement lost')

            storage.upload_file = interrupted_put
    elif os.environ.get('CANVAS_BROWSER_MEDIA_STORAGE'):
        from app.core import storage
        media_dir = Path(os.environ['CANVAS_BROWSER_MEDIA_STORAGE'])
        media_dir.mkdir(parents=True, exist_ok=True)
        def object_path(key):
            return media_dir / (key if key.startswith('generated/') else Path(key).name)

        media_types = {}

        async def upload_file(*, key, data, **kwargs):
            """只替换外部对象存储 I/O，保留真实文件路由及服务。"""
            if control.get('fail_media_upload'):
                raise ClientError({'Error': {'Code': 'ServiceUnavailable'}}, 'PutObject')
            path = object_path(key)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data if isinstance(data, bytes) else data.read())
            if (os.getenv("CANVAS_DIRECT_CHECK") or os.getenv("CANVAS_ASSISTANT_FRAME") or control.get("archive_pending")) and kwargs.get("content_type"):
                media_types[key] = kwargs["content_type"]
            if key.startswith('generated/') and interrupt_archive('save'):
                raise TimeoutError('archive acknowledgement lost')
            if key.startswith('generated/') and control.pop('media_upload_loss', False):
                raise TimeoutError("controlled loss of storage acknowledgement")

        def readable_path(key, operation):
            path = object_path(key)
            if key == control.get('offline_media_key'):
                raise ClientError({'Error': {'Code': 'ServiceUnavailable'}}, operation)
            if key == control.get('unavailable_media_key') or not path.exists():
                raise ClientError({'Error': {'Code': 'NoSuchKey'}}, operation)
            return path

        async def download_file(*, key, max_bytes=None):
            return readable_path(key, "GetObject").read_bytes()[:max_bytes]

        async def copy_file_to(*, key, target):
            from shutil import copyfileobj
            with readable_path(key, 'GetObject').open('rb') as source:
                copyfileobj(source, target, length=1024 * 1024)

        async def delete_file(*, key):
            path = object_path(key).resolve()
            path.relative_to(media_dir.resolve())
            path.unlink(missing_ok=True)

        storage.delete_file = delete_file
        storage.upload_file = upload_file
        storage.download_file = download_file
        storage.copy_file_to = copy_file_to
        from botocore.exceptions import ClientError

        async def get_file_info(*, key):
            path = readable_path(key, 'HeadObject')
            return storage.StoredFileInfo(key=key, url='', size=path.stat().st_size,
                content_type=media_types.get(key, 'video/mp4' if path.suffix == '.mp4' else 'image/png'))

        storage.get_file_info = get_file_info
    # 同版本数据库的旧动态卡由旧版公开 API 制样，新进程只接管隔离库。
    if cutover != 'resume' and os.getenv('CANVAS_RESUME_HISTORY') != '1':
        asyncio.run(prepare())
        if os.getenv('CANVAS_BROWSER_PRIVATE_BUCKET') == '1':
            from app.core import storage
            names = ['asset.png']
            if os.environ.get('CANVAS_TEST_CONTEXT') == '1':
                names.extend(['costume.png', 'library.png'])
            for filename in names:
                data = Path(os.environ['CANVAS_BROWSER_MEDIA_STORAGE'], filename).read_bytes()
                asyncio.run(storage.upload_file(key='files/' + filename, data=data, content_type='image/png'))

    app.router.lifespan_context = lifespan
    app.dependency_overrides[get_db] = database
    if os.getenv('CHAPTER_IDENTITY_TEST'):
        from app.api.identity import get_identity_provider
        from app.core.identity import IdentityUnavailable, InvalidMembership, Principal, TenantMembership, UserIdentity, UnknownUser

        class BrowserIdentity:
            """仅隔离浏览器服务可通过控制接口切换可信主体。"""

            async def current(self):
                if control.get('membership_invalid'):
                    raise InvalidMembership
                subject = control.get('subject', ['default', 'admin'])
                if not subject:
                    raise IdentityUnavailable
                tenant, user = subject
                return Principal(user=UserIdentity(user_id=user, display_name=user.title()),
                                 membership=TenantMembership(tenant_id=tenant, is_tenant_admin=user in {"admin", "library-manager"}))

            async def resolve(self, *, tenant_id, user_id):
                principal = await self.current()
                if principal.membership.tenant_id != tenant_id or principal.user.user_id != user_id:
                    raise UnknownUser
                return principal

        from app.api.permissions import get_permission_policy
        from app.core.permissions import PermissionUnavailable, ProjectAccess, ProjectPermissionPolicy

        class BrowserPolicy(ProjectPermissionPolicy):
            async def allows(self, principal, action, resource):
                # 仅阻塞指定任务的执行授权，允许浏览器独立查看和取消，再返回迟到的授权结果。
                if action == "execute" and resource.kind == "task" and resource.resource_id == control.get("hold_execution"):
                    control["execution_checks"] = control.get("execution_checks", 0) + 1
                    async with asyncio.timeout(60):
                        while resource.resource_id == control.get("hold_execution") and control["execution_checks"] > control["allow_checks"]:
                            await asyncio.sleep(.05)
                if action in control.get("unavailable_actions", []):
                    control['unavailable_checks'] = control.get('unavailable_checks', 0) + 1
                    raise PermissionUnavailable
                if action == 'execute' and resource.kind == 'task' and resource.resource_id == control.get('denied_task'):
                    return False
                if resource.kind == 'chapter':
                    if resource.resource_id == control.get('denied_chapter'):
                        return False
                    if action == 'execute' and resource.resource_id == control.get('denied_execution'):
                        return False
                if action in control.get("denied_actions", []):
                    return False
                return await super().allows(principal, action, resource)

            async def access_for(self, principal, project_id):
                if project_id in control.get("unavailable_projects", []):
                    from app.core.permissions import PermissionUnavailable
                    raise PermissionUnavailable
                if project_id in control.get("denied_projects", []):
                    return ProjectAccess.NONE
                if principal.user.user_id == "reader" or control.get("read_only"):
                    return ProjectAccess.READ
                return ProjectAccess.OPERATE

        app.dependency_overrides[get_permission_policy] = BrowserPolicy
        app.dependency_overrides[get_identity_provider] = BrowserIdentity
    if os.getenv('STORY_ACCESS_TEST'):
        from app.api.permissions import get_permission_policy
        from app.core.permissions import SingleUserPermissionPolicy

        class StoryPolicy(SingleUserPermissionPolicy):
            async def allows(self, principal, action, resource):
                if resource.kind == 'project' and resource.project_id == control.get('denied_production_project'):
                    return False
                if resource.kind == 'story' and resource.project_id == control.get('denied_story_project'):
                    return False
                return await super().allows(principal, action, resource)

        app.dependency_overrides[get_permission_policy] = StoryPolicy
    uvicorn.run(app, host='127.0.0.1', port=int(os.environ.get('CANVAS_BROWSER_PORT', '8276')),
                timeout_graceful_shutdown=5)
