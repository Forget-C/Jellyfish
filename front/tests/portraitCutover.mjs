import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

// b9ef6511d 和 6c772c412 都由旧测试服务器按当时的模型建表，未写入 Alembic 版本。
// 在旧实例关闭后补记对应版本，保留受理数据及原件，由新版迁移接管同库。
export function migratePortraitFixture(revision = '3ea8191c814b') {
  const url = process.env.CANVAS_BROWSER_DATABASE_URL
  assert.match(url ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
  const options = {
    cwd: new URL('../../backend/', import.meta.url),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  }
  const migrate = (...args) => execFileSync(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'alembic', ...args], options)
  migrate('stamp', revision)
  migrate('upgrade', 'head')
}
