import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const output = process.env.JELLYFISH_BROWSER_OUTPUT
for (const action of ['protect', 'match', 'new', 'discard']) {
  if (output) process.env.JELLYFISH_BROWSER_OUTPUT = join(output, String(action))
  await verify(action)
}

async function verify(action) {
  const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
    prefix: 'jellyfish-matching-', port: 4828, apiPort: 8828, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4' },
  })
  try {
    const page = await device()
    const project = 'canvas-project'
    const id = crypto.randomUUID()
    const path = studio + '/chapters/matching/storyboard-drafts/' + id
    const query = '?project_id=' + project
    const { send } = storyboardRequests(page)
    const texts = ['甲组。林渡看见镜中少年和老年的自己。林渡挥手。' + (action === 'protect' ? '镜框落地。' : '')]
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
      { name: '林渡', kind: 'character', excerpt: '林渡看见镜中少年和老年的自己。', description: '看见自己',
        ...(action === 'protect' ? { story_id: parent.id, local_group: '镜中人' } : {}) },
      ...(action === 'protect' ? [{ name: '镜框', kind: 'prop', excerpt: '镜框落地。' }] : []),
    ], group_shots: { [raw]: [{ id: 'mirror', excerpt: raw, object_ids: [parent.id, target.id], estimated_seconds: 5 }] } } })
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
    if (action === 'protect') {
      const review = await send(path + '/cross-scene-objects' + query)
      assert.equal(review.items.filter(item => item.reason_code === 'match_required').length, 1)
      const unresolved = review.items.find(row => row.reason_code === 'match_required')
      assert.equal(unresolved.story_id, parent.id)
      assert.deepEqual(new Set(unresolved.match_ids), new Set([parent.id, target.id]))
      assert.equal(unresolved.image_file_id, null)
      const frame = review.items.find(item => item.candidate.name === '镜框')
      await send(path + '/candidate-edits' + query, { revision: review.revision, changes: { a: {
        task_id: frame.task_id, items: { [frame.candidate.id]: { description: '人工修改镜框' } },
      } } }, 'PUT')
      await send(studio + '/chapters/matching', { raw_text: '序。' + raw }, 'PATCH')
      const preview = await send(path + '/sync-preview' + query)
      assert.deepEqual(preview.direct, [])
      await send(path + '/sync' + query, { request_id: crypto.randomUUID(), version: preview.version, choices: {} })
      const synced = await send(path + query)
      assert.equal(synced.object_task_ids.a, frame.task_id)
      assert.equal(synced.candidate_edits.a.items[frame.candidate.id].description, '人工修改镜框')
      const revised = '序。' + raw + '结尾。'
      await send(studio + '/chapters/matching', { raw_text: revised, source_explanations: [{
        id: 'mirror', excerpt: '镜框', text: '镜框为木质', policy_version: 2,
        source_version: createHash('sha256').update(revised).digest('hex'),
      }] }, 'PATCH')
      const impact = await send(path + '/sync-preview' + query)
      assert.deepEqual(impact.direct, ['a'])
      assert.deepEqual(impact.candidate_losses, [])
      await send(path + '/sync' + query, { request_id: crypto.randomUUID(), version: impact.version, choices: {} })
      const reopened = await send(path + query)
      assert.equal(reopened.object_task_ids.a, frame.task_id)
      assert.equal(reopened.candidate_edits.a.items[frame.candidate.id].description, '人工修改镜框')
      await page.reload()
      await button('生成本场分镜').click()
      await button('创建画布').waitFor()
      const { group_designs, media_calls } = await (await page.request.get(api + '/test/runtime-controls')).json()
      assert.deepEqual(group_designs[0].objects.map(obj => obj.id), [parent.id, target.id])
      assert.deepEqual(media_calls, [])
      await button('创建画布').click()
      const guard = page.getByRole('dialog', { name: '尚未确认的修改' })
      await guard.getByText('工地0 · 镜框').waitFor()
      await guard.getByRole('button', { name: '返回处理' }).click()
      assert.equal((await send(path + query)).candidate_edits.a.items[frame.candidate.id].description, '人工修改镜框')
      await send(studio + '/chapters/matching', { raw_text: revised.replace('镜框落地', '镜框消失') }, 'PATCH')
      const lost = await send(path + '/sync-preview' + query)
      assert.deepEqual(lost.candidate_losses, ['a'])
      return
    }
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
