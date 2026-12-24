"""Run the six storyboard first-save checks with the configured live text model."""

import argparse
import asyncio
import json
import logging
import os
import re
import sqlite3
import subprocess
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory, mkdtemp

from dotenv import dotenv_values
from sqlalchemy import inspect
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.v1.routes.studio.chat_sessions import router as chat_actions
from app.dependencies import get_db
from app.models.llm import Model, ModelSettings, Provider
from app.models.task import Task
from app.task_worker import TaskWorker
from tests.chapter_save import save_chapter
from tests.canvas_urls import canvas_url
from tests.chat_events import CANVAS_TURN_OUTCOMES, CHAT_SESSIONS, read_chat_events
from tests.directing.test_api import client_for
from tests.directing.test_store import database
from tests.storyboard_timing_fixture import CONTINUOUS, CUTS, SCRIPT


CANVASES = '/api/v1/studio/generation-canvases'
CHAPTER = '/api/v1/studio/projects/p1/directing/chapters/ch1'
VIDEO_MODEL_ID = 'timing-video-card'
CASES = {
    'long': (CONTINUOUS, [5, 10, 15], [15]),
    'split': (CONTINUOUS, [5], [5, 5, 5]),
    'cuts': (CUTS, list(range(1, 16)), [6, 2, 7]),
}
CONFIRM_WRITE = '按原拍摄要求和你已给出的主方案继续，把方案转成画布提案，只建卡。'


class AcceptanceError(RuntimeError):
    """A diagnostic safe to include in the local acceptance report."""


def data(response):
    if not response.is_success:
        raise AcceptanceError(f'{response.request.method} {response.request.url.path}: HTTP {response.status_code}')
    return response.json()['data']


async def load_text_model(env_file):
    url = os.environ.get('DATABASE_URL') or dotenv_values(env_file).get('DATABASE_URL')
    if not url:
        raise ValueError('DATABASE_URL is missing')
    engine = create_async_engine(url)
    try:
        async with async_sessionmaker(engine, expire_on_commit=False)() as db:
            settings = await db.get(ModelSettings, 1)
            model = await db.get(Model, settings.default_text_model_id) if settings and settings.default_text_model_id else None
            provider = await db.get(Provider, model.provider_id) if model else None
            if not model or model.category != 'text' or not provider:
                raise ValueError('Configure a default text model and provider')
            return model, provider
    finally:
        await engine.dispose()


async def provision(sessions, model, provider, seconds):
    modes = {mode: {'supported': True, 'duration_by_resolution': {'720p': seconds}}
             for mode in ('text_to_video', 'first_frame', 'first_last_frames')}
    async with sessions.begin() as db:
        for row in (provider, model):
            db.add(type(row)(**{column.key: getattr(row, column.key) for column in inspect(type(row)).columns}))
            await db.flush()
        db.add(Provider(tenant_id="default", id='timing-video', name='验收视频能力', provider_key='vidu',
                        api_key='fixture', base_url='https://timing.invalid'))
        await db.flush()
        db.add(Model(id=VIDEO_MODEL_ID, name='viduq3-pro', category='video', provider_id='timing-video',
                     capability_profile={'video_modes': modes}))
        await db.flush()
        db.add(ModelSettings(tenant_id="default", id=1, default_text_model_id=model.id, default_video_model_id=VIDEO_MODEL_ID))


def video_cards(document):
    cards = {card['id']: {'card_id': card['id'], 'seconds': card['config'].get('seconds'),
                          'model_id': card.get('model_id'),
                          'title': document.get('display_titles', {}).get('card:' + card['id'])}
             for card in document['cards'] if card['type'] == 'model.video'}
    storyboard = document.get('storyboard')
    if not storyboard:
        return list(cards.values())
    ids = [key for shot in storyboard['shots'] for key in shot['model_card_ids'] if key in cards]
    return [cards[key] for key in dict.fromkeys([*ids, *cards])]


