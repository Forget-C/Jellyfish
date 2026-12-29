// 样本 I、Q。只经真实项目入口和公开文件、任务、演员接口核实原件保护。
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { appearanceSelection } from './appearance-selection.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t44-', port: 28344, apiPort: 29344,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1' },
})

// 各开一个连接，只按请求写完至收到响应头的时间核对重叠。
function exchange(url, data) {
  return new Promise((resolve, reject) => {
    const body = data && JSON.stringify(data)
    const req = request(url, {
      method: data ? 'POST' : 'DELETE', agent: false,
      headers: data && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    })
    let start
    req.on('error', reject)
    req.once('finish', () => { start = performance.now() })
    req.once('response', response => {
      const end = performance.now()
      let text = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { text += chunk })
      response.on('end', () => resolve({ start, end, code: response.statusCode, text }))
    })
    req.end(body)
  })
}

try {
  const fresh = () => device({ viewport: { width: 1440, height: 900 } })
  let page = await fresh()
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const tasks = api + '/api/v1/film/tasks/'
  const file = id => studio + '/files/' + id
  const entry = origin + '/projects/' + project.id + '?tab=actors'
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(entry)
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  const { submit, status } = appearanceSelection({ page, api, studio, send, button })
  const [front, spare] = await submit('江边青年', ['正面', '侧面'])
  const bytes = async id => {
    const response = await page.request.get(file(id) + '/download')
    assert.equal(response.status(), 200)
    return response.body()
  }
  const original = await bytes(front.file)
  const unused = await bytes(spare.file)
  assert.notDeepEqual(original, unused)
  await status(spare.task).getByRole('button', { name: '放到左侧' }).click()
  await button('移出对比').click()
  await page.getByRole('region', { name: '双图比较' }).waitFor({ state: 'hidden' })
  await status(spare.task).getByRole('button', { name: '选用这张图片' }).click()
  await button('取消选择').click()
  const recoverable = async () => {
    const detail = await send(file(spare.file))
    assert.deepEqual(detail.projects, { [project.id]: project.name })
    assert.equal(detail.usage_status, 'in_use')
    assert.equal(detail.usage_count, 1)
    assert.deepEqual(detail.task_locations, [{ task_id: spare.task, role: 'output', state: 'recoverable' }])
    assert.deepEqual(await bytes(spare.file), unused)
  }
  await recoverable()
  await send(controls, { pause_worker: true })
  const query = '?project_id=' + project.id
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  for (const useFirst of [true, false]) {
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: project.id, file: { name: 'reference.png', mimeType: 'image/png', buffer: original },
    } })
    const { data: { id } } = await upload.json()
    assert.equal((await send(file(id))).deletion_project_id, project.id)
    const use = () => exchange(endpoint, { appearance: '短发', references: [{ file_id: id, purpose: 'appearance' }] })
    const remove = () => exchange(file(id) + query)
    const results = await Promise.all([useFirst ? use() : remove(), sleep(9).then(useFirst ? remove : use)])
    const [created, deleted] = useFirst ? results : results.reverse()
    const overlap = Math.min(created.end, deleted.end) - Math.max(created.start, deleted.start)
    process.stdout.write(JSON.stringify({ id, useFirst, overlap, created, deleted }) + '\n')
    assert.ok(overlap > 0)
    if (useFirst) {
      assert.equal(created.code, 201)
      assert.equal(deleted.code, 409)
      const task = JSON.parse(created.text).data.task_id
      assert.equal((await send(tasks + task + '/result')).status, 'queued')
      assert.deepEqual((await send(file(id))).task_locations, [{ task_id: task, role: 'input', state: 'queued' }])
      assert.equal((await send(tasks + task + '/cancel', {})).status, 'cancelled')
      assert.equal((await send(file(id))).usage_status, 'history')
      assert.deepEqual(await bytes(id), original)
    } else {
      assert.equal(deleted.code, 200)
      assert.ok([404, 409, 410].includes(created.code))
      assert.equal((await page.request.get(file(id) + '/download')).status(), 410)
    }
  }
  const accepted = (await send(api + '/api/v1/film/tasks' + query)).items
  assert.deepEqual(accepted.map(item => item.status).sort(), ['cancelled', 'succeeded', 'succeeded'])
  assert.equal((await send(controls)).media_calls.length, 2)
  await send(controls, { pause_worker: false })
  const actors = studio + '/entities/actor'
  const adopt = async (name, action) => {
    await page.goto(entry + '&candidateTask=' + front.task)
    await status(front.task).getByRole('button', { name: action }).click()
    await page.getByRole('textbox', { name: '演员姓名' }).fill(name)
    const saved = page.waitForResponse(r => r.url().endsWith('/entities/actor/image-source') && r.request().method() === 'POST')
    await button('确认创建演员').click()
    const response = await saved
    assert.equal(response.status(), 201, await response.text())
    const actor = (await response.json()).data
    const path = actors + '/' + actor.id + '/images'
    const { items } = await send(path)
    assert.equal(items.length, 1)
    assert.equal(items[0].file_id, front.file)
    return { actor: actor.id, path, member: items[0] }
  }
  const first = await adopt('江涛', '选用这张图片')
  const second = await adopt('江河', '另行采用')
  await page.goto(entry + '&candidateTask=' + front.task)
  await status(front.task).getByRole('button', { name: '用作参考' }).click()
  await page.getByRole('textbox', { name: '外貌要求' }).fill('短发')
  if (await button('移除').count()) await button('移除').last().click()
  await page.getByRole('combobox', { name: '视角 1' }).click()
  await page.locator('.ant-select-item-option:visible').getByText('正面', { exact: true }).click()
  await send(controls, { media_hold: true })
  const pending = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await button('生成候选').click()
  const receipt = await pending
  assert.equal(receipt.status(), 201, await receipt.text())
  const { data: { task_ids } } = await receipt.json()
  assert.equal(task_ids.length, 1)
  const active = tasks + task_ids[0] + '/result'
  for (let i = 0; i < 100 && (await send(controls)).media_calls.length < 3; i++) await sleep(100)
  const calls = (await send(controls)).media_calls
  assert.equal(calls.length, 3)
  assert.deepEqual(calls[2].body.images, [{ image_url: 'data:image/png;base64,' + original.toString('base64') }])
  const check = async (people, running) => {
    const detail = await send(file(front.file))
    assert.equal(detail.usage_status, 'in_use')
    assert.deepEqual(detail.projects, { [project.id]: project.name })
    assert.equal(detail.usage_count, people.length + 1 + Number(running))
    assert.deepEqual(detail.asset_locations.map(row => row.asset_id).sort(), people.map(person => person.actor).sort())
    assert.deepEqual(detail.task_locations.find(row => row.role === 'input'),
      { role: 'input', task_id: task_ids[0], state: running ? 'running' : 'history' })
    assert.deepEqual(await bytes(front.file), original)
    assert.equal((await send(active)).status, running ? 'running' : 'succeeded')
    assert.ok(!(await send(active)).cancel_requested)
  }
  await page.close()
  page = await fresh()
  track(page)
  await check([first, second], true)
  await send(controls, { subject: ['default', 'library-manager'] })
  const hidden = await send(file(front.file))
  assert.deepEqual(hidden.task_locations, [])
  assert.equal(hidden.usage_count, null)
  assert.deepEqual(await bytes(front.file), original)
  const denied = await page.request.delete(file(front.file) + query)
  assert.ok([403, 409].includes(denied.status()), await denied.text())
  assert.ok(!(await denied.text()).includes(task_ids[0]))
  await send(controls, { subject: ['default', 'admin'] })
  for (const id of [front.file, spare.file]) {
    for (const suffix of ['', query, '/projects/' + project.id + '?request_id=' + crypto.randomUUID()]) {
      const response = await page.request.delete(file(id) + suffix)
      assert.equal(response.status(), 409, await response.text())
    }
  }
  const review = async () => {
    await page.goto(entry)
    await button('江涛').click()
    await button('查看多角度图片').click()
    await button('移除档案照 ' + first.member.id).click()
    return page.getByRole('dialog', { name: '移除档案照', exact: true })
  }
  const blocked = await review()
  await blocked.getByText('原件仍被在途任务使用，请等待任务结束').waitFor()
  assert.ok(await blocked.getByRole('button', { name: '确认移除' }).isDisabled())
  const member = first.path + '/' + first.member.id
  const scope = await send(member + '/removal')
  assert.equal((await page.request.delete(member + '?review=' + scope.review)).status(), 409)
  await check([first, second], true)
  await send(controls, { media_hold: false })
  for (let i = 0; i < 100 && (await send(active)).status === 'running'; i++) await sleep(100)
  await check([first, second], false)
  const ready = await review()
  const removed = page.waitForResponse(r => r.request().method() === 'DELETE')
  await ready.getByRole('button', { name: '确认移除' }).click()
  const response = await removed
  assert.equal(response.status(), 200, await response.text())
  await page.close()
  page = await fresh()
  track(page)
  await page.goto(entry + '&candidateTask=' + front.task)
  await page.getByRole('status').filter({ hasText: front.task }).getByText('已采用至演员「江河」').waitFor()
  assert.ok((await send(first.path)).items.every(row => !row.file_id))
  assert.deepEqual((await send(second.path)).items, [second.member])
  await check([second], false)
  await recoverable()
  const spareDetail = await send(file(spare.file))
  await page.goto(origin + '/projects/' + project.id + '?tab=files')
  await page.locator('[data-file-id="' + spare.file + '"]').getByRole('button', { name: '预览' + spareDetail.name }).click()
  await page.getByRole('dialog').getByText('候选保护', { exact: true }).waitFor()
  assert.deepEqual((await send(controls)).media_calls, calls)
  assert.deepEqual((await send(controls)).calls, [])
  process.stdout.write(JSON.stringify({ project: project.id, first: first.actor, second: second.actor, task_ids, calls: calls.length }) + '\n')
} finally {
  await cleanup()
}
