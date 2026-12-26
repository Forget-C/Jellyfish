// 样本 E：一批在途，继续生成另一批。使用新的浏览器从实际任务重开。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t16-', port: 28316, apiPort: 29316,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1' },
})
try {
  let page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button('新建').first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click()
  }
  const submit = async text => {
    await page.getByRole('textbox', { name: '外貌要求' }).fill(text)
    const pending = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
    await button('生成候选').click()
    const response = await pending
    assert.equal(response.status(), 201, await response.text())
    const { data } = await response.json()
    recordEvidence({ text, data })
    return data
  }
  await open()
  await send(controls, { media_hold: true })
  await page.getByRole('combobox', { name: '视角 1' }).click()
  await page.locator('.ant-select-item-option:visible').getByText('正面', { exact: true }).click()
  const a = await submit('卷发')
  assert.match(a.creation_id, /^[a-f0-9]{32}$/)
  await button('继续调整').click()
  const b = await submit('短发')
  assert.equal(a.creation_id, b.creation_id)
  assert.equal(new Set([a.creation_id, a.batch_id, b.batch_id, a.task_id, b.task_id]).size, 5)
  await page.getByText('已归档，待采用').waitFor({ timeout: 12000 })
  const result = task => send(api + '/api/v1/film/tasks/' + task.task_id + '/result')
  assert.equal((await result(a)).status, 'running')
  assert.equal((await result(b)).status, 'succeeded')
  const rounds = studio + '/generation-tasks/appearance-candidates/' + a.creation_id + '/rounds'
  const byProject = rounds + '?project_id=' + project.id
  const expected = [b, a].map(({ batch_id, task_ids }) => ({ batch_id, task_ids }))
  assert.deepEqual(await send(byProject), expected)
  const roundButtons = () => page.getByRole('button', { name: /^第 \d+ 批/ })
  const checkOrder = async () => {
    await roundButtons().nth(1).waitFor({ timeout: 6000 })
    assert.deepEqual(await roundButtons().allTextContents(), ['第 2 批 · 1 张', '第 1 批 · 1 张'])
  }
  await checkOrder()
  const reopen = async () => {
    await page.context().close()
    page = await device({ viewport: { width: 1440, height: 900 } })
    track(page)
  }
  const find = async item => {
    await button('找回已提交的候选').click()
    await page.getByRole('button', { name: new RegExp(item.task_id) }).click()
    await page.getByText('任务编号 · ' + item.task_id).waitFor()
  }
  await reopen()
  await open()
  await find(a)
  await checkOrder()
  await page.getByText('等待生成和归档').waitFor({ timeout: 4000 })
  await roundButtons().first().click()
  const read = async (item, width) => {
    await page.getByText('任务编号 · ' + item.task_id).waitFor()
    await page.getByRole('status').filter({ hasText: item.task_id }).getByText('已归档，待采用').waitFor({ timeout: 12000 })
    const { outputs, metadata: { appearance_candidate: basis } } = await result(item)
    assert.equal(basis.creation_id, item.creation_id)
    assert.equal(basis.batch_id, item.batch_id)
    assert.equal(outputs.length, 1)
    const id = outputs[0].file_id
    assert.ok((await page.getByRole('img', { name: '外貌候选', exact: true }).getAttribute('src')).includes(id))
    const original = await page.request.get(studio + '/files/' + id + '/download')
    assert.equal(original.status(), 200)
    assert.equal((await original.body()).readUInt32BE(16), width)
    recordEvidence({ task: item.task_id, file: id, width })
    return id
  }
  const firstShown = await read(b, 92)
  await button('放到左侧').click({ timeout: 3500 })
  const compare = side => page.getByRole('group', { name: side, exact: true })
  const checkPhoto = async (side, id) => {
    const image = compare(side).getByRole('img', { name: '对比照片', exact: true })
    assert.ok((await image.getAttribute('src', { timeout: 4000 })).includes(id))
  }
  await checkPhoto('左侧', firstShown)
  const phase = name => button(name).and(page.locator('[aria-current="step"]')).waitFor({ timeout: 4000 })
  const select = side => compare(side).getByRole('button', { name: '选用此图', exact: true }).click({ timeout: 4000 })
  const checkChosen = async id => {
    await phase('核对建档')
    assert.ok((await page.getByRole('img', { name: '外貌候选', exact: true }).getAttribute('src')).includes(id))
    await button('生成与选择').click()
  }
  await select('左侧')
  await checkChosen(firstShown)
  await send(controls, { media_hold: false })
  for (let i = 0; i < 100 && (await result(a)).status === 'running'; i++) await page.waitForTimeout(100)
  assert.equal((await result(a)).status, 'succeeded')
  assert.equal(await read(b, 92), firstShown)
  await checkOrder()
  await roundButtons().last().click()
  const late = await read(a, 91)
  assert.notEqual(late, firstShown)
  await button('放到右侧').click()
  await checkPhoto('左侧', firstShown)
  await checkPhoto('右侧', late)
  await page.setViewportSize({ width: 375, height: 768 })
  const panel = page.getByRole('region', { name: '双图比较' })
  const bounds = await panel.boundingBox()
  const left = await compare('左侧').boundingBox()
  const right = await compare('右侧').boundingBox()
  assert.ok(left.y === right.y && left.x + left.width <= right.x && bounds.x + bounds.width <= 375)
  assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth))
  const zoom = async (side, id) => {
    const enlarge = compare(side).getByRole('button', { name: '放大', exact: true })
    await enlarge.press('Enter')
    const image = page.locator('.ant-image-preview-img')
    await image.waitFor({ timeout: 4000 })
    assert.ok((await image.getAttribute('src')).includes(id))
    await page.keyboard.press('Escape')
    await image.waitFor({ state: 'hidden', timeout: 4000 })
  }
  await zoom('左侧', firstShown)
  await zoom('右侧', late)
  await button('核对建档').click()
  await checkChosen(firstShown)
  await compare('左侧').getByRole('button', { name: '取消选用' }).click()
  await select('右侧')
  await checkChosen(late)
  await button('取消选择').click()
  await checkPhoto('左侧', firstShown)
  await checkPhoto('右侧', late)
  await page.getByRole('img', { name: '外貌候选', exact: true }).click()
  await page.locator('.ant-image-preview-img').waitFor({ timeout: 4000 })
  assert.ok((await page.locator('.ant-image-preview-img').getAttribute('src')).includes(late))
  await page.keyboard.press('Escape')
  await reopen()
  await open()
  const c = await submit('浅发')
  assert.notEqual(a.creation_id, c.creation_id)
  await read(c, 92)
  await find(b)
  await checkOrder()
  await read(b, 92)
  await find(c)
  await read(c, 92)
  assert.equal(await roundButtons().count(), 0)
  await reopen()
  await page.goto(origin)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const history = page.getByRole('dialog', { name: '任务历史' })
  await history.locator('tr[data-row-key="' + a.task_id + '"]').getByRole('button', { name: '查看', exact: true }).click({ timeout: 5000 })
  await checkOrder()
  assert.equal(await read(a, 91), late)
  await button('放到左侧').click()
  await roundButtons().first().click()
  await button('放到右侧').click()
  await button('继续调整').click()
  const d = await submit('长发')
  assert.equal(d.creation_id, a.creation_id)
  const third = await read(d, 92)
  assert.notEqual(third, firstShown)
  await button('放到左侧').click()
  await checkPhoto('左侧', third)
  await checkPhoto('右侧', firstShown)
  await roundButtons().last().click()
  await button('放到右侧').click()
  await checkPhoto('左侧', third)
  await checkPhoto('右侧', late)
  await compare('右侧').getByRole('button', { name: '移出对比' }).click()
  await checkPhoto('左侧', third)
  assert.equal(await compare('右侧').getByRole('img').count(), 0)
  await page.goto(origin)
  assert.deepEqual(await send(byProject), [{ batch_id: d.batch_id, task_ids: d.task_ids }, ...expected])
  assert.equal((await page.request.get(rounds)).status(), 404)
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  const submitGroup = creation_id => page.request.post(endpoint, { data: { appearance: '无效', creation_id } })
  assert.equal((await submitGroup('bad')).status(), 422)
  assert.equal((await submitGroup(a.task_id)).status(), 404)
  for (const subject of [['default', 'artist'], ['another', 'admin']]) {
    await send(controls, { subject })
    assert.equal((await page.request.get(byProject)).status(), 404)
    assert.equal((await submitGroup(a.creation_id)).status(), 404)
    assert.equal((await page.request.get(api + '/api/v1/film/tasks/' + a.task_id + '/result')).status(), 404)
  }
  await send(controls, { subject: ['default', 'admin'], denied_actions: ['execute'] })
  assert.equal((await submitGroup(a.creation_id)).status(), 403)
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual((await send(studio + '/entities/actor?project_id=' + project.id)).items, [])
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(call => call.body.prompt), [defaultPrompt('卷发') + '\n视角：正面', defaultPrompt('短发'), defaultPrompt('浅发'), defaultPrompt('长发')])
  recordEvidence({ project: project.id, media: media_calls.map(call => call.body), calls })
} finally {
  await cleanup()
}
