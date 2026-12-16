import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const limited = process.env.CANVAS_TEST_OPERATION === 'retry'
await checkRetry(false)
if (process.env.JELLYFISH_BROWSER_OUTPUT) process.env.JELLYFISH_BROWSER_OUTPUT += '/timeout'
if (!limited) await checkRetry(true)

async function checkRetry(timeout) {
  const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
    prefix: 'jellyfish-batch-retry-', port: 4840, apiPort: 8840, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_INPUT_TOKENS: '4200' },
  })
  try {
    const page = await device()
    const project = 'canvas-project'
    const id = crypto.randomUUID()
    const path = studio + '/chapters/batch-retry/storyboard-drafts/' + id
    const query = '?project_id=' + project
    const { send } = storyboardRequests(page)
    const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
    const texts = ['甲组。', '乙组。'].map(prefix => prefix + '左眉有疤的旅客。左眉有疤的壁画厅。手持金色奖杯。')
    const setup = await page.request.post(api + '/test/runtime-controls', { data: { report_mode: 'pairs', fail_props: timeout ? 'timeout' : true, inspect_budget: true,
      organization_sources: Object.fromEntries(texts.map(text => [text, [
        { kind: 'character', name: '旅客', excerpt: '左眉有疤的旅客。', description: '人物'.repeat(250) },
        { kind: 'scene', name: '壁画厅', excerpt: '左眉有疤的壁画厅。', description: '壁画'.repeat(250) },
        { kind: 'prop', name: '奖杯', excerpt: '手持金色奖杯。', description: '奖杯'.repeat(250) },
      ]])) } })
    assert.ok(setup.ok())
    const raw = texts.join('')
    await send(studio + '/chapters', { id: 'batch-retry', project_id: project, title: '快递', index: 0, raw_text: raw })
    const scenes = texts.map((text, i) => {
      const start = raw.indexOf(text)
      return { id: 's' + i, title: '地点' + i, span: { start, end: start + text.length } }
    })
    await send(path + query, { revision: 0, stage: 'configure', scenes,
      source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
    const button = name => page.getByRole('button', { name, exact: true })
    await page.goto(origin + '/projects/canvas-project?tab=dashboard')
    await button('画布').click()
    await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
    assert.equal((await calls()).model_invocations || 0, 0)
    await button('批量提取对象').click()
    await button('提取所选（2 场）').click()
    const review = async () => (await send(path + '/cross-scene-objects' + query)).items
    const read = () => send(path + query)
    await button('重试失败范围').waitFor({ timeout: 16000 })
    if (timeout) {
      await page.getByText('整理结果未核实，重试可能重复计费').waitFor({ timeout: 2500 })
      assert.equal((await calls()).organization_calls.length, 2)
    }
    const before = await read()
    const [failed] = Object.keys(before.organization_tasks)
    const completed = (await calls()).organization_calls.filter((_, index) => !timeout || index === 0)
      .map(batch => batch.organization_members[0].kind).filter(kind => timeout || kind !== 'prop')
    const success = rows => rows.filter(row => completed.includes(row.candidate.kind)).map(row => row.story_id)
    const initial = success(await review())
    assert.ok(initial.every(Boolean))
    assert.equal(new Set(initial).size, timeout ? 1 : 2)
    await page.reload()
    await button('全场对象管理').click()
    await button('最近整理报告').click()
    const report = page.getByRole('region', { name: '最近整理报告' })
    await report.getByText('整理失败，可重试', { exact: true }).first().waitFor()
    await page.request.post(api + '/test/runtime-controls', { data: { fail_props: false } })
    await button('重试失败范围').filter({ visible: true }).first().click()
    await send(path + '/object-organization/' + failed + '/retry' + query, {})
    if (limited) {
      await button('整理达到限额').waitFor()
      const [task] = Object.keys((await read()).organization_tasks)
      const receipt = await send(api + '/api/v1/film/tasks/' + task + '/result')
      assert.match(receipt.result.stop_reason, /操作总预算/)
      assert.equal((await calls()).model_invocations, 6)
      assert.deepEqual(success(await review()), initial)
      assert.deepEqual((await read()).object_task_ids, before.object_task_ids)
      return
    }
    for (let i = 0; i < 100 && Object.keys((await read()).organization_tasks).length; i++) {
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.deepEqual((await read()).organization_tasks, {})
    assert.deepEqual((await read()).object_task_ids, before.object_task_ids)
    const items = await review()
    assert.deepEqual(success(items), initial)
    const props = items.filter(row => row.candidate.kind === 'prop')
    assert.ok(props[0].story_id && props[0].story_id === props[1].story_id)
    const { organization_calls, note_objects } = await calls()
    if (timeout) assert.match((await calls()).budget_calls.at(-2), /执行时间 [1-9]\d*\/300/)
    assert.match((await calls()).budget_calls.at(-1), /模型请求 3\/12/)
    assert.equal(note_objects.length, 2)
    assert.deepEqual(organization_calls.map(batch => batch.organization_members[0].kind).sort(),
      ['character', 'prop', 'scene', timeout ? organization_calls[1].organization_members[0].kind : 'prop'].sort())
  } finally {
    await cleanup()
  }
}
