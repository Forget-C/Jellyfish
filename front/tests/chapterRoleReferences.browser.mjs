import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const lines = ['青年林渡向未来的自己伸手。', '老年林渡拄着手杖回应：“你好。”', '林渡转身。']
const raw = lines.join('\n')
const identities = [{
  unit: 1, excerpt: '青年林渡', name: '林渡', attributes: { kind: 'person' }, reason: '跨时相见',
  roles: [
    { name: '青年', scope: '过去', reason: '青年本人', unit: 1, excerpt: lines[0] },
    { name: '老年', scope: '未来', reason: '未来的自己', unit: 2, excerpt: lines[1], traits: ['手杖'] },
  ],
  role_questions: [{ unit: 3, excerpt: lines[2], reason: '阶段未说明' }],
}]
const references = ['伸手', '回应', '转身'].map((excerpt, i) => ({
  excerpt, role: '动作主体', reason: '本句主语', targets: [0], evidence: [lines[i]],
  certainty: '已确定', origin: '原文明示', role_index: i < 2 ? i : undefined,
}))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-role-references-', port: 15126, apiPort: 18126,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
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
  await button('自动身份 1').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('展开指代注解').click()
  const check = async (name, responseName = '老年') => {
    await button('伸手【林渡·' + name + '】').waitFor()
    await button('回应【林渡·' + responseName + '】').waitFor()
    await button('转身【林渡·阶段未定】').press('Escape')
  }
  await check('青年')
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await (await created).json()
  assert.ok(response.data, JSON.stringify(response))
  const chapter = response.data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.raw_text, raw)
  const [lin] = saved.understanding.identity_reading.identities
  const [young, old] = lin.roles
  assert.deepEqual(lin.roles.map(role => role.traits), [[], ['手杖']])
  assert.deepEqual(saved.understanding.references.map(r => [r.start, r.targets, r.role_id]), [
    [10, [lin.id], young.id], [22, [lin.id], old.id], [33, [lin.id], null],
  ])
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 2)
  assert.deepEqual(JSON.parse(controls.analysis_calls[1]).identities[0].roles, lin.roles)
  await page.goto(url)
  await button(/时间之门 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('确认本章').click()
  const select = name => page.getByRole('dialog', { name: '确认本章' }).getByRole('checkbox', { name })
  await select(/角色.*青年/).check()
  await select(/身份.*林渡/).check()
  await button('确认所选到草稿').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await page.goto(url)
  await button(/时间之门 · 编辑章节/).click()
  await button('故事角色').click()
  await button('编辑青年').click()
  await page.getByRole('textbox', { name: '角色名称' }).fill('老年')
  await button('预览影响').click()
  await button('确认到草稿').click()
  await button('关闭角色').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const updated = await send(studio + '/chapters/' + chapter.id)
  assert.equal(updated.raw_text, raw)
  assert.deepEqual(updated.manual_decisions, saved.manual_decisions)
  assert.deepEqual(updated.understanding.references, saved.understanding.references)
  await page.goto(url)
  await button(/时间之门 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('展开指代注解').click()
  await check('老年 · 过去', '老年 · 未来')
  await button('确认本章').click()
  await select(/角色.*老年.*过去.*人工确认/).waitFor({ timeout: 3000 })
  assert.equal(await select(/角色.*老年.*未来.*章内生效/).isChecked(), false)
  assert.equal(await select(/身份.*林渡.*人工确认/).isChecked(), true)
} finally {
  await cleanup()
}
