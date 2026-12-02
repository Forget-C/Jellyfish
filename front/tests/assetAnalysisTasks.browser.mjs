import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { browserCleanup } from './browser-runtime.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
process.chdir(root)
const port = 4811
const server = await createServer({ root, server: { host: '127.0.0.1', port, strictPort: true } })
let browser
const cleanup = browserCleanup(() => ({ browser, server }))

const assets = {
  actor: { name: '演员档案', source: '自然的短发', field: 'hair', value: '短发' },
  scene: { name: '场景档案', source: '有一条狭长走廊', field: 'spatial_layout', value: '狭长走廊' },
  prop: { name: '道具档案', source: '一把黄铜钥匙', field: 'materials', value: '黄铜' },
  costume: { name: '服装档案', source: '一件深蓝外套', field: 'colors', value: '深蓝' },
}

try {
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const submitted = []
  const resultReads = []
  let legacyRoute = false
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const respond = data => route.fulfill({ json: { success: true, data } })
    if (/\/script-processing\/analyze-[^/]+-async$/.test(path)) {
      legacyRoute = true
      return route.fulfill({ status: 404 })
    }
    const create = path.match(/\/studio\/entities\/(actor|scene|prop|costume)\/a1\/analysis\/tasks$/)
    if (create && request.method() === 'POST') {
      submitted.push([create[1], request.postDataJSON()])
      return respond({ task_id: create[1], status: create[1] === 'scene' ? 'succeeded' : 'queued' })
    }
    const task = path.match(/\/film\/tasks\/(actor|scene|prop|costume)\/(status|result)$/)
    if (task) {
      const [, kind, endpoint] = task
      if (endpoint === 'result') resultReads.push(kind)
      const { field, value, source } = assets[kind]
      return respond({ task_id: kind, status: 'succeeded', ...(endpoint === 'result' ? {
        result: { issues: [], suggestions: [{ field, value, source: 'explicit', evidence: source }] },
      } : {}) })
    }
    const entity = path.match(/\/studio\/entities\/(actor|scene|prop|costume)\/a1$/)
    if (entity) {
      const { name, source } = assets[entity[1]]
      return respond({ id: 'a1', name, supplementary_info: source, tags: [], visual_style: '现实', style: '真人都市' })
    }
    return respond({ items: [], total: 0 })
  })

  for (const [kind, asset] of Object.entries(assets)) {
    await page.goto(`http://127.0.0.1:${port}/assets/${kind}s/a1/edit`)
    const panel = page.getByRole('dialog', { name: '智能检测', exact: true })
    if (kind === 'actor') {
      await page.getByRole('button', { name: '智能检测', exact: true }).click()
      await page.getByRole('button', { name: '查看检测结果', exact: true }).click()
    } else {
      await page.getByRole('button', { name: '智能检测与结果', exact: true }).click()
      await panel.getByRole('button', { name: '智能检测', exact: true }).click()
    }
    await panel.getByText(asset.value, { exact: true }).waitFor()
    await panel.getByText('原文提取', { exact: true }).waitFor()
    await panel.getByText(`原文依据：${asset.source}`, { exact: true }).waitFor()
  }
  assert.deepEqual(resultReads, Object.keys(assets))
  assert.equal(legacyRoute, false)
  assert.deepEqual(submitted.map(([kind, input]) => [kind, input.context, input.description]),
    Object.entries(assets).map(([kind, asset]) => [kind, asset.name, asset.source]))
  assert.ok(submitted.every(([, input]) => input.request_id))
} finally {
  await cleanup()
}
