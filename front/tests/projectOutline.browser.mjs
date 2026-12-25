import assert from 'node:assert/strict'

/** Continue from the public S06f chapter delivery, using a separate project reader. */
export async function checkProjectOutline({ device, origin, studio, read, chapter }) {
  const create = (index, title, summary = '') => read(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: chapter.project_id, index, title, raw_text: '码头只剩一盏灯。', summary,
  })
  const gap = await create(3, '夜行')
  const legacy = await create(2, '离岸', '镜匣留在车里。')
  const path = studio + '/chapters/' + chapter.id
  const unrelated = () => Promise.all([studio + '/chapters/' + gap.id, studio + '/chapters/' + legacy.id,
    studio + '/projects/canvas-project/story-identities'].map(url => read(url)))
  const before = await unrelated()
  const page = await device()
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project?tab=story')
    await page.getByRole('button', { name: '项目大纲', exact: true }).click({ timeout: 6000 })
  }
  await open()
  const outline = page.getByRole('dialog', { name: '项目大纲' })
  const rows = outline.getByRole('article')
  await rows.nth(2).waitFor()
  assert.match(await rows.first().innerText(), /1\. 车间.*大纲概述/s)
  await rows.first().getByText(chapter.summary, { exact: true }).waitFor()
  assert.match(await rows.nth(1).innerText(), /2\. 离岸.*历史摘要.*镜匣留在车里。.*码头只剩一盏灯。/s)
  assert.match(await rows.nth(2).innerText(), /3\. 夜行.*尚未生成/s)
  const filter = outline.getByRole('textbox', { name: '搜索章节' })
  await filter.fill('镜匣')
  await rows.first().getByText(legacy.summary, { exact: true }).waitFor()
  assert.equal(await rows.count(), 1)
  await filter.clear()
  await rows.nth(2).waitFor()
  assert.deepEqual(await unrelated(), before)
  await rows.first().getByRole('button', { name: '编辑章节' }).click({ timeout: 4000 })
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await click('故事理解')
  await page.getByText(chapter.summary, { exact: true }).first().waitFor()
  await click('编辑大纲')
  const revised = chapter.summary.replace('随即', '很快便')
  await page.getByRole('textbox', { name: '大纲概述', exact: true }).fill(revised)
  await click('预览大纲')
  assert.deepEqual(await read(path), chapter)
  const search = async q => (await read(studio + '/chapters?project_id=canvas-project&q=' + encodeURIComponent(q))).items.map(row => row.id)
  assert.deepEqual(await search('很快便'), [])
  assert.deepEqual(await search('随即'), [chapter.id])
  assert.deepEqual(await search('镜匣'), [legacy.id])
  assert.deepEqual(await search('码头'), [])
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + chapter.id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  await open()
  await rows.first().getByText(revised, { exact: true }).waitFor()
  assert.deepEqual(await search('随即'), [])
  assert.deepEqual(await search('很快便'), [chapter.id])
  const after = await read(path)
  assert.equal(after.raw_text, chapter.raw_text)
  for (const key of ['identities', 'events', 'relations']) {
    assert.deepEqual(after.understanding[key], chapter.understanding[key])
  }
  assert.deepEqual(await unrelated(), before)
  await read(path, { raw_text: chapter.raw_text.replace('阿旧没有听见。', '阿旧听清了。') }, 'PATCH')
  await open()
  await rows.first().getByText('待更新', { exact: true }).waitFor({ timeout: 4000 })
  assert.deepEqual(await search('很快便'), [])
  await rows.last().getByRole('button', { name: '编辑章节' }).click()
  await click('故事理解')
  assert.equal(await page.getByLabel('章节原文', { exact: true }).inputValue(), gap.raw_text)
  assert.deepEqual(await unrelated(), before)
}
