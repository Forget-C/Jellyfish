"""Run the chapter canvas against a fresh S02a API and loopback provider."""
import subprocess

from .controlled import BACKEND, workload


def main():
    front = BACKEND.parent / 'front'
    for root in (BACKEND, front):
        if any(f.name != '.env.example' for f in root.glob('.env*')):
            raise RuntimeError('Use a clean worktree without local environment files')
    with workload('success') as (client, database, receipts, launch):
        worker = launch()
        subprocess.run(['node', 'tests/manualChapterPreparation.mjs', str(client.base_url), str(database.parent)],
                       check=True, cwd=front, timeout=100)
        assert worker.poll() is None
        assert not receipts, len(receipts)


if __name__ == '__main__':
    main()
