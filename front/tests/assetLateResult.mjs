import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const fields = { scene: 'scene_type', actor: 'hair', costume: 'costume_type', prop: 'prop_type' }
const received = []
const provider = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const payload = JSON.parse(Buffer.concat(chunks))
  const kind = Object.keys(fields).find(key => payload.messages.at(-1).content.includes('样本-' + key))
  received.push(kind)
  const content = JSON.stringify({ issues: [], suggestions: [{ field: fields[kind], value: '蓝色', source: 'explicit', evidence: '蓝色' }] })
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify({ id: 'synthetic', model: payload.model, object: 'chat.completion', created: 1700000000,
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }))
})
provider.listen(0, '127.0.0.1')
await once(provider, 'listening')
provider.unref()
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'e4_t59-', port: 28359, apiPort: 29359,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', PORTRAIT_TEXT_HTTP: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ASSISTANT_PROVIDER: 'http://127.0.0.1:' + provider.address().port + '/v1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  for (const kind of ['scene', 'prop', 'costume', 'actor']) {
    const path = studio + '/entities/' + kind
    const id = crypto.randomUUID()
    const name = '样本-' + kind
    await send(path, { id, name, supplementary_info: '蓝色' })
    await page.goto(origin + '/assets/' + kind + 's/' + id + '/edit')
    const panel = page.getByRole('dialog', { name: '智能检测', exact: true })
    if (kind === 'actor') {
      await button('智能检测').click()
      await button('查看检测结果').click()
    } else {
      await button('智能检测与结果').click()
      await panel.getByRole('button', { name: '智能检测', exact: true }).click()
    }
    const apply = panel.getByRole('button', { name: '明确采用此项' })
    await apply.waitFor()
    await send(path + '/' + id, { name: '已修改', ...(kind === 'actor' ? { expected_settings: { name } } : {}) }, 'PATCH')
    await apply.click()
    await panel.getByText('结果已过期，请重新检测').waitFor({ timeout: 5000 })
    assert.equal(await apply.isDisabled(), true)
    assert.equal((await send(path + '/' + id)).name, '已修改')
  }
  const { media_calls } = await send(controls)
  assert.deepEqual(received, ['scene', 'prop', 'costume', 'actor'])
  assert.deepEqual(media_calls, [])
} finally {
  provider.close()
  await cleanup()
}
