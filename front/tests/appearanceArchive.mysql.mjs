// 样本 P。只在受控下载、隔离存储处中断，不修改任务状态。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup, output } = await storyRuntime({
  prefix: 's05a3_t40-', port: 28340, apiPort: 29340,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: 'kling', CANDIDATE_VIEWS: '1' },
})
const record = data => process.stdout.write(JSON.stringify(data) + '\n')
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const row = id => page.getByRole('status').filter({ hasText: '任务编号 · ' + id })
  const read = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const archive = id => studio + '/generation-tasks/appearance-tasks/' + id + '/archive'
  const open = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button('新建').first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click()
  }
  const submit = async (text, views = []) => {
    await open()
    await page.getByRole('textbox', { name: '外貌要求' }).fill(text)
    if (views.length > 1) await button('增加一张').click()
    for (const [i, name] of views.entries()) {
      await page.getByRole('combobox', { name: '视角 ' + (i + 1) }).click()
      await page.locator('.ant-select-item-option:visible').getByText(name, { exact: true }).click()
      await page.locator('.ant-select-item-option:visible').first().waitFor({ state: 'hidden' })
    }
    const pending = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
    await button('生成候选').click()
    const response = await pending
    assert.equal(response.status(), 201, await response.text())
    const tasks = (await response.json()).data.task_ids
    const request = response.request().headers()['idempotency-key']
    assert.ok(request)
    record({ request, tasks })
    return tasks
  }
  const recover = async id => {
    const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/archive'))
    await row(id).getByRole('button', { name: '取回原图并重新归档' }).click({ timeout: 5000 })
    const archived = await receipt
    assert.equal(archived.status(), 201, await archived.text())
    return (await archived.json()).data.task_id
  }
  const failed = async id => {
    await row(id).getByText('文件归档 · 失败').waitFor({ timeout: 20000 })
    const result = await read(id)
    assert.equal(result.status, 'failed')
    assert.equal(result.metadata.appearance_candidate.external_status, 'succeeded')
    assert.deepEqual(result.outputs, [])
    assert.equal(await row(id).getByRole('button', { name: '选用这张图片' }).count(), 0)
    const submissions = (await send(controls)).media_calls.filter(c => c.submit)
    assert.ok(submissions.every(c => c.body?.contents), '缺少远端创建实收，无法逐项核对取回来源')
    record({ id, failed: result.error_code, media: (await send(controls)).media_calls })
  }
  const done = async (id, source) => {
    await row(id).getByText('已归档，待采用').waitFor({ timeout: 16000 })
    for (let i = 0; i < 100 && (await read(id)).status === 'running'; i++) await page.waitForTimeout(100)
    const result = await read(id)
    assert.equal(result.metadata.appearance_candidate.archive_source, source)
    assert.equal(result.status, 'succeeded')
    assert.equal(result.outputs.length, 1)
    if (source) {
      const original = await read(source)
      assert.deepEqual(original.outputs, [])
      assert.equal(original.metadata.appearance_candidate.retry_task_id, id)
      for (const key of ['execution_prompt', 'batch_id', 'creation_id', 'view']) {
        assert.deepEqual(result.metadata.appearance_candidate[key], original.metadata.appearance_candidate[key])
      }
    }
    const file = studio + '/files/' + result.outputs[0].file_id
    const detail = await send(file)
    assert.deepEqual(detail.projects, { [project.id]: project.name })
    assert.equal(detail.visible_usage_count, 0)
    const bytes = await page.request.get(file + '/download')
    assert.equal(bytes.status(), 200)
    const digest = createHash('sha256').update(await bytes.body()).digest('hex')
    record({ id, source, outputs: result.outputs, digest })
    return digest
  }
  const subject = ['default', 'artist']
  await send(controls, { subject, media_hold: false, media_download_reply: 'lost' })
  const [id] = await submit('黑发青年')
  await failed(id)
  for (const denial of [{ denied_actions: ['execute'] }, { denied_actions: ['create'] },
    { subject: ['default', 'admin'] }, { subject: ['another', 'artist'] }]) {
    await send(controls, { subject, ...denial })
    const denied = await page.request.post(archive(id))
    assert.ok([403, 404].includes(denied.status()), await denied.text())
  }
  await send(controls, { subject })
  let concurrent
  await page.route(archive(id).replace(api, origin), async route => {
    const [response, replay] = await Promise.all([route.fetch(), send(archive(id), {})])
    concurrent = replay
    await route.fulfill({ response })
  }, { times: 1 })
  const child = await recover(id)
  assert.equal(concurrent.task_id, child)
  const digest = await done(child, id)
  const { media_calls: calls } = await send(controls)
  assert.equal(digest, calls[2].digest)
  assert.equal(calls.filter(item => item.submit).length, 1)
  assert.equal((await send(archive(id), {})).task_id, child)
  assert.equal((await page.request.post(archive(child))).status(), 409)
  // 先暂停领取，独占这一个输出的存储父路径。另一视角应能正常归档。
  await send(controls, { pause_worker: true })
  const [front, side] = await submit('青年短发', ['正面', '侧面'])
  const generated = join(output, 'media', 'generated')
  const block = join(generated, front)
  await writeFile(block, '', { flag: 'wx' })
  await send(controls, { pause_worker: false })
  await failed(front)
  await unlink(block)
  const sideDigest = await done(side)
  const early = await read(side)
  await open()
  await button('找回已提交的候选').click()
  await page.getByRole('button', { name: new RegExp(front) }).click()
  const replacement = await recover(front)
  const frontDigest = await done(replacement, front)
  assert.notEqual(sideDigest, frontDigest)
  assert.deepEqual(await read(side), early)
  const media = (await send(controls)).media_calls
  assert.equal(media.filter(c => c.digest === frontDigest).length, 2)
  assert.equal(media.filter(c => c.digest === sideDigest).length, 1)
  await send(controls, { media_download_reply: 'lost' })
  const [missing] = await submit('青年长发')
  await failed(missing)
  await send(controls, { media_download_reply: 'expired' })
  const expired = await recover(missing)
  await failed(expired)
  await row(expired).getByText('原图已过期，无法取回。未重新生成。').waitFor({ timeout: 5000 })
  assert.equal((await page.request.post(archive(expired))).status(), 409)
  const all = await send(controls)
  assert.equal(all.media_calls.filter(c => c.submit).length, 4)
  assert.equal(all.media_calls.filter(c => c.poll).length, 7)
  assert.equal(all.media_calls.filter(c => c.download).length, 7)
  assert.deepEqual(all.calls, [])
  // 按实际提示词和原件摘要匹配远端任务。两视角可能乱序受理，不能按下标配对。
  for (const [task, output, replies] of [
    [id, digest, ['lost', undefined]], [front, frontDigest, [undefined, undefined]],
    [side, sideDigest, [undefined]], [missing, null, ['lost', 'expired']],
  ]) {
    const prompt = (await read(task)).metadata.appearance_candidate.execution_prompt
    const submissions = all.media_calls.filter(c => c.submit && c.body.contents[0].text === prompt)
    assert.equal(submissions.length, 1)
    const { submit: remote, body } = submissions[0]
    assert.equal(body.settings.n, 1)
    const polls = all.media_calls.filter(c => c.poll === remote)
    const downloads = all.media_calls.filter(c => c.download === '/' + remote + '.png')
    assert.equal(polls.length, replies.length)
    assert.deepEqual(downloads.map(c => c.reply), replies)
    if (output) assert.ok(downloads.every(c => c.digest === output))
    record({ task, remote, queries: polls.length, downloads: downloads.length, output })
  }
  assert.deepEqual((await readdir(generated)).sort(), [child, side, replacement].sort())
  assert.equal((await send(studio + '/entities/actor?project_id=' + project.id)).items.length, 0)
  // HTTP 200 的坏图不能登记。已上传但未登记的留存损坏也不能屏蔽远端原件。
  for (const [scenario, fault] of [
    ['截断下载', { media_download_reply: 'truncated' }],
    ['损坏留存', { media_upload_loss: true }],
  ]) {
    const before = (await send(controls)).media_calls.length
    await send(controls, fault)
    const [source] = await submit(scenario)
    await failed(source)
    if (fault.media_upload_loss) await writeFile(join(generated, source, '0'), 'broken', { flag: 'r+' })
    const recovered = await done(await recover(source), source)
    const calls = (await send(controls)).media_calls.slice(before)
    assert.deepEqual(calls.filter(c => c.submit).map(c => c.submit), [calls[0].submit])
    assert.deepEqual(calls.filter(c => c.poll).map(c => c.poll), [calls[0].submit, calls[0].submit])
    assert.deepEqual(calls.filter(c => c.download).map(c => c.digest), [recovered, recovered])
  }
  // 错号失败不算原任务已失败。匹配的明确失败才允许手动单张重试。
  for (const reply of ['mismatched', 'failed']) {
    await send(controls, { media_poll_reply: reply })
    const before = (await send(controls)).media_calls.length
    const [source] = await submit('远端回执 ' + reply)
    for (let i = 0; i < 120 && (await read(source)).status !== 'failed'; i++) await page.waitForTimeout(100)
    const result = await read(source)
    assert.equal(result.status, 'failed')
    const retry = row(source).getByRole('button', { name: '仅重试这一张' })
    if (reply === 'mismatched') {
      assert.notEqual(result.error_code, 'provider_failed')
      assert.equal((await page.request.post(archive(source).replace('/archive', '/retry'))).status(), 409)
      assert.equal(await retry.count(), 0)
      continue
    }
    assert.equal(result.error_code, 'provider_failed')
    const receipt = page.waitForResponse(r => r.url().endsWith('/' + source + '/retry'))
    await retry.click({ timeout: 5000 })
    const retried = (await (await receipt).json()).data.task_id
    await done(retried)
    assert.equal((await read(retried)).retry_of_task_id, source)
    const calls = (await send(controls)).media_calls.slice(before)
    assert.equal(calls.filter(c => c.submit).length, 2)
    assert.equal(calls.filter(c => c.download).length, 1)
  }
  const final = await send(controls)
  const totals = Object.fromEntries(['submit', 'poll', 'download'].map(kind =>
    [kind, final.media_calls.filter(call => call[kind]).length]))
  record({ totals, texts: final.calls.length })
  assert.deepEqual(totals, { submit: 9, poll: 14, download: 12 })
  assert.deepEqual(final.calls, [])
  const file = studio + '/files/' + (await read(child)).outputs[0].file_id
  await send(controls, { subject: ['another', 'artist'] })
  assert.equal((await page.request.get(file + '/download')).status(), 404)
  await send(controls, { subject: ['default', 'admin'] })
  assert.equal((await page.request.delete(file)).status(), 409)
} finally { await cleanup() }
