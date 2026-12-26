import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'
import { raceChapterWrites } from './chapterWriteGate.mjs'

// 沿用交接样本中通过 Worker 转换并采用的剧本，两台设备同时等写锁，第三台只读。
export async function verifyJointWrites({ device, api, studio, url, id, raw }) {
  const path = studio + '/chapters/' + id
  const history = path + '/history'
  const remote = await device()
  const { send } = storyboardRequests(remote)
  const project = studio + '/projects/protected'
  const unrelated = studio + '/chapters/unrelated'
  await send(studio + '/projects', { id: 'protected', name: '独立项目', style: '真人都市' })
  await send(studio + '/chapters', { id: 'unrelated', project_id: 'protected', index: 1, title: '其他章', raw_text: '保留。' })
  const untouched = await Promise.all([project, unrelated, unrelated + '/history'].map(endpoint => send(endpoint)))
  const before = await send(path)
  const records = await send(history)
  const base = before.basis_version
  const page = await device()
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true }).first()
  await page.goto(url)
  await button(/交接 · 编辑章节/).click()
  await field('章节原文').fill(raw + '本机新增。')
  await button('剧本').click()
  await field('动作').fill('仅本机可见。')
  await button('保存').click()
  const [winner, stale] = await raceChapterWrites(id,
    () => send(path, { raw_text: raw + '远端新增。', expected_basis_version: base }, 'PATCH'),
    async () => {
      const pending = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/' + id))
      await button('确认一并保存').click()
      return pending
    })
  assert.equal(stale.status(), 409, await stale.text())
  const submitted = stale.request().postDataJSON()
  assert.equal(submitted.expected_basis_version, base)
  assert.equal(submitted.confirm_script_basis, true)
  await page.getByText('正式章节已更新', { exact: true }).first().waitFor()
  assert.equal(await field('动作').inputValue(), '仅本机可见。')
  await button('编辑原文').click()
  assert.equal(await field('章节原文').inputValue(), raw + '本机新增。')
  const { send: read } = storyboardRequests(await device())
  const current = await read(path)
  assert.equal(current.basis_version, winner.basis_version)
  assert.deepEqual(current.structured_script, winner.structured_script)
  assert.equal(winner.raw_text, raw + '远端新增。')
  assert.deepEqual(winner.structured_script, before.structured_script)
  assert.equal(await read(path + '/receipts/' + submitted.request_id), null)
  const [latest, ...older] = await read(history)
  assert.deepEqual(older, records)
  for (const key of ['raw_text', 'structured_script', 'understanding']) assert.deepEqual(latest[key], winner[key])
  console.log('故事层抢先', id, latest.id)

  // 同文仅改场内称呼，与同时保存新解释及剧本竞争。两种先后顺序都不能静默覆盖。
  for (const jointFirst of [false, true]) {
    const chapter = await read(path)
    const prior = await read(history)
    const { origin, source_text, identity_basis, ...draft } = chapter.structured_script
    const change = name => {
      const script = structuredClone(draft)
      script.scenes[1].participants[0].name = name
      return { structured_script: script, expected_basis_version: chapter.basis_version }
    }
    const participant = change(jointFirst ? '守候者' : '院中人')
    const joint = { ...change('院内等待者'), confirm_script_basis: true, source_explanations: [{
      id: 'yard', text: '院中人为江涛', source_version: createHash('sha256').update(chapter.raw_text).digest('hex'),
    }] }
    const [accepted, rejected] = jointFirst ? [joint, participant] : [participant, joint]
    const [saved, conflict] = await raceChapterWrites(id,
      () => send(path, accepted, 'PATCH'), () => page.request.patch(path, { data: rejected }))
    assert.equal(conflict.status(), 409, await conflict.text())
    const { send: reopen } = storyboardRequests(await device())
    const formal = await reopen(path)
    const [record, ...rest] = await reopen(history)
    assert.deepEqual(rest, prior)
    assert.equal(formal.basis_version, saved.basis_version)
    assert.deepEqual(formal.structured_script, { ...accepted.structured_script, origin, source_text, identity_basis })
    assert.deepEqual(formal.structured_script.conversion.events, before.structured_script.conversion.events)
    assert.equal(source_text, raw)
    for (const link of formal.structured_script.conversion.links) {
      assert.equal(raw.slice(link.start, link.end), link.excerpt)
    }
    assert.equal(formal.source_explanations.length, jointFirst ? 1 : 0)
    for (const key of ['structured_script', 'understanding', 'raw_text', 'source_explanations']) {
      assert.deepEqual(record[key], formal[key])
    }
    console.log(jointFirst ? '联合抢先' : '称呼抢先', id, record.id)
  }
  // 跨项目请求只使用对照章自己的版本号。权限恢复后查证未写入任何记录。
  const controls = api + '/test/runtime-controls'
  const { send: control } = storyboardRequests(remote, controls)
  await control(controls, { subject: ['default', 'artist'], denied_projects: ['protected'] })
  const denied = await remote.request.patch(unrelated, {
    data: { expected_basis_version: untouched[1].basis_version, raw_text: '越界。' },
  })
  assert.equal(denied.status(), 403, await denied.text())
  await control(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await Promise.all([project, unrelated, unrelated + '/history'].map(endpoint => read(endpoint))), untouched)
}
