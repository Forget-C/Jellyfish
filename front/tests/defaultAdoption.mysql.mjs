import assert from 'node:assert/strict'
import { recordLookTrace } from './recordLookTrace.mjs'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'
import { linkedChapter, identities } from './linkedChapter.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t10\w*$/)
const runtime = await chapterDeliveryRuntime({
  prefix: 's05b-default-', port: 31210, apiPort: 31310,
  env: { STORY_ACCESS_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
const { device, log, tasks: pending } = recordLookTrace(runtime.device, runtime.output, true)
try {
  const page = await device()
  const { send, button, path, people, person, calls, count, ids, target, read, baseline, casting, save, url } =
    await linkedChapter({ ...runtime, page, device, implicit: true })
  const preview = () => read(casting + '/preview?chapter_id=' + path.split('/').at(-1))
  await save(0, 0, 'candidate')
  const first = await preview()
  assert.equal(first.p0.basis, null)
  assert.equal(first.p0.candidates.length, 1)
  await save(0, 2, 'candidate')
  const multiple = await preview()
  assert.equal(multiple.p0.basis, null)
  assert.equal(multiple.p0.candidates.length, 2)
  assert.equal(multiple.p5.reason, 'stage')
  await save(0, 0, 'default')
  await save(3, 3, 'default')
  const ready = await preview()
  assert.ok(ready.p0.basis && ready.p3.basis)
  await page.goto(url)
  await button('新建拍摄方案').click()
  await button('预览项目默认选角').click()
  await page.getByText(/隐含默认角色.*姐姐版/).first().waitFor()
  await page.screenshot({ path: runtime.output + '/preview.png' })
  assert.equal((await read(path + '/shooting-plans')).length, 1)
  await save(0, 2, 'default')
  const submit = async () => {
    const result = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
    await button('保存方案').click()
    return result
  }
  assert.equal((await submit()).status(), 409)
  assert.equal((await read(path + '/shooting-plans')).length, 1)
  await button('预览项目默认选角').click()
  await page.getByText(/青年.*替身/).first().waitFor()
  await page.getByLabel('第 3 场拍摄顺序').selectOption('1')
  const third = page.getByRole('checkbox', { name: /第 3 场.*青年翻窗.*替身/ })
  assert.ok(await third.isChecked({ timeout: 2000 }))
  await page.getByLabel('纳入第 1 场').uncheck()
  assert.ok(await page.getByRole('checkbox', { name: /第 4 场.*姐姐版/ }).isChecked({ timeout: 2000 }))
  await page.screenshot({ path: runtime.output + '/reordered.png' })
  const fresh = await submit()
  const original = fresh.request().postDataJSON()
  const trySave = project_defaults => send(path + '/shooting-plans/' + crypto.randomUUID(),
    { ...original, edit_token: crypto.randomUUID(), project_defaults }, 'PUT')
  await assert.rejects(trySave({ p0: 'bad' }), /422/)
  await assert.rejects(trySave({ p5: original.project_defaults.p2 }), /409/)
  await assert.rejects(trySave({ p2: original.project_defaults.p3 }), /409/)
  assert.equal((await read(path + '/shooting-plans')).length, 2)
  const adopted = (await fresh.json()).data
  assert.ok(adopted)
  const actual = adopted.production_objects.flatMap(o => o.uses)
  for (const [i, id] of [[2, ids[2]], [3, ids[3]]]) {
    const use = actual.find(u => u.participant_id === 'p' + i)
    assert.equal(use.character_id, id)
    assert.equal(use.from_project_default, true)
  }
  assert.equal(actual.filter(u => u.character_id).length, 2)
  assert.deepEqual(adopted.shooting_order, ['s2', 's1', 's3', 's4', 's5'])
  assert.deepEqual(Object.keys(original.project_defaults).sort(), ['p2', 'p3'])
  await save(0, 0, 'default')
  assert.deepEqual(await read(target), baseline)
  assert.deepEqual(await read(path + '/shooting-plans/' + adopted.id), adopted)
  await page.goto(url + '&prepare=' + adopted.id)
  await page.getByText(/沿用项目默认.*替身/).first().waitFor()
  await page.screenshot({ path: runtime.output + '/reopen.png' })
  await save(1, 1, 'default')
  const character = runtime.studio + '/entities/character/' + ids[1]
  const review = await read(character + '/removal')
  await send(character + '?review=' + review.review, undefined, 'DELETE')
  const invalid = await preview()
  assert.equal(invalid.p1.reason, 'invalid')
  assert.equal(invalid.p1.basis, null)
  // 项目阶段已改为童年，正式剧本仍明确指向青年，不按相同 ID 续用。
  await send(people, {
    request_id: crypto.randomUUID(), expected_revision: person.revision, identity_id: person.id,
    attributes: { display_name: '林渡', kind: 'person', identification: '穿越者' },
    role: { id: person.roles[0].id, name: '童年', stage: '童年', plot_scope: '穿越前',
      traits: [], evidence: '新手稿', confirmation: 'confirmed' },
  })
  const conflict = await preview()
  assert.equal(conflict.p0.reason, 'unlinked')
  assert.equal(conflict.p0.basis, null)
  assert.ok(conflict.p3.basis)
  assert.deepEqual(await read(path + '/shooting-plans/' + adopted.id), adopted)
  assert.equal(await calls(), count)
  console.log(path, adopted.id, ready)
} catch (error) {
  log(['error', error.stack])
  throw error
} finally {
  await Promise.allSettled(pending)
  await runtime.cleanup()
  await Promise.allSettled(pending)
}
