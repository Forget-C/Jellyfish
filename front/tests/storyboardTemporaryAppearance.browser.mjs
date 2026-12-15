import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-temporary-', port: 4822, apiPort: 8822, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/temporary/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const states = ['大屏正常播放。', '信号中断，画面雪花。', '大屏黑屏。', '屏幕玻璃破裂。']
  const texts = ['甲组。' + states.join('')]
  const actors = states.map((excerpt, i) => ({
    kind: 'prop', local_group: 'screen', name: '大屏', excerpt, description: excerpt,
    ...(i ? { appearance_kind: i === 3 ? 'condition' : 'temporary', appearance_name: ['正常', '雪花', '黑屏', '破裂'][i] } : {}),
  }))
  const setup = await page.request.post(api + '/test/runtime-controls', { data: { group_members: actors } })
  assert.ok(setup.ok())
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'temporary', project_id: project, title: '大屏', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abc'[i], title: '机房' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('提取对象').click()
  await page.getByRole('article', { name: /大屏.*待确认/ }).first().waitFor({ timeout: 8000 })
  const { items } = await send(path + '/cross-scene-objects' + query)
  assert.equal(items.length, 2)
  assert.equal(items[0].story_id, items[1].story_id)
  assert.equal(items[0].appearance_id, 'default')
  assert.match(items[0].candidate.description, /正常播放.*雪花.*黑屏/)
  assert.notEqual(items[1].appearance_id, 'default')
  const draft = await send(path + query)
  assert.equal(draft.appearances[items[1].story_id][items[1].appearance_id].name, '破裂')
  assert.equal((await calls()).model_invocations, 1)
} finally {
  await cleanup()
}
