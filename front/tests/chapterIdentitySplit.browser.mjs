import { verifyIdentityUndo } from './identityUndo.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const lines = ['青年林先生伸手。', '老年林先生拄着手杖回应。', '林先生转身。', '过客离开。']
const raw = lines.join('\n')
const identities = [
  { unit: 1, excerpt: '林先生', name: '林先生', attributes: { kind: 'person' }, reason: '人物',
    roles: [0, 1].map(i => ({ name: '旅人', scope: i ? '未来' : '过去', reason: '时间之门',
      unit: i + 1, excerpt: lines[i], traits: i ? ['手杖'] : [] })),
    aliases: [{ unit: 2, excerpt: '林先生', conditions: { place: '门外' } }] },
  { unit: 4, excerpt: '过客', name: '过客', attributes: { kind: 'person' }, reason: '另一人' },
]
const references = ['伸手', '回应', '转身'].map((excerpt, i) => ({
  excerpt, role: '动作主体', reason: '本句主语', targets: [0], evidence: [lines[i]],
  certainty: '已确定', origin: '原文明示', role_index: i < 2 ? i : undefined,
}))
const mentions = [2, 3].map(unit => ({ unit, excerpt: '林先生', kind: '姓名', candidates: [
  { target: 0, evidence: { unit, excerpt: '林先生' }, reason: '称呼', uncertainty: '阶段未明' },
] }))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-split-', port: 15135, apiPort: 18135,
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
  await button('自动身份 2').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('原文提及 2').waitFor()
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await (await created).json()
  assert.ok(response.data, JSON.stringify(response))
  const chapter = response.data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.raw_text, raw)
  const path = studio + '/chapters/' + chapter.id
  const projectPath = studio + '/projects/canvas-project/story-identities'
  const projectPerson = await send(projectPath, {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name: '林先生', kind: 'person' },
  })
  const previewPath = path + '/identity-preview'
  const options = await send(previewPath, { role_changes: { edits: {}, selections: [] } })
  const key = options.evidence.find(row => row.kind === 'identity' && row.name === '林先生').key
  const match = { edits: {}, project_matches: { [key]: projectPerson.id } }
  const { confirmation } = await send(previewPath, { role_changes: match })
  await send(path, { role_changes: { ...match, confirmation } }, 'PATCH')
  await page.goto(url)
  await button(/时间之门 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('确认本章').click()
  const select = name => page.getByRole('dialog', { name: '确认本章' }).getByRole('checkbox', { name })
  await select(/角色.*旅人.*未来/).check()
  await select(/身份.*林先生/).check()
  await button('确认所选到草稿').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await page.goto(url)
  await button(/时间之门 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  const before = await send(path)
  async function preview() {
    await button('拆分身份').click()
    const modal = page.getByRole('dialog', { name: '拆分身份' })
    await modal.getByRole('checkbox', { name: /林先生/ }).first().check()
    await page.getByRole('textbox', { name: '调整理由' }).fill('两人同场')
    await button('预览影响').click()
    for (const word of ['过去', '未来', '门外', '伸手', '回应', '人工确认', '提及', '待核对', '转身', projectPerson.id]) {
      await modal.getByText(new RegExp(word)).first().waitFor()
    }
  }
  await verifyIdentityUndo({ preview, send, path, button, page, url, raw })
  await preview()
  await button('取消预览').click()
  assert.deepEqual((await send(path)).understanding, before.understanding)
  await preview()
  await button('#3「林先生」').first().click()
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(el =>
    el.selectionStart === 2 && el.value.slice(el.selectionStart, el.selectionEnd) === '林先生'))
  await preview()
  await button('确认到草稿').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const split = await send(path)
  assert.equal(split.raw_text, raw)
  const state = split.understanding
  const [young, visitor, old] = state.identity_reading.identities
  assert.deepEqual(visitor, before.understanding.identity_reading.identities[1])
  assert.deepEqual(state.project_matches, before.understanding.project_matches)
  assert.deepEqual(await send(projectPath + '/' + projectPerson.id), projectPerson)
  assert.deepEqual(young.roles.map(r => r.scope), ['过去'])
  assert.deepEqual(old.roles.map(r => r.traits), [['手杖']])
  assert.deepEqual(state.references.map(r => r.targets), [[young.id], [old.id], []])
  assert.equal(state.references[2].certainty, '未知')
  assert.equal(state.source_mentions[0].candidates[0].target, old.id)
  assert.ok(state.source_mentions[1].question)
  assert.equal(state.confirmations.length, 2)
  assert.equal(state.confirmations.find(c => c.kind === 'role').owner, old.id)
  await page.goto(url)
  await button(/时间之门 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('自动身份 3').waitFor()
  await button('确认本章').click()
  await select(/角色.*旅人.*未来.*人工确认/).waitFor()
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length, 2)
} finally {
  await cleanup()
}
