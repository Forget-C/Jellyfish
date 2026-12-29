import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'

// 仅在隔离 MySQL 中锁住同一业务对象，观察两个独立事务依次排队后释放。
export async function queuedWrites(kind, id, left, right) {
  const gate = spawn(process.env.CANVAS_TEST_PYTHON, ['-u', '-c', `
import os, pymysql, sys, time
table = {'actor': 'actors', 'character': 'characters', 'file': 'files', 'project': 'projects', 'canvas': 'generation_canvases'}[sys.argv[2]]
from urllib.parse import urlsplit, unquote
url = urlsplit(os.environ['CANVAS_BROWSER_DATABASE_URL'])
with pymysql.connect(host=url.hostname, port=url.port, user=url.username,
                     password=unquote(url.password or ''), database=url.path[1:]) as db:
    with db.cursor() as cur:
        cur.execute(f"SELECT id FROM {table} WHERE id=%s FOR UPDATE", (sys.argv[1],))
        assert cur.fetchone()
        print("locked")
        for count in ((1,) if sys.argv[2] == "canvas" else (1, 2)):
            for _ in range(200):
                cur.execute(f"""SELECT COUNT(DISTINCT requesting_thread_id)
                               FROM performance_schema.data_lock_waits w
                               JOIN performance_schema.data_locks l ON w.requesting_engine_lock_id=l.engine_lock_id
                               WHERE l.object_schema=DATABASE() AND l.object_name='{table}'""")
                if cur.fetchone()[0] == count:
                    print(count)
                    break
                time.sleep(.05)
            else:
                raise RuntimeError(f"missing waiter {count}")
        if sys.argv[2] == "canvas":
            assert input() == "release"
`, id, kind], { stdio: ['pipe', 'pipe', 'inherit'] })
  const released = once(gate, 'exit')
  const wait = async expected => {
    const [line] = await Promise.race([once(gate.stdout, 'data'), released])
    assert.equal(String(line).trim(), expected)
  }
  await wait('locked')
  const first = left()
  await wait('1')
  const second = right()
  if (kind === 'canvas') {
    // 旧预检先阻塞在画布行，删除应能独立完成，之后才允许旧请求继续。
    try {
      await second
    } finally {
      gate.stdin.end('release\n')
    }
  } else await wait('2')
  assert.equal((await released)[0], 0)
  return Promise.all([first, second])
}
