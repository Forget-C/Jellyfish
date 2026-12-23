import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// Every journey owns a fresh MySQL database and both servers.
export async function storyRuntime(options) {
  assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
  for (const port of [options.port, options.apiPort]) {
    const server = createServer().listen(port, '127.0.0.1')
    await once(server, 'listening')
    await new Promise(resolve => server.close(resolve))
  }
  return chapterDeliveryRuntime(options)
}
