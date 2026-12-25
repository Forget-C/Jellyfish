import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const parts = [
  { excerpt: '门外是江涛。', kind: 'note' },
  { excerpt: '门外的人敲门，观众仅听见敲门声，不露脸。', kind: 'sound', source: '门外的人', restriction: '观众仅听见敲门声，不露脸' },
  { excerpt: '林渡误认是父亲。', kind: 'note', viewpoint: '林渡', knowledge: '误认是父亲' },
  { excerpt: '林渡说：“我爸回来了”', kind: 'dialogue', speaker: '林渡', dialogue: '我爸回来了' },
  { excerpt: '青年林渡向老年林渡招手。', kind: 'action' },
  { excerpt: '他对他说：“走。”，只有江涛听见。', kind: 'dialogue', speaker: '他', dialogue: '走。', addressee: '他', listener: '江涛' },
  { excerpt: '江涛仅出声回应。', kind: 'sound', source: '江涛', restriction: '仅出声' },
  { excerpt: '江涛低声澄清来人不是父亲，只有观众听清。', kind: 'sound', source: '江涛', restriction: '只有观众听清' },
]
const raw = parts.map(part => part.excerpt).join('')
const invalid = [...parts, { excerpt: '灯灭。', kind: 'description' }]
invalid[5] = { ...parts[5], listener: '林渡' }
const wrong = raw + '灯灭。'
const identities = ['江涛', '林渡'].map((name, i) => ({
  name, unit: 1, excerpt: parts[2 * i].excerpt, attributes: { kind: 'person' }, reason: '原文点名',
}))
const references = ['江涛', '门外的人', '林渡', '林渡'].map((excerpt, i) => ({
  occurrence: i === 3 ? 2 : 1, excerpt, targets: [i < 2 ? 0 : 1],
  certainty: '已确定', role: '提及', reason: '原文明示', evidence: [identities[i < 2 ? 0 : 1].excerpt],
}))
identities[1].roles = ['青年', '老年'].map(name => ({
  name, unit: 1, scope: '跨时相见', reason: '来自不同年代', excerpt: name + '林渡',
}))
for (const [role_index, excerpt] of ['青年林渡', '老年林渡'].entries()) {
  const base = { targets: [1], role_index, certainty: '已确定', role: '提及', reason: '青年叫老年离开', evidence: [excerpt.slice(0, 2)] }
  references.push({ ...base, excerpt: '林渡', occurrence: role_index + 3 }, { ...base, excerpt: '他', occurrence: role_index + 1 })
}
for (const occurrence of [2, 3, 4]) references.push({ ...references[0], occurrence })
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-reveal-', port: 16723, apiPort: 17723,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_NOVEL: JSON.stringify({ [raw]: { parts }, [wrong]: { parts: invalid } }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  for (const [title, source] of [['门外人', raw], ['听者错位', wrong]]) {
    const { id, open } = await enterUnderstanding({ page, url, index: 2, title, raw: source })
    const read = () => send(studio + '/chapters/' + id)
    await button('剧本').click()
    await button('生成剧本').click()
    for (const label of ['授权补查全文身份', '授权补查指代']) {
      await analyzeChapter(page, { id, api, send }, label)
    }
    const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
    await button('保存').click()
    assert.ok((await saving).ok())
    await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'))
    const before = await read()
    await open()
    if (await button('生成剧本').count() === 0) await button('剧本').click()
    await button('生成剧本').click()
    await page.getByText(/小说分场可能/).waitFor({ timeout: 3000 })
    if (source === wrong) {
      const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
      await button('按原稿生成候选').click()
      const task = (await (await receipt).json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const failed = await send(api + '/api/v1/film/tasks/' + task + '/result')
      assert.equal(failed.status, 'failed')
      assert.match(failed.error, /核对小说对白/)
      assert.deepEqual(await read(), before)
      console.log('rejected', task)
      continue
    }
    const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
    const candidate = result.script_candidate
    assert.deepEqual(await read(), before)
    await button('应用到本机稿').click()
    const [scene] = candidate.scenes
    const [truth, sound, belief, speech] = scene.items
    const outside = scene.participants.find(member => member.id === sound.participant_ids[0])
    assert.equal(outside.name, '门外的人')
    assert.equal(outside.identity_id, before.understanding.identity_reading.identities[0].id)
    assert.deepEqual(sound.participation[outside.id].roles, ['source'])
    assert.equal(sound.attributes.restriction, '观众仅听见敲门声，不露脸')
    assert.equal(truth.text, '门外是江涛。')
    assert.equal(belief.attributes.knowledge, '误认是父亲')
    assert.equal(speech.text, '我爸回来了')
    const [, lin] = before.understanding.identity_reading.identities

    const [, , , , encounter, call, response] = scene.items
    const participants = item => item.participant_ids.map(id => scene.participants.find(member => member.id === id))
    assert.deepEqual(participants(encounter).map(p => p.role_id), lin.roles.map(r => r.id))
    const [young, old, listener] = participants(call)
    assert.deepEqual([young.role_id, old.role_id], lin.roles.map(r => r.id))
    assert.deepEqual([young, old, listener].map(p => call.participation[p.id].roles), [['speaker'], ['addressee'], ['listener']])
    assert.deepEqual(candidate.conversion.links.filter(l => l.target === call.id && l.excerpt === '他').map(l => l.start),
      [raw.indexOf('他'), raw.lastIndexOf('他')])
    assert.equal(call.attributes.restriction, '只有江涛听见。')
    assert.equal(listener.identity_id, outside.identity_id)
    assert.deepEqual(response.participation[listener.id].modes, ['voice'])
    const clarification = scene.items[7]
    assert.equal(clarification.text, '江涛低声澄清来人不是父亲，只有观众听清。')
    assert.equal(clarification.attributes.restriction, '只有观众听清')
    assert.deepEqual(participants(clarification).map(p => p.identity_id), [outside.identity_id])
    assert.deepEqual(Object.values(clarification.participation).map(row => row.roles), [['source']])
    await button('阅读剧本').click()
    await page.getByText('揭示限制 · 只有观众听清', { exact: true }).waitFor({ timeout: 3000 })
    await page.getByText('揭示限制 · 观众仅听见敲门声，不露脸', { exact: true }).waitFor({ timeout: 3000 })
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor()
    assert.deepEqual((await read()).structured_script.scenes, candidate.scenes)
    console.log(id, candidate.conversion.task_id)
  }
} finally {
  await cleanup()
}
