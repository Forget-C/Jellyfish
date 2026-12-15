import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

for (const action of ['match', 'new', 'discard']) await verify(action)

async function verify(action) {
  const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
    prefix: 'jellyfish-matching-', port: 4828, apiPort: 8828, env: { CANVAS_TEST_CONTEXT: '1' },
  })
  try {
    const page = await device()
    const project = 'canvas-project'
    const id = crypto.randomUUID()
    const path = studio + '/chapters/matching/storyboard-drafts/' + id
    const query = '?project_id=' + project
    let windowId
    page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
    const send = async (url, data, method = data ? 'POST' : 'GET') => {
      const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
      assert.ok(response.ok(), await response.text())
      return (await response.json()).data
    }
    const texts = ['甲组。林渡看见镜中少年和老年的自己。林渡挥手。']
    const raw = texts.join('')
    await send(studio + '/chapters', { id: 'matching', project_id: project, title: '归属', index: 0, raw_text: raw })
    const scenes = texts.map((text, i) => {
      const start = raw.indexOf(text)
      return { id: 'abcd'[i], title: '工地' + i, span: { start, end: start + text.length } }
    })
    let draft = await send(path + query, { revision: 0, stage: 'configure', scenes,
      source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
    const add = async (scene_id, description, parent) => {
      draft = await send(path + '/context' + query, { revision: draft.revision, scope: 'object',
        scene_id, object_action: 'add', object_id: 'member', object_kind: 'character', object_name: '林渡',
        object_description: description, expected_impact: draft.object_impact, choices: { member: null },
        appearance_name: description, story_ids: parent ? { member: parent.id } : {},
        object_span: { start: 3, end: raw.indexOf('林渡挥手') },
      }, 'PUT')
      return draft.contexts[scene_id].objects.at(-1)
    }
    const parent = await add('a', '少年')
    const target = await add('a', '老年', parent)
    const control = await page.request.post(api + '/test/runtime-controls', { data: { group_members: [
      { name: '林渡', kind: 'character', excerpt: '林渡挥手。', description: '挥手' },
    ] } })
    assert.ok(control.ok())
    await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
      targets: { a: null } })
    const button = name => page.getByRole('button', { name, exact: true })
    await page.goto(origin + '/projects/canvas-project?tab=dashboard')
    await button('画布').click()
    await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
    const until = async check => {
      for (let i = 0; i < 100; i++) {
        if (await check()) return
        await new Promise(resolve => setTimeout(resolve, 150))
      }
      assert.fail('后台整理未到预期阶段')
    }
    await until(async () => (await send(path + query)).object_task_statuses.a === 'succeeded')
    await button('全场对象管理').click()
    await button('筛选').click()
    await page.getByRole('group', { name: '筛选', exact: true }).getByLabel('确认状态').click()
    await page.getByText('待匹配', { exact: true }).filter({ visible: true }).last().click({ timeout: 3000 })
    await button('筛选（1）').click()
    const groups = page.getByRole('navigation', { name: '对象分组' })
    await groups.getByRole('button', { name: /^林渡 人物/ }).first().click()
    const review = async () => (await send(path + '/cross-scene-objects' + query)).items
    await page.reload()
    await groups.waitFor()
    await page.getByText(/已确认 2\s*\/\s*2/).first().waitFor({ timeout: 3000 })
    await page.getByText(/待匹配 1/).first().waitFor()
    await groups.getByRole('button', { name: /待匹配/ }).first().click()
    if (action === 'new') {
      await page.getByLabel('形象名称', { exact: true }).fill('青年')
      await button('新建形象').click()
      await until(async () => (await review()).some(row => !row.adopted && !row.match_ids?.length && row.story_id === parent.id))
      await page.getByText(/已确认 2\s*\/\s*3/).first().waitFor({ timeout: 3000 })
      return
    }
    if (action === 'discard') {
      await button('放弃匹配').click()
      await until(async () => (await review()).length === 2)
      assert.ok((await review()).every(row => row.adopted))
      return
    }
    await page.getByRole('group', { name: '待匹配' }).getByRole('button', { name: /老年/ }).click()
    await until(async () => (await review()).length === 2)
    await page.reload()
    await groups.waitFor()
    assert.ok((await review()).some(row => row.reason_code === 'updated' && row.appearance_id === target.appearance_id))
  } finally {
    await cleanup()
  }
}
