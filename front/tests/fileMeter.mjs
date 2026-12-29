import assert from 'node:assert/strict'
import { generateImages } from './fileGeneration.helpers.mjs'

export async function firstReads(client) {
  const paths = ['model-settings', 'video-generation-options']
  const responses = await Promise.all(Array.from({ length: 8 }, async (_, index) => {
    const path = paths[index % paths.length]
    const start = new Date()
    const response = await client.get('/api/v1/llm/' + path)
    console.log(path, start, new Date(), response.status())
    return response
  }))
  const settings = new Set()
  for (const response of responses) {
    assert.equal(response.status(), 200, await response.text())
    const { code, data } = await response.json()
    assert.equal(code, 200)
    if (response.url().endsWith('/model-settings')) {
      assert.ok(data.id)
      settings.add(data.id)
    } else {
      assert.equal(data.model_id, '')
    }
  }
  assert.equal(settings.size, 1)
}

export async function checkProductionAndRemoval({ provider, client, web, page }) {
  const id = crypto.randomUUID().slice(0, 8)
  const chapter = id + '-chapter'
  const start = new Date()
  for (const [path, data] of [
    ['projects', { id, name: id, style: '真人都市' }],
    ['chapters', { id: chapter, project_id: id, index: 1, title: chapter, raw_text: '开场。' }],
  ]) {
    const response = await client.post('/api/v1/studio/' + path, { data })
    assert.ok(response.ok(), await response.text())
  }
  provider.holdSecondImage().release()
  const { receipt } = await generateImages({ client, web, page, id, chapter, modelId: provider.id })
  const expected = ['POST /images/generations', 'GET /second.png']
  console.log('production', start, new Date(), receipt.run_id, provider.received)
  assert.deepEqual(provider.received, expected)
  const removal = new Date()
  await import('./fileGlobalRemoval.mysql.mjs')
  console.log('removal', removal, new Date(), provider.received.slice(expected.length))
  assert.deepEqual(provider.received, expected)
}
