"""Exercise three scenes in a real browser against the S02a loopback service."""
import json
import subprocess
import time

from .controlled import BACKEND, provider, workload
from .test_organization_capacity import batch, independent


def organize(request):
    left, right = batch(request)
    link = dict(left=left['id'], right=right['id'], basis='identity',
                left_quote=left['excerpt'], right_quote=right['excerpt'])
    group = dict(members=[left['id'], right['id']], evidence=left['excerpt'], links=[link])
    return json.dumps(dict(groups=[group]))


def main():
    front = BACKEND.parent / 'front'
    for root in (BACKEND, front):
        if any(f.name != '.env.example' for f in root.glob('.env*')):
            raise RuntimeError('Use a clean worktree without local environment files')
    lines = []
    premature = []

    def answers():
        while True:
            request = receipts[-1]['request']
            if not (database.parent / 'prepared').exists():
                premature.append(request)
            payload = json.loads(request['messages'][-1]['content'])
            if 'script_text' in payload:
                line = payload['script_text']
                lines.append(line)
                if line == '蓝帽落地。' and lines.count(line) == 1:
                    yield '', 'error'
                    continue
                prop = dict(kind='prop', name=line[:2], excerpt=line, description='旧物')
                yield [(dict(content=json.dumps(dict(objects=[prop]))), 'stop')], 'chunks'
            elif 'organization_members' in payload:
                yield (organize if len(lines) == 3 else independent), 'stop'
            else:
                for _ in range(200):
                    if (database.parent / 'release-clues').exists():
                        break
                    time.sleep(.05)
                yield '{"clues":[]}', 'stop'

    with workload(answers(), provider_handler=provider) as (client, database, receipts, launch):
        worker = launch()
        subprocess.run(['node', 'tests/threeScenePreparation.mjs', str(client.base_url), str(database.parent)],
                       check=True, cwd=front, timeout=120)
        assert worker.poll() is None
        print(lines, len(receipts))
        assert sorted(lines) == sorted(['红伞举起。', '蓝帽落地。', '红伞落地。', '蓝帽落地。'])
        assert len(receipts) == 7 and not premature


if __name__ == '__main__':
    main()
