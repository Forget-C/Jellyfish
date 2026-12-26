import assert from 'node:assert/strict'
import { analyzeChapter } from './chapter-entry.mjs'

export function scriptPlan(raw) {
  const parts = raw.match(/[^。]+。/g).flatMap(excerpt => {
    const cut = excerpt.indexOf('，阿旧接住了')
    if (cut < 0) return [{ excerpt, kind: 'action' }]
    return [excerpt.slice(0, cut + 1), excerpt.slice(cut + 1)].map(text => ({ excerpt: text, kind: 'action' }))
  })
  return { parts }
}

export async function verifyScript(page, api, path, before, send) {
  const button = name => page.getByRole('button', { name, exact: true })
  const { script_candidate: script } = await analyzeChapter(page, { api, id: before.id, send }, '按原稿生成候选')
  const { events, relations } = script.conversion
  assert.deepEqual(events.map(row => row.fact), before.understanding.events)
  assert.deepEqual(relations.map(row => row.fact), before.understanding.relations ?? [])
  const scene = script.scenes[0]
  const [transfer] = events.filter(row => row.fact.transfer)
  if (before.raw_text.includes('车间里，林渡')) {
    assert.equal(events.filter(row => row.fact.transfer).length, 1)
    assert.deepEqual(transfer.targets, scene.items.slice(1, 3).map(item => item.id))
    const owner = scene.participants.find(p => p.name === '工程师')
    assert.deepEqual(scene.items[1].participation[owner.id].modes, ['mentioned'])
    assert.equal(relations[0].fact.source, owner.identity_id)
  }
  await button('应用到本机稿').click()
  if (before.raw_text.includes('车间里，林渡')) {
    await page.getByRole('region', { name: '逐处出处' }).locator('select').selectOption('1')
    const origins = page.getByRole('region', { name: '逐处出处' })
    assert.match(await origins.innerText(), /眼镜 · 林渡结束持有 · 阿旧开始持有/)
    assert.match(await origins.innerText(), /工程师 · 拥有 · 眼镜/)
    assert.deepEqual(script.conversion.fact_waits, [])
  }
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor({ timeout: 8000 })
  const after = await send(path)
  assert.deepEqual(after.structured_script.conversion, script.conversion)
  assert.deepEqual(after.understanding, before.understanding)
  assert.equal(after.summary, before.summary)
  console.log('剧本', before.id, script.conversion.task_id)
}
