// 样本 E/G：同次创建跨批选图，按实际提交核实建档成员和重放。
import { recordEvidence } from './appearance-evidence.mjs'
import { appearanceSelection } from './appearance-selection.mjs'
import { deniedCandidateAdoption } from './appearance-private-adoption.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t18-', port: 28318, apiPort: 29318,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '江边', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const actors = studio + '/entities/actor'
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  const { submit, status, choose } = appearanceSelection({ page, api, studio, send, button })
  const submitted = page.waitForRequest(r => r.url().endsWith('/appearance-candidates') && r.method() === 'POST')
  const [front, spare] = await submit('卷发', ['正面', '背面'])
  await status(front.task).getByRole('button', { name: '选用这张图片' }).click()
  await page.getByRole('dialog', { name: '智能创建' }).getByRole('button', { name: '返回' }).click()
  await button('继续编辑').click({ timeout: 3500 })
  await button('生成与选择').click()
  await status(spare.task).getByRole('button', { name: '选用这张图片' }).click()
  await status(spare.task).getByRole('button', { name: '取消选择' }).click()
  await page.reload()
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await button('恢复本机草稿').click({ timeout: 4000 })
  await button('生成与选择').click()
  await status(front.task).getByRole('button', { name: '取消选择' }).click()
  await page.getByText('已暂存到本浏览器，清除数据或换设备后无法恢复。').waitFor({ state: 'hidden', timeout: 3000 })
  await button('继续调整').click()
  const [side, alternate] = await submit('短发', ['侧面', '正面'])
  await button('继续调整').click()
  const [unknown] = await submit('浅发', [null])
  await choose(1, front)
  await page.getByRole('textbox', { name: '演员姓名' }).fill('江涛')
  await page.getByRole('textbox', { name: '外貌补充信息（可选）' }).fill('眉尾短痣')
  await button('生成与选择').click()
  await choose(2, side)
  await status(front.task).getByRole('img', { name: '外貌候选' }).waitFor({ timeout: 3500 })
  await status(side.task).getByRole('button', { name: '设为主图' }).click()
  await button('生成与选择').click()
  await choose(2, alternate)
  await status(alternate.task).getByRole('button', { name: '设为视角默认图' }).click()
  await button('生成与选择').click()
  await choose(3, unknown)
  await page.getByText('已选 4 张照片，共同创建一位演员。').waitFor()
  assert.equal(await page.getByRole('textbox', { name: '演员姓名' }).inputValue(), '江涛')
  const expected = [
    [front, 'FRONT', false, false], [side, 'LEFT', true, true],
    [alternate, 'FRONT', false, true], [unknown, 'UNKNOWN', false, false],
  ]
  for (const [{ task, file }, , primary, preferred] of expected) {
    const row = status(task)
    assert.ok((await row.getByRole('img', { name: '外貌候选' }).getAttribute('src')).includes(file))
    assert.equal(await row.getByText('主图', { exact: true }).count(), Number(primary))
    assert.equal(await row.getByText('视角默认图', { exact: true }).count(), Number(preferred))
  }
  assert.deepEqual((await send(actors + '?project_id=' + project.id)).items, [])
  const pending = page.waitForResponse(r => r.url().endsWith('/actor/image-source') && r.request().method() === 'POST')
  await button('确认创建演员').click()
  const saved = await pending
  assert.equal(saved.status(), 201, await saved.text())
  const actor = (await saved.json()).data
  const payload = saved.request().postDataJSON()
  assert.equal(actor.name, '江涛')
  assert.equal(actor.supplementary_info, '眉尾短痣')
  assert.equal(actor.origin, 'created')
  assert.equal(actor.id, payload.id)
  assert.equal((await send(actors + '/image-source', payload)).id, actor.id)
  assert.equal((await page.request.post(actors + '/image-source', { data: { ...payload, images: payload.images.slice(1) } })).status(), 409)
  await button('确认创建演员').waitFor({ state: 'hidden', timeout: 4000 })
  await page.context().close()
  const fresh = await device({ viewport: { width: 1440, height: 900 } })
  track(fresh)
  await fresh.goto(origin + '/projects/' + project.id + '?tab=actors')
  await fresh.getByText('江涛', { exact: true }).first().waitFor({ timeout: 5000 })
  assert.deepEqual((await send(actors + '?project_id=' + project.id)).items.map(item => item.id), [actor.id])
  const members = (await send(actors + '/' + actor.id + '/images')).items
  assert.equal(members.length, expected.length)
  for (const [{ task, file }, angle, primary, preferred] of expected) {
    const member = members.find(item => item.file_id === file)
    assert.equal(member.view_angle, angle)
    assert.equal(member.is_primary, primary)
    assert.equal(member.is_view_default, preferred)
    const detail = await send(studio + '/files/' + file)
    const source = await send(api + '/api/v1/film/tasks/asset-images/actor/' + actor.id + '/' + member.id + '/parameters')
    assert.equal(source?.task_id, task)
    assert.equal(detail.usage_count, 1)
    assert.equal(detail.asset_locations[0].asset_id, actor.id)
    assert.equal(detail.asset_locations[0].image_id, member.id)
    assert.equal((await send(api + '/api/v1/film/tasks/' + task + '/result')).outputs[0].file_id, file)
  }
  const unused = await send(studio + '/files/' + spare.file)
  assert.equal(unused.usage_status, 'history')
  assert.deepEqual(unused.asset_locations, [])
  await fresh.getByRole('button', { name: '新建', exact: true }).first().click()
  await fresh.getByRole('button', { name: /^智能创建/ }).click()
  await fresh.getByRole('button', { name: '找回已提交的候选' }).click()
  await fresh.getByRole('button').filter({ hasText: front.task }).click()
  await fresh.getByRole('status').filter({ hasText: front.task }).getByText('已采用至演员「江涛」').waitFor({ timeout: 5000 })
  const spareRow = fresh.getByRole('status').filter({ hasText: spare.task })
  await spareRow.getByText('已归档，待采用').waitFor({ timeout: 5000 })
  assert.ok((await spareRow.getByRole('img', { name: '外貌候选' }).getAttribute('src')).includes(spare.file))
  await fresh.goto(origin + '/projects/' + project.id + '?tab=actors')
  await fresh.getByRole('button', { name: '江涛', exact: true }).first().click()
  await fresh.getByRole('button', { name: '查看原任务', exact: true }).first().click({ timeout: 5000 })
  const dialog = fresh.getByRole('dialog', { name: '任务结果' })
  await dialog.getByText('已采用至演员「江涛」').waitFor({ timeout: 5000 })
  await dialog.getByText('输出 #1 · ' + side.file).waitFor({ timeout: 4000 })
  await dialog.getByText('#' + side.task).waitFor({ timeout: 4000 })
  await fresh.goto('about:blank')
  const tasks = api + '/api/v1/film/tasks'
  const asset = actors + '/' + actor.id
  const generation = studio + '/generation-tasks'
  const basis = (await send(tasks + '/' + spare.task + '/result')).metadata.appearance_candidate
  const rounds = generation + '/appearance-candidates/' + basis.creation_id + '/rounds?project_id=' + project.id
  assert.equal((await send(rounds)).length, 3)
  const request = await submitted
  const key = request.headers()['idempotency-key']
  assert.ok(key)
  const originals = []
  for (const photo of [front, spare]) {
    const url = studio + '/files/' + photo.file
    const download = await fresh.request.get(url + '/download')
    assert.equal(download.status(), 200)
    originals.push({ ...photo, url, bytes: await download.body() })
  }
  for (const subject of [['default', 'editor'], ['default', 'library-manager'], ['default', 'reader'], ['another', 'admin']]) {
    await send(controls, { subject })
    const adoption = await deniedCandidateAdoption(fresh, asset, project.id, spare.task, spare.file)
    if (subject[0] === 'default') {
      const replay = await fresh.request.post(request.url(), {
        data: request.postDataJSON(), headers: { 'Idempotency-Key': key },
      })
      assert.equal(replay.status(), subject[1] === 'reader' ? 403 : 409)
    }
    assert.deepEqual((await send(tasks)).items, [])
    assert.equal((await fresh.request.get(rounds)).status(), 404)
    for (const { task, url, bytes } of originals) {
      assert.equal((await fresh.request.get(tasks + '/' + task + '/result')).status(), 404)
      assert.equal((await fresh.request.post(generation + '/appearance-tasks/' + task + '/retry')).status(), 404)
      const download = await fresh.request.get(url + '/download')
      if (subject[0] === 'another') {
        assert.equal(download.status(), 404)
        assert.equal((await fresh.request.get(url)).status(), 404)
        continue
      }
      assert.equal(download.status(), 200)
      assert.deepEqual(await download.body(), bytes)
      const detail = await send(url)
      assert.deepEqual(detail.task_locations, [])
      assert.equal(detail.visible_usage_count, Number(task === front.task))
      for (const privateValue of ['卷发', basis.creation_id, task]) assert.ok(!JSON.stringify(detail).includes(privateValue))
    }
    const source = await fresh.request.get(tasks + '/asset-images/actor/' + actor.id + '/' + members[0].id + '/parameters')
    assert.ok(source.status() === 404 || (source.status() === 200 && (await source.json()).data === null))
    recordEvidence({ subject, adoption, creation: basis.creation_id })
  }
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual((await send(asset + '/images')).items, members)
  assert.equal((await send(studio + '/files/' + spare.file)).usage_status, 'history')
  assert.equal((await send(tasks)).items.length, 5)
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(row => row.body.n), [1, 1, 1, 1, 1])
  recordEvidence({ project: project.id, actor: actor.id, members: members.map(item => item.id), media: media_calls.length, calls })
} finally {
  await cleanup()
}
