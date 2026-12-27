// Run through backend/tests/agent_validation/workbench_browser.py
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const [api, output, path] = process.argv.slice(2)
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
// Close upstream event streams when Chrome leaves the canvas.
const upstream = {
  target: api,
  configure(proxy) {
    proxy.on('proxyReq', (request, _incoming, response) => {
      response.once('close', () => request.destroy())
    })
  },
}
const server = await createServer({ cacheDir: join(output, 'vite'),
  server: { host: '127.0.0.1', port: 18277, strictPort: true, proxy: { '/api': upstream } } })
let browser, page
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  page.setDefaultTimeout(30000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  await page.goto(server.resolvedUrls.local[0] + path)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await click('核对差异')
  await click('暂不应用')
  await click('检查分镜连续性')
  await page.getByRole('button', { name: '查看检查报告' }).waitFor()
  await page.reload()
  await click('查看检查报告')
  await page.getByText(/连续性检查通过/).waitFor()
  await page.keyboard.press('Escape')
  await click('核对差异')
  await click('应用分镜')
  await page.getByRole('button', { name: '核对差异' }).waitFor({ state: 'hidden' })
  await page.reload()
  await page.getByRole('button', { name: '检查分镜连续性' }).waitFor()
  assert.equal(await page.getByRole('button', { name: '核对差异' }).count(), 0)
  console.log('Reopened report and adopted candidate', path)
} catch (error) {
  console.error(error, await page?.locator('body').innerText())
  throw error
} finally {
  await browser?.close()
  await server.close()
}
