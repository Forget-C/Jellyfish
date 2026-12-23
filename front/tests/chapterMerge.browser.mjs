import { verifyIdentityUndo } from './identityUndo.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const lines = ['青年林渡伸手。', '老林拄着手杖回应。', '过客离开。']
const raw = lines.join('\n')
const identities = ['林渡', '老林', '过客'].map((name, i) => ({
  unit: i + 1, excerpt: name, name, attributes: { kind: 'person' }, reason: '人物',
  roles: i === 2 ? [] : [{ name: '旅人', scope: i ? '未来' : '过去', reason: '时间之门',
    unit: i + 1, excerpt: lines[i], traits: i ? ['手杖'] : [] }],
  aliases: i ? [] : [{ unit: 2, excerpt: '老林', conditions: { place: '门外' } }],
}))
const references = ['伸手', '回应'].map((excerpt, i) => ({
  excerpt, role: '动作主体', reason: '本句主语', targets: [i], evidence: [lines[i]],
  certainty: '已确定', origin: '原文明示', role_index: 0,
}))
const mentions = [{ unit: 1, excerpt: '林渡', kind: '姓名', candidates: [
  { target: 0, evidence: { unit: 1, excerpt: '林渡' }, reason: '姓名', uncertainty: '阶段未明' },
] }]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-merge-', port: 15139, apiPort: 18139,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions), CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  page.setDefaultTimeout(12000)
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('时间之门')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 3').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('原文提及 1').waitFor()
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await (await created).json()
  assert.ok(response.data, JSON.stringify(response))
  const chapter = response.data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.raw_text, raw)
  const path = studio + '/chapters/' + chapter.id
  const projectPath = studio + '/projects/canvas-project/story-identities'
  const projectPeople = []
  for (const display_name of ['林渡', '老林']) {
    projectPeople.push(await send(projectPath, {
      request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, kind: 'person' },
    }))
  }
  const previewPath = path + '/identity-preview'
  const options = await send(previewPath, { role_changes: { edits: {}, selections: [] } })
  const key = options.evidence.find(row => row.kind === 'identity' && row.name === '林渡').key
  const match = { edits: {}, project_matches: { [key]: projectPeople[0].id } }
  const { confirmation } = await send(previewPath, { role_changes: match })
  await send(path, { role_changes: { ...match, confirmation } }, 'PATCH')
  await page.goto(url)
  await button(/时间之门 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('确认本章').click()
  const select = name => page.getByRole('dialog', { name: '确认本章' }).getByRole('checkbox', { name })
  await page.getByText(new RegExp(projectPeople[0].id)).first().waitFor()
  await page.getByRole('radio', { name: '仅保留本章' }).check()
  await select(/角色.*旅人.*过去/).check()
  await select(/身份.*林渡/).check()
  await button('确认所选到草稿').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await page.goto(url)
  await button(/时间之门 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  const production = studio + '/entities/character/object-browser-character'
  const character = await send(production)
  assert.equal(character.id, 'object-browser-character')
  const before = await send(path)
  const [lin, old, visitor] = before.understanding.identity_reading.identities
  async function preview() {
    await button('合并身份').click()
    await page.getByRole('textbox', { name: '调整理由' }).fill('同一旅人的不同时期')
    await button('预览影响').click()
    const modal = page.getByRole('dialog', { name: '合并身份' })
    for (const word of ['过去', '未来', '门外', '伸手', '回应', '人工确认', '提及', projectPeople[0].id]) {
      await modal.getByText(new RegExp(word)).first().waitFor()
    }
  }
  await verifyIdentityUndo({ preview, send, path, button, page, url, raw })
  await preview()
  await button('取消预览').click()
  assert.deepEqual((await send(path)).understanding, before.understanding)
  await preview()
  const projectMatch = page.getByRole('dialog', { name: '合并身份' }).getByRole('paragraph')
    .filter({ hasText: '项目对应' }).filter({ hasText: projectPeople[0].id })
  await projectMatch.getByRole('button', { name: '#3「林渡」', exact: true }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(el =>
    el.selectionStart === 2 && el.value.slice(el.selectionStart, el.selectionEnd) === '林渡'))
  await preview()
  await button('确认到草稿').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const merged = await send(path)
  assert.equal(merged.raw_text, raw)
  assert.deepEqual(await send(production), character)
  for (const person of projectPeople) assert.deepEqual(await send(projectPath + '/' + person.id), person)
  assert.equal(merged.manual_decisions.at(-1).reason, '同一旅人的不同时期')
  const state = merged.understanding
  assert.deepEqual(state.identity_reading.identities, [
    { ...state.identity_reading.identities[0], id: old.id, roles: [...old.roles, ...lin.roles] }, visitor,
  ])
  assert.deepEqual(state.references.map(r => [r.targets, r.role_id]), [
    [[old.id], lin.roles[0].id], [[old.id], old.roles[0].id],
  ])
  assert.equal(state.source_mentions[0].candidates[0].target, old.id)
  assert.deepEqual(state.project_matches.map(r => [r.owner, r.project_identity_id, r.excerpt]),
    [[old.id, projectPeople[0].id, '林渡']])
  assert.equal(state.retained.length, 2)
  assert.equal(state.confirmations.length, 2)
  assert.ok(state.confirmations.every(row => row.owner === old.id))
  await page.goto(url)
  await button(/时间之门 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('自动身份 2').waitFor()
  await button('确认本章').click()
  await select(/角色.*旅人.*过去.*人工确认/).waitFor()
  await select(/身份.*老林.*人工确认/).waitFor()
  await button(/取\s*消$/).click()
  assert.equal(await button('撤销调整').count(), 0)
  const records = await send(path + '/history')
  await button('编辑原文').click()
  await button('版本历史').click()
  await button(new RegExp('比较记录 #' + records[1].id + ' ·')).click()
  await button('整条恢复到草稿').click()
  assert.deepEqual((await send(path)).understanding, merged.understanding)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const restored = await send(path)
  assert.deepEqual(restored.understanding, before.understanding)
  assert.deepEqual(restored.manual_decisions, before.manual_decisions)
  assert.deepEqual((await send(path + '/history')).slice(1), records)
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length, 2)
} finally {
  await cleanup()
}
