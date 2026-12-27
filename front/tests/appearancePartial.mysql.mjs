import { reopenJourney } from './personJourneyReopen.mjs'
import { retryReceipt } from './personReceipt.mjs'
// 样本 M。正面在途，侧面先归档，背面首次明确被拒。按具体原任务核实重试范围。
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t34-', port: 28334, apiPort: 29334,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1', CANDIDATE_PARTIAL: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const peer = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const row = task => page.getByRole('status').filter({ hasText: task })
  const read = task => send(api + '/api/v1/film/tasks/' + task + '/result')
  const open = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button('新建').first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click()
  }
  const actors = studio + '/entities/actor'
  for (const portrait of [false, true]) {
    let actor, first
    if (portrait) {
      await open()
      await page.getByRole('textbox', { name: '外貌要求' }).fill('青年短发，鼻梁有一颗小痣')
      await button('生成候选').click()
      await page.getByText('已归档，待采用', { exact: true }).waitFor()
      await button('选用这张图片').click()
      await page.getByRole('textbox', { name: '演员姓名' }).fill('江涛')
      await page.getByRole('combobox', { name: '档案照视角' }).click()
      await page.locator('.ant-select-item-option').getByText('正面', { exact: true }).click()
      const saved = page.waitForResponse(r => r.url().endsWith('/entities/actor/image-source') && r.request().method() === 'POST')
      await button('确认创建演员').click()
      actor = (await (await saved).json()).data
      const images = (await send(actors + '/' + actor.id + '/images')).items
      assert.equal(images.length, 1)
      first = images[0]
      assert.ok(first.is_primary && first.is_view_default && first.view_angle === 'FRONT')
    }
    const album = async () => (await send(actors + '/' + actor.id + '/images')).items
    const empty = portrait && (await album()).filter(item => !item.file_id)
    const members = async () => {
      const rows = await album()
      assert.deepEqual(rows.filter(item => !item.file_id), empty)
      return rows.filter(item => item.file_id)
    }
    await send(controls, { media_hold: true })
    if (portrait) {
      await page.goto(origin + '/projects/' + project.id + '?tab=actors')
      await button('江涛').first().click()
      await page.locator('input[value="江涛"]').waitFor()
      await button('直接补图').click()
      // 受控模型编辑限一张。明确移除预选主图后走三张文生图。
      await button('移除参考图 1').click()
    } else await open()
    await page.getByRole('textbox', { name: '外貌要求' }).fill(portrait ? '银发' : '黑发')
    await button('增加一张').click()
    await button('增加一张').click()
    for (const [i, name] of ['正面', '侧面', '背面'].entries()) {
      await page.getByRole('combobox', { name: '视角 ' + (i + 1) }).click()
      await page.locator('.ant-select-item-option:visible').getByText(name, { exact: true }).click()
      await page.locator('.ant-select-item-option:visible').first().waitFor({ state: 'hidden' })
    }
    const preview = await page.getByRole('textbox', { name: '最终提示词' }).evaluateAll(nodes => nodes.map(node => node.value))
    assert.equal(preview.length, 3)
    if (portrait) await retryReceipt(page, peer, api, '**/actor-portraits/*', data => data.task_ids)
    const pending = page.waitForResponse(r => r.url().includes(portrait ? '/actor-portraits/' : '/appearance-candidates') && r.request().method() === 'POST')
    await button(portrait ? '生成并补入档案' : '生成候选').click()
    const initial = await pending
    const { data: { task_ids: [front, side, back] } } = await initial.json()
    const delivered = portrait ? '已补入原演员档案' : '已归档，待采用'
    await row(side).getByText(delivered).waitFor({ timeout: 16000 })
    // 文件登记早于任务终态。只在终态后冻结完整回执，避免将正常收尾误判为重写。
    for (let i = 0; i < 100 && (await read(side)).status === 'running'; i++) await page.waitForTimeout(100)
    const early = await read(side)
    assert.equal(early.status, 'succeeded')
    assert.equal((await read(front)).status, 'running')
    for (let i = 0; i < 90 && (await read(back)).status !== 'failed'; i++) await page.waitForTimeout(100)
    const failed = await read(back)
    const request = initial.request().headers()['idempotency-key']
    assert.ok(request)
    process.stdout.write(JSON.stringify({ request, front, side, back, error: failed.error_code }) + '\n')
    assert.equal(failed.status, 'failed')
    if (portrait) {
      const items = await members()
      assert.equal(items.length, 2)
      assert.ok(items.some(image => image.file_id === early.outputs[0].file_id && image.is_view_default))
      assert.equal(early.outputs[0].delivery_status, 'published')
      for (const id of [side, front, back]) {
        await page.goto(origin)
        await button('任务中心').click()
        await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
        const history = page.getByRole('dialog', { name: '任务历史' })
        await history.locator('[data-row-key="' + id + '"]').filter({ hasText: '演员补图' })
          .getByRole('button', { name: '查看结果' }).click({ timeout: 7000 })
        const dialog = page.getByRole('dialog', { name: '任务结果' })
        await dialog.getByText(new RegExp(id)).first().waitFor({ timeout: 5000 })
        const external = id === side ? '已受理并生成' : id === front ? '受理与产出无法核实' : '提供方已拒绝'
        await dialog.getByText('外部执行 · ' + external).waitFor({ timeout: 5000 })
        await dialog.getByText('文件归档 · ' + (id === side ? '已归档' : '未进入')).waitFor({ timeout: 5000 })
        await dialog.getByText('原目标 · ' + (id === side ? delivered : '未进入')).waitFor({ timeout: 5000 })
        if (id === side) assert.equal(await dialog.locator('li img').getAttribute('data-preview-file-id'), early.outputs[0].file_id)
        if (id !== back) assert.equal(await button('仅重试这一张').count(), 0)
      }
    } else {
      await open()
      await button('找回已提交的候选').click()
      await page.getByRole('button', { name: new RegExp(back) }).click()
    }
    const failedArea = portrait ? page.getByRole('dialog', { name: '任务结果' }) : row(back)
    await failedArea.getByRole('button', { name: '仅重试这一张' }).waitFor({ timeout: 5000 })
    assert.equal(failed.error_code, 'generation_rejected')
    const retryUrl = id => studio + '/generation-tasks/appearance-tasks/' + id + '/retry'
    for (const id of [front, side]) {
      assert.equal((await page.request.post(retryUrl(id))).status(), 409)
    }
    assert.equal(await button('仅重试这一张').count(), 1)
    const subject = ['default', 'admin']
    for (const denial of [{ denied_actions: ['execute'] }, { denied_actions: [portrait ? 'update' : 'create'] },
      { subject: ['default', 'artist'] }, { subject: ['another', 'admin'] }]) {
      await send(controls, { subject, ...denial })
      const rejected = await page.request.post(retryUrl(back))
      assert.ok([403, 404].includes(rejected.status()), await rejected.text())
    }
    await send(controls, { subject })
    await failedArea.getByText('外部执行 · 提供方已拒绝').waitFor()
    if (portrait) {
      const running = await read(front)
      assert.equal(running.status, 'running')
      assert.deepEqual(running.outputs, [])
      assert.deepEqual(failed.outputs, [])
      const before = (await send(controls)).media_calls
      assert.equal(before.length, 8)
      assert.deepEqual(before.slice(-3).map(call => call.body.prompt).sort(),
        [running, early, failed].map(task => task.metadata.appearance_candidate.execution_prompt).sort())
      await send(controls, { media_hold: false })
      for (let i = 0; i < 130 && (await read(front)).status !== 'succeeded'; i++) await page.waitForTimeout(100)
      assert.equal((await read(front)).status, 'succeeded')
      assert.deepEqual((await send(controls)).media_calls, before)
    }
    const retry = page.waitForResponse(r => r.url().endsWith('/' + back + '/retry'))
    // 浏览器定位完成再同时发出两个真实请求，避免单独接口提前完成。
    let concurrent
    await page.route(retryUrl(back).replace(api, origin), async route => {
      const [response, replay] = await Promise.all([route.fetch(), send(retryUrl(back), {})])
      concurrent = replay
      await route.fulfill({ response })
    }, { times: 1 })
    await failedArea.getByRole('button', { name: '仅重试这一张' }).click()
    const response = await retry
    assert.equal(response.status(), 201, await response.text())
    const { data: { task_id: child } } = await response.json()
    assert.notEqual(child, back)
    assert.equal(concurrent.task_id, child)
    assert.notEqual(concurrent.reused, (await response.json()).data.reused)
    const replay = await send(retryUrl(back), {})
    assert.equal(replay.task_id, child)
    assert.equal(replay.reused, true)
    const own = task => row(task).filter({ hasText: '任务编号 · ' + task })
    const done = async id => {
      if (portrait) {
        for (let i = 0; i < 130 && (await read(id)).status !== 'succeeded'; i++) await page.waitForTimeout(100)
      } else await own(id).getByText(delivered).waitFor({ timeout: 13000 })
      assert.equal((await read(id)).status, 'succeeded')
    }
    await done(child)
    const retried = await read(child)
    assert.equal(retried.retry_of_task_id, back)
    const initialReplay = await page.request.post(initial.url(), {
      data: initial.request().postDataJSON(), headers: { 'Idempotency-Key': initial.request().headers()['idempotency-key'] },
    })
    assert.equal(initialReplay.status(), 201, await initialReplay.text())
    assert.deepEqual((await initialReplay.json()).data.task_ids, [front, side, back])
    assert.deepEqual(retried.metadata.appearance_candidate.view, failed.metadata.appearance_candidate.view)
    assert.deepEqual(await read(side), early)
    if (!portrait) {
      assert.equal((await read(front)).status, 'running')
      await send(controls, { media_hold: false })
    }
    await done(front)
    const completed = await read(front)
    if (!portrait) {
      await open()
      await button('找回已提交的候选').click()
      await page.getByRole('button', { name: new RegExp(side) }).click()
    } else {
      await page.goto(origin + '/projects/' + project.id + '?tab=actors')
      await button('江涛').first().click()
      const final = await members()
      assert.equal(final.length, 4)
      assert.deepEqual(final.find(image => image.id === first.id), first)
      assert.equal((await read(back)).status, 'failed')
    }
    for (const [index, task] of [completed, early, retried].entries()) {
      const file = task.outputs[0].file_id
      const original = await page.request.get(studio + '/files/' + file + '/download')
      assert.equal(original.status(), 200)
      assert.equal((await original.body()).readUInt32BE(16), 91 + index)
      if (portrait) {
        assert.equal(task.outputs[0].delivery_status, 'published')
        assert.equal(task.metadata.appearance_candidate.portrait_actor_id, actor.id)
        const image = (await members()).find(item => item.file_id === file)
        assert.equal(image.view_angle, task.metadata.appearance_candidate.view.angle)
        assert.equal(image.is_primary, false)
        assert.equal(image.is_view_default, index !== 0)
      } else await own(task.task_id).getByText('输出 #1 · ' + file).waitFor({ timeout: 7000 })
      assert.equal(task.metadata.appearance_candidate.view.angle, ['FRONT', 'LEFT', 'BACK'][index])
      assert.equal((await send(studio + '/files/' + file)).usage_count, portrait ? 1 : 0)
      process.stdout.write(JSON.stringify({ task: task.task_id, file, angle: task.metadata.appearance_candidate.view.angle }) + '\n')
    }
    assert.equal((await read(back)).metadata.appearance_candidate.retry_task_id, child)
    assert.equal(await button('仅重试这一张').count(), 0)
    if (!portrait) assert.deepEqual((await send(actors + '?project_id=' + project.id)).items, [])
    const { calls, media_calls } = await send(controls)
    assert.deepEqual(calls, [])
    assert.equal(media_calls.length, portrait ? 9 : 4)
    const current = media_calls.slice(-4)
    assert.deepEqual(current.map(call => call.body.prompt.slice(-2)).sort(), ['侧面', '正面', '背面', '背面'])
    assert.deepEqual([completed, early, failed].map(task => task.metadata.appearance_candidate.execution_prompt), preview)
    const expected = [completed, early, failed, retried].map(task => task.metadata.appearance_candidate.execution_prompt)
    assert.deepEqual(current.map(call => call.body.prompt).sort(), expected.sort())
    for (const { body } of current) {
      assert.deepEqual(body, { prompt: body.prompt, model: 'gpt-image-1', n: 1, response_format: 'url' })
    }
    const backs = current.filter(call => call.body.prompt.endsWith('背面'))
    assert.deepEqual(backs[0], backs[1])
    if (portrait) await reopenJourney({
      pages: [page, peer], device, api, studio, actors: [[actor, await members()]],
      tasks: [completed, early, retried].map(task => [task.task_id, task.outputs[0].file_id]),
    })
  }
} finally { await cleanup() }
