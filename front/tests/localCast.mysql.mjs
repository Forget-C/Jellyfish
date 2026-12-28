import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'


assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t13\w*$/)
const lines = ['青年林渡跨过时间之门。', '老年林渡拄着手杖迎接年轻的自己。', '林渡转身。', '阿青从20到21岁，换职业、换装、短暂受伤，更换演员。']
const raw = lines.join('\n')
const identities = [{
  unit: 1, excerpt: '青年林渡', name: '林渡', attributes: { kind: 'person' }, reason: '同一人跨时相见',
  roles: [
    { name: '青年', scope: '穿越时', reason: '来自过去', unit: 1, excerpt: lines[0] },
    { name: '老年', scope: '迎接时', reason: '未来的自己', unit: 2, excerpt: lines[1], traits: ['手杖'] },
  ],
  role_questions: [{ unit: 3, excerpt: lines[2], reason: '转身者阶段不明' }],
}, { unit: 4, excerpt: '阿青', name: '阿青', attributes: { kind: 'person' }, reason: '连续经历' }]
const { api, studio, origin, device, cleanup, output } = await storyRuntime({
  prefix: 's05b-local-', port: Number(process.env.CAST_PORT || 31213), apiPort: Number(process.env.CAST_PORT || 31213) + 100,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(30000)
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const read = storyboardRequests(await device()).send
  const button = name => page.getByRole('button', { name, exact: true })
  const project_id = crypto.randomUUID()
  await send(studio + '/projects', { id: project_id, name: '潮汐', style: '真人都市' })
  const project = origin + '/projects/' + project_id

  const actors = studio + '/entities/actor'
  const create = name => send(actors, { id: crypto.randomUUID(), project_id, name })
  const usual = await create('张晨')
  const regular = await create('江涛')
  const local = await create('林雨')
  const stunt = await create('阿武')
  const role = crypto.randomUUID()
  const roles = studio + '/entities/character'
  await send(roles, { id: role, project_id, name: '青年林渡', default_actor_id: usual.id })
  await page.goto(project + '?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('初判短章')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('分析设置').click()
  await button('仅全文身份').click({ timeout: 5000 })
  await button('自动身份 2').waitFor({ timeout: 12000 })
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await (await created).json()
  assert.ok(response.data, JSON.stringify(response))
  const chapter = response.data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.understanding.identity_reading.identities[0].source, 'automatic')
  const [lin] = saved.understanding.identity_reading.identities
  const path = studio + '/chapters/' + chapter.id

  const adopted = await send(path, { structured_script: {
    objects: [{ id: 'lin', name: '林渡', origin: 'manual' }],
    scenes: [{
      id: 'home', participants: [{ id: 'young', object_id: 'lin', name: '林渡' }, { id: 'old', name: '老年林渡', identity_id: lin.id, role_id: lin.roles[1].id }],
      items: [
        { id: 'before', kind: 'dialogue', text: '我先走了。', participant_ids: ['young'] },
        { id: 'window', kind: 'action', text: '林渡翻窗落地。', participant_ids: ['young', 'old'] },
        { id: 'after', kind: 'dialogue', text: '来吧。', participant_ids: ['young'] },
      ],
    }],
  } }, 'PATCH')
  if (adopted.structured_script.identity_basis.status !== 'confirmed') {
    await send(path, { confirm_script_identities: adopted.structured_script.identity_basis.assignments.map(row => row.key) }, 'PATCH')
  }
  const count = (await send(controls)).analysis_calls.length
  const url = project + '?tab=chapters&canvases=' + chapter.id
  async function prepare(name) {
    await page.goto(url)
    await button('新建拍摄方案').click()
    await page.getByRole('textbox', { name: '方案名称' }).fill(name)
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
    await button('保存方案').click()
    const target = (await saved).url()
    await button(/选用制作角色.*林渡/).first().click({ timeout: 5000 })
    await page.getByRole('dialog').getByRole('radio').first().check()
    const selected = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === target)
    await button('本场选用').click()
    const result = await selected
    const plan = (await result.json()).data
    assert.deepEqual(await read(target), plan)
    return { target, plan, request: result.request().postDataJSON() }
  }

  const beforeCalls = await send(controls)
  const { target, plan } = await prepare('甲方案')
  console.log(project_id, chapter.id, role, plan.id)
  const save = async name => {
    const pending = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === target)
    await button(name).click()
    const result = await pending
    assert.equal(result.status(), 200, await result.text())
    const receipt = (await result.json()).data
    assert.deepEqual(await read(target), receipt)
    console.log(JSON.stringify({ revision: receipt.revision, uses: receipt.production_objects.flatMap(o => o.uses) }))
    return receipt
  }
  await button('方案选角').first().click()
  await page.getByRole('radio', { name: /江涛/ }).check()
  await save('确认方案选角')
  await button('本场与动作选角').nth(1).click({ timeout: 5000 })
  await page.getByRole('radio', { name: /林雨/ }).check()
  await save('确认局部选角')
  const final = await send(controls)
  assert.deepEqual(final.media_calls, [])
  assert.deepEqual(final.calls, beforeCalls.calls)
  assert.equal(final.analysis_calls.length, count)
} finally { await cleanup() }
