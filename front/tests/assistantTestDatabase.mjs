import assert from 'node:assert/strict'

export function requireAssistantTestDatabase() {
  const db = new URL(process.env.CANVAS_BROWSER_DATABASE_URL)
  assert.equal(db.protocol, 'mysql+aiomysql:')
  assert.equal(db.hostname, '127.0.0.1')
  assert.match(db.pathname, /^\/jellyfish_check_\w+$/)
}
