import test from 'node:test'
import assert from 'node:assert/strict'
import { browserStartupAttempts } from './browser-runtime.mjs'

test('only explicit MySQL runs can extend the browser fixture startup wait', () => {
  const mysql = { CANVAS_BROWSER_DATABASE_URL: 'mysql+aiomysql://localhost/jellyfish_check_sample' }
  assert.equal(browserStartupAttempts({}), 80)
  assert.equal(browserStartupAttempts(mysql), 80)
  assert.equal(browserStartupAttempts({ CANVAS_BROWSER_MYSQL_STARTUP_MS: 'bad' }), 80)
  assert.equal(browserStartupAttempts({ ...mysql, CANVAS_BROWSER_MYSQL_STARTUP_MS: '90000' }), 360)
  for (const value of ['', '0', '-200', '1.5', 'slow', 'Infinity']) {
    assert.throws(() => browserStartupAttempts({ ...mysql, CANVAS_BROWSER_MYSQL_STARTUP_MS: value }),
      /CANVAS_BROWSER_MYSQL_STARTUP_MS/)
  }
})
