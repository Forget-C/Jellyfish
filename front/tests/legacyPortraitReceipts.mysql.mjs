// 将 b9ef6511d 独立导出至 PORTRAIT_OLD_TREE。只将本版本的浏览器测试服务器复制到旧树同路径。
// 两次启动共用独占的 JELLYFISH_BROWSER_OUTPUT 和同一个新建 MySQL 测试库。仅第一次播种。
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { storyboardRequests } from './browser-runtime.mjs'
import { migratePortraitFixture } from './portraitCutover.mjs'
import { storyRuntime } from './story-runtime.mjs'

const old = await import(process.env.PORTRAIT_OLD_TREE + '/front/tests/story-runtime.mjs')
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
const start = async phase => {
  const runtime = await (phase === 'resume' ? storyRuntime : old.storyRuntime)({
    env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: phase },
    prefix: 's05a5_t04-', port: 28404, apiPort: 29404,
  })
  const page = await runtime.device({ viewport: { width: 1440, height: 900 } })
  const controls = runtime.api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  return { ...runtime, page, send, control: data => send(controls, data) }
}
async function until(read) {
  for (let i = 0; i < 150; i++) {
    if (await read()) return
    await delay(200)
  }
  assert.fail(String(read))
}
const oldApp = await start('')
const { studio, api, origin, send, page } = oldApp
const project_id = crypto.randomUUID()
const tasks = api + '/api/v1/film/tasks/'
const samples = []
const refs = []
const media = ids => ({ references: ids.map((file_id, ordinal) => ({ file_id, ordinal, media_kind: 'image' })) })
try {
  await send(studio + '/projects', { id: project_id, name: '历史试妆', style: '真人都市' })
  // MySQL 的项目创建时间只有秒精度，原项目必须能与同秒重建区分。
  await delay(1100)
  for (const color of ['red', 'blue']) {
    const png = await page.evaluate(color => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL().split(',')[1]
    }, color)
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      project_id, file: { name: color + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
    } })
    assert.ok(response.ok(), await response.text())
    refs.push((await response.json()).data.id)
  }
  for (const [kind, name] of [['character', '林渡'], ['actor', '江涛']]) {
    const id = crypto.randomUUID()
    const collection = studio + '/entities/' + kind
    await send(collection, { id, name, project_id })
    const entity = collection + '/' + id
    const slot = await send(entity + '/images', {})
    const url = studio + '/generation-tasks/' + kind + 's/' + id + '/slots/' + slot.id + '/tasks'
    const headers = { 'Idempotency-Key': crypto.randomUUID() }
    const data = { model_id: 'story-image-model', execution_prompt: name + (kind === 'actor' ? '雪夜' : '短发'), media: media(refs),
      operation_input: { kind: 'image_generation', target_ratio: '1:1' } }
    const response = await page.request.post(url, { data, headers })
    assert.equal(response.status(), 201, await response.text())
    const task = (await response.json()).data.task_id
    samples.push({ kind, id, entity, url, task, data, headers })
    await until(async () => (await send(tasks + task + '/result')).status === 'succeeded')
    const [output] = (await send(tasks + task + '/result')).outputs
    const download = await page.request.get(studio + '/files/' + output.file_id + '/download')
    assert.ok(download.ok())
    samples.at(-1).digest = createHash('sha256').update(await download.body()).digest('hex')
  }
  assert.notEqual(samples[0].digest, samples[1].digest)
  const { media_calls, calls } = await oldApp.control()
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(c => c.body.prompt), samples.map(s => s.data.execution_prompt))
} finally {
  await oldApp.cleanup()
}
migratePortraitFixture()
const current = await start('resume')
try {
  const { page: tab, send: read, control } = current
  await control({ pause_worker: false, media_hold: false })
  const owner = ['default', 'admin']
  for (const sample of samples) {
    const { task, url, headers, data, entity, id, kind, digest } = sample
    const result = tasks + task + '/result'
    const replay = (changes = {}) => tab.request.post(url, { data, headers, ...changes })
    const check = async removed => {
      const receipt = await replay()
      assert.equal(receipt.status(), 201, await receipt.text())
      const response = (await receipt.json()).data
      assert.equal(response.task_id, task)
      assert.ok(response.reused)
      const history = await read(result)
      const basis = history.metadata.legacy_portrait
      assert.equal(history.status, 'succeeded')
      assert.equal(basis.target_removed, removed)
      assert.equal(basis.entity_id, id)
      assert.equal(basis.asset_type, kind)
      assert.equal(basis.execution_prompt, data.execution_prompt)
      assert.equal(basis.model_id, data.model_id)
      assert.equal(basis.parameters.target_ratio, '1:1')
      assert.deepEqual(basis.references, data.media.references.map(({ file_id, ordinal }) => ({ file_id, ordinal })))
      const download = await tab.request.get(studio + '/files/' + history.outputs[0].file_id + '/download')
      assert.ok(download.ok())
      assert.equal(createHash('sha256').update(await download.body()).digest('hex'), digest)
      process.stdout.write(JSON.stringify({ task, basis, digest }) + '\n')
      for (const options of [{ headers: {} }, { headers: { 'Idempotency-Key': crypto.randomUUID() } },
        { data: { ...data, execution_prompt: '改参' } }, { data: { ...data, media: media([...refs].reverse()) } }]) {
        const denied = await replay(options)
        assert.ok([404, 409].includes(denied.status()), await denied.text())
        assert.ok(!(await denied.text()).includes(task))
      }
      const wrong = await tab.request.post(url.replace(id, crypto.randomUUID()), { data, headers })
      assert.equal(wrong.status(), 404)
      for (const action of ['retry', 'delivery']) {
        const retry = await tab.request.post(studio + '/generation-tasks/appearance-tasks/' + task + '/' + action)
        assert.ok([404, 409].includes(retry.status()), await retry.text())
      }
      await control({ subject: ['default', 'artist'] })
      assert.ok([403, 404, 409].includes((await replay()).status()))
      const shared = await tab.request.get(result)
      assert.ok(!(await shared.text()).includes(data.execution_prompt))
      await control({ subject: owner, denied_projects: [project_id] })
      assert.ok([403, 404].includes((await replay()).status()))
      assert.equal((await tab.request.get(result)).status(), 404)
      await control({ subject: owner })
    }
    const before = await read(entity + '/images')
    await check(false)
    assert.deepEqual(await read(entity + '/images'), before)
    const review = await read(entity + '/removal')
    await read(entity + '?review=' + review.review, undefined, 'DELETE')
    await check(true)
    assert.equal((await tab.request.get(entity)).status(), 404)
  }
  const records = (await read(tasks + '?project_id=' + project_id)).items
  assert.deepEqual(records.map(row => row.task_id).sort(), samples.map(s => s.task).sort())
  assert.ok(records.every(row => !row.source))
  await tab.goto(origin, { timeout: 60000 })
  await tab.getByRole('button', { name: '任务中心', exact: true }).click()
  await tab.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const history = tab.getByRole('dialog', { name: '任务历史' })
  for (const sample of samples) {
    await history.locator('[data-row-key="' + sample.task + '"]').getByRole('button', { name: '查看结果' }).click()
    const detail = tab.getByRole('dialog', { name: '任务结果' })
    await detail.getByText(sample.data.execution_prompt).waitFor()
    const text = await detail.innerText()
    assert.ok(text.includes(sample.id) && text.includes('1:1') && text.includes('gpt-image-1'))
    assert.ok(text.indexOf(refs[0]) >= 0 && text.indexOf(refs[1]) > text.indexOf(refs[0]))
    await detail.locator('img').first().waitFor()
    await tab.keyboard.press('Escape')
    await detail.waitFor({ state: 'hidden' })
  }
  // 同号项目已经不是任务原属范围。即使发起人相同，也不能接回历史。
  await read(studio + '/projects/' + project_id, undefined, 'DELETE')
  await read(studio + '/projects', { id: project_id, name: '历史试妆', style: '真人都市' })
  for (const { task, url, data, headers } of samples) {
    assert.equal((await tab.request.get(tasks + task + '/result')).status(), 404)
    assert.equal((await tab.request.post(url, { data, headers })).status(), 404)
  }
  assert.deepEqual((await control()).media_calls, [])
  assert.deepEqual((await control()).calls, [])
} finally {
  await current.cleanup()
}