async def read_saved(client, location, database_path, result, action):
    """Use the same canvas for every API and independent SQLite read."""
    state = data(await client.get(location))
    revision = state['revision']
    cards = video_cards(state['document'])
    shots = (state['document'].get('storyboard') or {}).get('shots', [])
    with closing(sqlite3.connect(database_path.as_uri() + '?mode=ro', uri=True)) as conn:
        db_revision, document = conn.execute('SELECT revision, document FROM generation_canvases WHERE id = ?',
                                             (result['canvas_id'],)).fetchone()
        saves, = conn.execute('SELECT count(*) FROM generation_canvas_save_receipts WHERE canvas_id = ?',
                             (result['canvas_id'],)).fetchone()
    stored = json.loads(document)
    if (revision != db_revision or cards != video_cards(stored)
            or shots != (stored.get('storyboard') or {}).get('shots', [])):
        raise AcceptanceError('Canvas API and SQLite readback differ')
    result['readbacks'].append({'action': action, 'revision': revision, 'cards': cards,
                                'story_shots': [{'id': shot['shot_id'], 'video_card_ids': shot['model_card_ids']}
                                                for shot in shots]})
    result['save_receipts'] = saves
    result['saved_revision'] = revision
    for card in cards:
        result['first_observed'].setdefault(card['card_id'], {**card, 'first_revision': revision})
    return state


async def wait_for_turn(client, chat, receipt):
    cursor = receipt['cursor']
    async with asyncio.timeout(1200):
        while True:
            for event in await read_chat_events(client, chat, after=cursor):
                cursor = event['cursor']
                if event['turn_id'] == receipt['turn_id'] and event['type'] in CANVAS_TURN_OUTCOMES:
                    return event
            await asyncio.sleep(0.8)


async def run_canvas(client, result, snapshot):
    canvas = data(await client.post(CANVASES, json={'name': result['case']}))
    result['canvas_id'] = canvas['id']
    chat = CHAT_SESSIONS + '/canvas/' + canvas['id']
    state = await snapshot('empty_canvas')
    for turn, prompt in (
        ('plan', SCRIPT + '\n拍摄要求：' + result['direction'] + ' 请先给出分镜方案，包括故事镜头及制作片段的秒数。'),
        ('write', '按此方案继续'),
    ):
        receipt = data(await client.post(chat + '/turns', json={
            'request_id': turn, 'text': prompt,
            'context': {'scope': 'canvas', 'revision': state['revision'], 'draft': state['document']},
        }))
        result['normal_confirmations'] += int(turn == 'write')
        event = await wait_for_turn(client, chat, receipt)
        if event['type'] == 'question.asked':
            question = event['detail']['question']
            choices = ' '.join([question['text'], *(question.get('options') or [])])
            if 'confirmation_question' not in result and re.search(r'建卡|写入|提案|落卡|新建.*卡|创建.*卡', choices):
                await snapshot(f'{turn}_confirmation_requested')
                answer = data(await client.post(chat + '/turns/' + turn + '/answer', json={
                    'question_id': question['id'], 'answer': CONFIRM_WRITE,
                }))
                result['normal_confirmations'] += 1
                result['confirmation_question'] = question
                event = await wait_for_turn(client, chat, {**answer, 'turn_id': receipt['turn_id']})
        state = await snapshot(turn)
        detail = event['detail']
        result['outcomes'].append({'turn': turn, 'event': event['type'], 'issues': detail.get('proposal_issues')})
        if event['type'] == 'question.asked':
            result['pending_question'] = detail['question']
        if event['type'] != 'turn.completed':
            return False
        if proposal := detail.get('proposal'):
            for group in proposal['groups']:
                for index, card_id in enumerate(group['review_cards'] or [None]):
                    command = {'action': 'approve', 'group_ids': [group['id']], 'expected_revision': state['revision'],
                               'decision_id': f"{group['id']}-{index}"}
                    if card_id:
                        command['review_card_id'] = card_id
                    data(await client.post(chat + '/proposals/' + turn, json=command))
                    result['proposal_approvals'] += 1
                    state = await snapshot(f"approve:{group['id']}:{index + 1}")
            return bool(result['save_receipts'])
    return False


