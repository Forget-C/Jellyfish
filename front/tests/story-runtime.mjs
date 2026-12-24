import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// Every journey owns a fresh MySQL database and both servers.
export async function storyRuntime(options) {
  if (process.env.S05A_SUITE === '1') options = { ...options, port: 15141, apiPort: 18141 }
  if (process.env.S05A_SUITE === '2') options = { ...options, port: 15142, apiPort: 18142 }
  assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
  for (const port of [options.port, options.apiPort]) {
    const server = createServer().listen(port, '127.0.0.1')
    await once(server, 'listening')
    await new Promise(resolve => server.close(resolve))
  }
  return chapterDeliveryRuntime(options)
}
