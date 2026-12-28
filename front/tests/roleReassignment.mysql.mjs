import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { recordLookTrace } from './recordLookTrace.mjs'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'
import { linkedChapter, identities } from './linkedChapter.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t11\w*$/)
const runtime = await chapterDeliveryRuntime({
  prefix: 's05b-reassignment-', port: 31211, apiPort: 31311,
  env: { STORY_ACCESS_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
const { device, log, tasks: pending } = recordLookTrace(runtime.device, runtime.output, true)
try {
  const page = await device()
  const { send, button, path, people, person, calls, count, ids, read, casting, save, url, chapter, scope, projectView } =
    await linkedChapter({ ...runtime, page, device, implicit: true })
  const preview = () => read(casting + '/preview?chapter_id=' + chapter.id)
  const plans = path + '/shooting-plans/'
  const assets = []
  for (const i of [0, 2]) {
    const character = runtime.studio + '/entities/character/' + ids[i]
    const looks = character + '/looks'
    const color = i === 0 ? 'red' : 'blue'
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64',
      '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const upload = await page.request.post(looks + '/uploads', {
      multipart: { file: { name: 'look.png', mimeType: 'image/png', buffer } },
    })
    assert.ok(upload.ok(), await upload.text())
    const images = [{ upload_id: (await upload.json()).data, view_angle: 'RIGHT' }]
    await send(looks + '/confirm-uploads', { name: '过门', images, request_id: crypto.randomUUID() })
    assets.push([character, await read(character)], [looks, await read(looks)])
  }
  const adopt = async () => {
    await page.goto(url)
    await button('新建拍摄方案').click()
    await button('预览项目默认选角').click()
    await page.getByText(/隐含默认角色.*姐姐版/).first().waitFor()
    const result = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
    await button('保存方案').click()
    const response = await result
    assert.ok(response.ok(), await response.text())
    const plan = (await response.json()).data
    assert.deepEqual(await read(plans + plan.id), plan)
    return [plan, response.request().postDataJSON()]
  }
  const choices = plan => Object.fromEntries(plan.production_objects.flatMap(o => o.uses)
    .filter(u => u.character_id).map(u => {
      assert.equal(u.from_project_default, true)
      return [u.participant_id, u.character_id]
    }))
  await save(1, 1, 'default')
  await save(3, 3, 'default')
  await save(0, 0, 'default')
  const [first] = await adopt()
  await save(0, 2, 'default')
  const [second, original] = await adopt()
  for (const [plan, i] of [[first, 0], [second, 2]]) {
    assert.deepEqual(choices(plan), { p0: ids[i], p1: ids[1], p2: ids[i], p3: ids[3] })
  }

  const check = async (step, reason) => {
    const rows = await preview()
    console.log(step, rows, first.id, second.id)
    for (const row of [rows.p0, rows.p1, rows.p2]) {
      assert.equal(row.reason, reason)
      if (reason) {
        assert.equal(row.basis, null)
        assert.deepEqual(row.candidates, [])
      } else {
        assert.equal(row.default_id, row === rows.p1 ? ids[1] : ids[2])
        assert.ok(row.basis)
      }
    }
    assert.equal(rows.p3.default_id, ids[3])
    assert.ok(rows.p3.basis)
    assert.equal(rows.p5.reason, 'stage')
    if (reason) {
      await assert.rejects(send(plans + crypto.randomUUID(), { ...original, edit_token: crypto.randomUUID() }, 'PUT'), /409/)
      const resolved = await read(casting + '/resolve', { ...scope(0), plan_id: first.id })
      assert.equal(resolved?.default_id ?? null, null)
    }
    for (const plan of [first, second]) assert.deepEqual(await read(plans + plan.id), plan)
    for (const [endpoint, snapshot] of assets) assert.deepEqual(await read(endpoint), snapshot)
  }
  const undo = people.replace('identities', 'changes/undo')
  const restore = async change_id => {
    const { items, basis } = await read(undo + '/' + change_id)
    assert.deepEqual(items.map(row => row.status), ['ready'])
    await send(undo, { change_id, basis, selected: [items[0].id], request_id: crypto.randomUUID() })
    await check('undo', null)
  }
  await check('original', null)
  const other = await send(people, { request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林先生', kind: 'person', identification: '穿越者' } })
  const state = async () => (await read(path)).understanding
  const link = (await state()).project_matches.find(m => m.project_identity_id === person.id)
  const inspect = role_changes => send(path + '/identity-preview', { role_changes })
  const { evidence } = await inspect({ edits: {}, selections: [] })
  const key = evidence.find(row => row.kind === 'identity' && row.owner === link.owner).key
  const change = { edits: {}, correct_from: person.id, project_matches: { [key]: other.id } }
  const { confirmation } = await inspect(change)
  await send(path, { role_changes: { ...change, confirmation } }, 'PATCH')
  assert.equal((await state()).project_matches.find(m => m.owner === link.owner).project_identity_id, other.id)
  await check('correct', 'unlinked')
  await restore((await read(undo))[0].change_id)

  const split = people.replace('identities', 'splits')
  const target = { identity_id: person.id }
  const before = await read(split + '/preview', target)
  const assignments = Object.fromEntries(before.facts.filter(f => f.field === 'identification').map(f => [f.id, 0]))
  assignments[before.chapters[0].id] = null
  person.roles.forEach((r, i) => { assignments[r.id] = i })
  const result = await send(split, { ...target, assignments, basis: before.basis, names: ['林渡', '老林'],
    retain: 0, request_id: crypto.randomUUID() })
  assert.ok((await state()).pending_project_matches.some(m => m.owner === link.owner && m.needs_review))
  assert.equal((await projectView(0)).default_id, ids[2])
  const moved = await read(casting + '/' + result.results[1].id + '?role_id=' + person.roles[1].id)
  assert.deepEqual(moved.candidates, [])
  await check('split', 'unlinked')
  await restore(result.request_id)

  const pair = { keep: other.id, absorb: person.id }
  const merge = await read(people + '/merge/preview', pair)
  const merged = await send(people + '/merge', { ...pair, request_id: crypto.randomUUID(), basis: merge.basis,
    choices: Object.fromEntries(merge.conflicts.map(field => [field, 'keep'])) })
  assert.equal((await state()).project_matches.find(m => m.owner === link.owner).project_identity_id, other.id)
  await check('merge', 'empty')
  const [after] = await adopt()
  assert.deepEqual(choices(after), { p3: ids[3] })
  for (const [plan, name] of [[first, '常规'], [second, '替身']]) {
    await page.goto(url + '&prepare=' + plan.id)
    await page.getByText(new RegExp('沿用项目默认.*' + name)).first().waitFor()
    await page.screenshot({ path: runtime.output + '/' + name + '.png' })
  }
  await restore(merged.request_id)
  assert.deepEqual(await read(plans + after.id), after)

  // 只修正青年阶段，保持老年阶段及另一身份的项目对应。
  const current = await read(people + '/' + person.id)
  await send(people, {
    request_id: crypto.randomUUID(), expected_revision: current.revision, identity_id: current.id,
    attributes: current.attributes,
    role: { id: person.roles[0].id, name: '童年', stage: '童年', plot_scope: '穿越前',
      traits: [], evidence: '手稿修订', confirmation: 'confirmed' },
  })
  const corrected = await preview()
  for (const row of [corrected.p0, corrected.p2]) {
    assert.equal(row.reason, 'unlinked')
    assert.equal(row.basis, null)
  }
  assert.equal(corrected.p1.default_id, ids[1])
  assert.equal(corrected.p3.default_id, ids[3])
  const [last] = await adopt()
  assert.deepEqual(choices(last), { p1: ids[1], p3: ids[3] })
  for (const plan of [first, second, after]) assert.deepEqual(await read(plans + plan.id), plan)
  for (const [endpoint, snapshot] of assets) assert.deepEqual(await read(endpoint), snapshot)
  assert.equal(await calls(), count)
  console.log('verified', path, first.id, second.id, after.id, last.id)
} catch (error) {
  log(['error', error.stack])
  throw error
} finally {
  await Promise.allSettled(pending)
  await runtime.cleanup()
  await Promise.allSettled(pending)
}
