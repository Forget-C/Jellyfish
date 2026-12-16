import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-ambiguity-', port: 5554, apiPort: 9554, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const chapter = studio + '/chapters/choice'
  const query = '?project_id=canvas-project'
  const raw_text = '甲乙。起身。转身。林渡。'
  const source_version = createHash('sha256').update(raw_text).digest('hex')
  const source_identities = ['甲', '乙'].map((name, i) => ({
    id: ['a', 'b'][i], name, start: i, end: i + 1, excerpt: name, source: 'manual', mentioned_only: false,
    references: i ? [] : [{ start: 3, end: 5, excerpt: '起身', targets: ['a', 'b'], certainty: '多候选',
      evidence: [{ start: 0, end: 2, excerpt: '甲乙' }] }],
  }))
  source_identities.push({ id: 'lin', name: '林渡', start: 9, end: 11, excerpt: '林渡', source: 'manual',
    mentioned_only: false, references: [{ start: 6, end: 8, excerpt: '转身', targets: ['lin'], concealed: true }] })
  await send(studio + '/chapters', { id: 'choice', project_id: 'canvas-project', title: '选择', index: 0,
    raw_text, source_identities })
  const id = randomUUID()
  const draft = chapter + '/storyboard-drafts/' + id
  const scenes = [{ id: 'one', title: '动作一', span: { start: 3, end: 6 } },
    { id: 'two', title: '动作二', span: { start: 6, end: 9 } },
    { id: 'three', title: '揭示', span: { start: 9, end: 12 }, selected: false }]
  await send(draft + query, { revision: 0, stage: 'configure', source_version, scenes,
    source_notes: [{ id: 'cast', category: 'excluded', span: { start: 0, end: 3 } }] }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=choice&draft=' + id)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.locator('#storyboard-scene-one').waitFor({ timeout: 45000 })
  assert.equal(await button('生成本场分镜').count(), 0)
  await page.getByLabel('改编说明', { exact: true }).fill('改为旁人')
  await button('查看原文与证据').click()
  await page.getByText('甲乙', { exact: true }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await button('收起原文与证据').click()
  assert.equal(await page.getByLabel('改编说明', { exact: true }).inputValue(), '改为旁人')
  await button('仅本方案选用甲').click()
  await page.getByText('本方案指向甲', { exact: true }).waitFor()
  await page.reload()
  await page.getByText('本方案指向甲', { exact: true }).waitFor()
  const read = () => send(draft + query)
  await send(draft + '/generate' + query, { revision: (await read()).revision, scene_id: 'one' })
  for (let i = 0; i < 100; i++) {
    const calls = (await (await fetch(api + '/test/runtime-controls')).json()).storyboard_note_requests
    if (calls?.['起身。']) {
      assert.match(calls['起身。'][0].text, /起身.*指向甲/)
      break
    }
    assert.ok(i < 99, '未收到本场分镜请求')
    await delay(150)
  }
  await send(draft + '/generate' + query, { revision: (await read()).revision, scene_id: 'two' })
  for (let i = 0; i < 100; i++) {
    const calls = (await (await fetch(api + '/test/runtime-controls')).json()).storyboard_note_requests
    if (calls?.['转身。']) {
      assert.match(JSON.stringify(calls['转身。']), /不得揭示/)
      assert.doesNotMatch(JSON.stringify(calls['转身。']), /林渡/)
      break
    }
    assert.ok(i < 99, '未收到留白场次分镜请求')
    await delay(150)
  }
  await page.reload()
  await page.locator('#storyboard-scene-one').waitFor()
  for (let i = 0; i < 100; i++) {
    const run = (await read()).runs.find(row => row.scene_id === 'two')
    if (run?.review_status === 'passed') {
      assert.doesNotMatch(JSON.stringify(run.shots), /林渡/)
      assert.equal(run.shots.length, 1)
      break
    }
    assert.ok(i < 99, JSON.stringify(run))
    await delay(150)
  }
} finally {
  await cleanup()
}
