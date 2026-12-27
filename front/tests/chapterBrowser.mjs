import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'

// 每个场景独占回环代理、缓存和浏览器，场景内重开页面时沿用同一编辑环境。
export async function chapterBrowser(run) {
  const api = process.argv[2]
  assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
  const server = await createServer({
    cacheDir: process.argv[3],
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': api } },
  })
  let browser
  try {
    await server.listen()
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port
    browser = await chromium.launch({ headless: true, channel: 'chrome' })
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    context.setDefaultTimeout(35000)
    await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    await run({ origin, context })
  } finally {
    await browser?.close()
    await server.close()
  }
}