async def run_workbench(client, sessions, model, result, snapshot):
    data(await save_chapter(client, '/api/v1/studio/chapters/ch1', json={'raw_text': SCRIPT}))
    source = data(await client.get(CHAPTER))
    scene = data(await client.post(CHAPTER + '/sequences', json={
        'title': '门边', 'position': 0, 'source_version': source['source_version'],
        'span': {'start': 0, 'end': len(SCRIPT)},
    }))
    data(await client.put(CHAPTER + '/shooting-explanations', json={
        'request_id': 'notes', 'expected_version': 0, 'source_version': source['source_version'],
        'preparation': {'notes': [{'id': 'timing', 'text': result['direction']}]},
    }))
    url = f"{CHAPTER}/sequences/{scene['id']}/storyboards"
    basis = data(await client.get(url + '/basis'))
    task = data(await client.post(url, json={
        'request_id': 'live', 'name': result['case'], 'text_model_id': model.id, 'production_model_id': VIDEO_MODEL_ID,
        'pending_modality': 'video', 'basis_token': basis['token'], 'interactive': True,
    }))
    result.update(canvas_id=task['canvas_id'], task_id=task['task_id'])
    await snapshot('empty_canvas')
    worker = TaskWorker(sessions)
    try:
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
    finally:
        worker.text_pool.shutdown(wait=False)
    status = data(await client.get(url + '/' + task['task_id']))
    result.update({key: status.get(key) for key in ('status', 'stage', 'review_state', 'review', 'structure_issues')})
    async with sessions() as db:
        row = await db.get(Task, task['task_id'])
        result['pending_question'] = (row.storyboard_interaction or {}).get('pending')
        result['decision_reason'] = (row.result or {}).get('decision_reason')
    await snapshot('worker_finished')
    shots = result['readbacks'][-1]['story_shots']
    expected_counts = [1, 1, 1] if result['case'] == 'workbench-cuts' else [len(result['expected_seconds'])]
    return (status['status'] == 'succeeded' and status['review_state'] == 'passed'
            and result['save_receipts'] == result['saved_revision'] == 1
            and [len(shot['video_card_ids']) for shot in shots] == expected_counts)


def check_first_save(result):
    initial, *_, final = result['readbacks']
    cards = final['cards']
    observed = result['first_observed']
    first = [observed[card['card_id']]['seconds'] for card in cards]
    result['first_seconds'] = first
    result['final_seconds'] = [card['seconds'] for card in cards]
    return (initial['revision'] == 0 and not initial['cards'] and len(observed) == len(cards)
            and first == result['final_seconds'] == result['expected_seconds']
            and all(card['model_id'] == VIDEO_MODEL_ID for card in cards))


async def run_case(entry, case, model, provider):
    direction, supported, expected = CASES[case]
    result = {'case': f'{entry}-{case}', 'direction': direction, 'supported_seconds_720p': supported,
              'expected_seconds': expected, 'readbacks': [], 'first_observed': {}, 'outcomes': [],
              'normal_confirmations': 0, 'proposal_approvals': 0, 'extra_manual_actions': [],
              'passed': False}
    print('START', result['case'], flush=True)
    try:
        with TemporaryDirectory(prefix='storyboard-first-save-') as directory:
            path = Path(directory)
            async with database(path) as sessions, client_for(sessions) as client:
                async def session_db():
                    async with sessions() as db:
                        try:
                            yield db
                            await db.commit()
                        except Exception:
                            await db.rollback()
                            raise

                app = client._transport.app
                app.dependency_overrides[get_db] = session_db
                app.include_router(chat_actions, prefix=CHAT_SESSIONS)
                await provision(sessions, model, provider, supported)

                async def snapshot(action):
                    base = CANVASES if entry == 'canvas' else canvas_url(CANVASES + '/p1')
                    return await read_saved(client, base + '/' + result['canvas_id'], path / 'directing.sqlite', result, action)

                completed = await (run_canvas(client, result, snapshot) if entry == 'canvas'
                                   else run_workbench(client, sessions, model, result, snapshot))
                result['passed'] = check_first_save(result) and completed
    except Exception as error:
        result['error'] = str(error) if isinstance(error, AcceptanceError) else type(error).__name__
    print('END', result['case'], result.get('first_seconds', []), result['passed'], flush=True)
    return result


async def run(env_file, output_dir):
    model, provider = await load_text_model(env_file)
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
    output_dir.mkdir(parents=True, exist_ok=True)
    directory = Path(mkdtemp(prefix='storyboard-first-save-', dir=output_dir))
    cases = await asyncio.gather(*(run_case(entry, case, model, provider)
                                   for entry in ('canvas', 'workbench') for case in CASES))
    passed = sum(case['passed'] for case in cases)
    report = directory / 'report.json'
    report.write_text(json.dumps({'commit': revision, 'text_model': model.name, 'script': SCRIPT,
                                  'passed': passed, 'total': len(cases), 'runs': cases},
                                 ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'{passed}/{len(cases)} {report}')
    return 0 if passed == len(cases) else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--env-file', type=Path, default=Path('.env'))
    parser.add_argument('--output-dir', type=Path, default=Path('.dev-runtime'))
    args = parser.parse_args()
    logging.disable(logging.CRITICAL)
    try:
        return asyncio.run(run(args.env_file, args.output_dir))
    except Exception as error:
        print(f'Cannot start acceptance run ({type(error).__name__}). Check Git, output directory and model configuration.')
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
