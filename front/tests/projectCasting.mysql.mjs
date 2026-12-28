import { linkedChapter, identities } from './linkedChapter.mjs'
import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t09\w*$/)
const { api, studio, origin, device, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 's05b-role-', port: 31209, apiPort: 31309,
  env: { STORY_ACCESS_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
try {
  const page = await device()
  const { controls, send, button, chapter, people, person, scenes, calls, count, createdPlan, roles, ids,
    plan, target, read, baseline, scope, casting, projectView, save } = await linkedChapter({ page, api, studio, origin, device })
  const candidate = await save(0, 0, 'candidate')
  assert.equal(candidate.default_id, null)
  assert.deepEqual(candidate.candidates, [{ id: ids[0], name: roles[0] }])
  const older = await save(1, 0, 'default')
  const younger = await save(0, 0, 'default')
  assert.equal(younger.default_id, ids[0])
  assert.equal(older.default_id, ids[0])
  assert.deepEqual(await read(target), baseline)
  const other = target.replace(plan.id, crypto.randomUUID())
  const original = (await createdPlan).request().postDataJSON()
  const secondInput = { ...original, name: '另一方案', edit_token: crypto.randomUUID() }
  const otherPlan = await send(other, secondInput, 'PUT')
  const second = await send(other, { ...secondInput, revision: otherPlan.revision,
    scene_character: { scene_id: 's0', participant_id: 'p0', item_id: 'i0', character_id: ids[1] },
  }, 'PUT')
  assert.equal(second.production_objects.flatMap(r => r.uses).find(r => r.participant_id === 'p0').character_id, ids[1])
  const actor = await send(studio + '/entities/actor', { id: crypto.randomUUID(), project_id: 'canvas-project', name: '演员甲' })
  const character = studio + '/entities/character/' + ids[2]
  await assignActor(send, character, actor.id)
  const actorBefore = await read(character)
  const storyBefore = await read(people)
  const olderBefore = await projectView(1)
  const youngBefore = await projectView(0)
  const modal = page.getByRole('dialog').filter({ has: page.getByPlaceholder('搜索制作角色') })
  const choose = async (i, k) => {
    await button(new RegExp('选用制作角色.*#1 ' + scenes[i][0])).click()
    await modal.getByText(roles[k] + '造型', { exact: true }).click()
  }
  await choose(3, 3)
  await modal.getByText('未关联明确的项目故事角色').waitFor({ timeout: 4000 })
  assert.equal(await button('设为项目默认').count(), 0)
  const invalid = { ...scope(3), character_id: ids[3], character_name: roles[3], action: 'default', basis: younger.basis }
  await assert.rejects(send(casting, invalid, 'PUT'), /409/)
  await assert.rejects(send(casting, { ...invalid, ...scope(0), item_id: 'missing' }, 'PUT'), /422/)
  await assert.rejects(send(casting, { ...invalid, ...scope(0), character_id: crypto.randomUUID() }, 'PUT'), /422/)
  assert.deepEqual(await projectView(0), youngBefore)
  const savedPlan = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await button('本场选用').click()
  const before = (await (await savedPlan).json()).data
  assert.equal(before.production_objects.flatMap(r => r.uses).find(r => r.participant_id === 'p3').character_id, ids[3])
  await modal.waitFor({ state: 'hidden' })
  await choose(0, 2)
  const nextWrite = () => page.waitForResponse(r => r.url().endsWith('/role-casting') && r.request().method() === 'PUT')
  const candidateWrite = nextWrite()
  await button('加入项目候选').click()
  const candidateReceipt = (await (await candidateWrite).json()).data
  await modal.locator('p').filter({ hasText: /项目候选.*替身/ }).waitFor()
  const pending = await projectView(0)
  assert.deepEqual({ ...pending, basis: candidateReceipt.basis }, candidateReceipt)
  assert.equal(pending.default_id, ids[0])
  assert.deepEqual(pending.candidates.map(c => c.id), [ids[0], ids[2]])
  await button('设为项目默认').click()
  assert.match(await modal.innerText(), /林渡.*青年/)
  assert.match(await modal.innerText(), /常规.*→.*替身/)
  await button('确认设为项目默认').waitFor()
  await modal.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  await page.screenshot({ path: output + '/preview.png', animations: 'disabled' })
  await send(controls, { denied_story_project: 'canvas-project' })
  await assert.rejects(send(casting, { ...scope(0), character_id: ids[2], character_name: roles[2],
    action: 'default', basis: candidateReceipt.basis }, 'PUT'), /403/)
  await send(controls, { denied_story_project: null })
  await button('取消变更').click()
  assert.deepEqual(await projectView(0), pending)
  await button('设为项目默认').click()
  const updated = nextWrite()
  await button('确认设为项目默认').click()
  const receipt = (await (await updated).json()).data
  assert.equal(receipt.default_id, ids[2])
  assert.deepEqual(receipt.candidates.map(c => c.id), [ids[0], ids[2]])
  assert.deepEqual({ ...await projectView(0), basis: receipt.basis }, receipt)
  assert.deepEqual(await read(casting + '/resolve', scope(0)), receipt)
  assert.deepEqual(await projectView(1), olderBefore)
  assert.deepEqual(await read(target), before)
  assert.deepEqual(await read(other), second)
  assert.deepEqual(await read(people), storyBefore)
  assert.deepEqual(await read(character), actorBefore)
  assert.equal(await calls(), count)
  console.log(JSON.stringify({ chapter: chapter.id, plans: [plan.id, second.id], actor: actor.id, older, receipt }))
} finally { await cleanup() }
