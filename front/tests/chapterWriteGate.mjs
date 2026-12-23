import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

// 两份公开请求必须同时等待章节锁。第一份先进入队列，便于核对冲突方向。
export async function raceChapterWrites(id, first, second) {
  const gate = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.chapter_write_gate', id],
    { cwd: new URL('../../backend/', import.meta.url), stdio: ['ignore', 'pipe', 'inherit'] })
  const closed = new Promise((resolve, reject) => gate.on('close', resolve).on('error', reject))
  const lines = createInterface({ input: gate.stdout })[Symbol.asyncIterator]()
  const waiting = async count => assert.equal((await lines.next()).value, count)
  try {
    await waiting('ready')
    const results = await Promise.all([first(), waiting('1').then(second), waiting('2')])
    assert.equal(await closed, 0)
    return results.slice(0, 2)
  } finally {
    if (gate.exitCode === null) gate.kill()
  }
}
