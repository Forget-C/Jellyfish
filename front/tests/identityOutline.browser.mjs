import { createChapter, enterUnderstanding } from './chapter-entry.mjs'
import assert from 'node:assert/strict'

export async function checkIdentityOutline({ device, origin, studio, read, chapter, analyze, page, url }) {
  const chapters = studio + '/chapters'
  await read(chapters, { project_id: chapter.project_id, id: crypto.randomUUID(), title: '留白', index: 2,
    raw_text: '林先生走了。' })
  await enterUnderstanding({ page, url, title: '夜班', index: 3, raw: chapter.raw_text })
  await analyze('仅内容分类')
  await page.getByRole('button', { name: '故事身份', exact: true }).click()
  for (const action of ['仅全文身份', '逐处指代', '分析剧情事实', '生成大纲']) await analyze(action)
  const third = await createChapter(page, false)
  const create = identification => read(studio + '/projects/canvas-project/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name: '林先生', kind: 'person', identification },
  })
  const teacher = await create('老师')
  const doctor = await create('医生')
  const link = async (id, targets) => {
    const path = chapters + '/' + id
    const preview = changes => read(path + '/identity-preview', { role_changes: { edits: {}, ...changes } })
    const { evidence } = await preview({ selections: [] })
    const project_matches = Object.fromEntries(Object.entries(targets).map(([name, person]) =>
      [evidence.find(row => row.kind === 'identity' && row.name === name).key, person.id]))
    const { confirmation } = await preview({ project_matches })
    await read(path, { role_changes: { edits: {}, project_matches, confirmation } }, 'PATCH')
  }
  await link(chapter.id, { 林渡: teacher, 阿旧: doctor })
  await link(third, { 工程师: teacher })
  const reader = await device()
  const urlBase = chapters + '/identity-outline?project_id=canvas-project&identity_id=' + teacher.id
  const second = await read(urlBase + '&page=2&page_size=1')
  assert.equal(second.pagination.total, 2)
  assert.deepEqual(second.items.map(item => item.id), [third])
  assert.ok(!JSON.stringify(second.items).includes('阿旧没有听见'))
  for (const invalid of ['first_index=0', 'last_index=-1', 'first_index=2.5']) {
    assert.equal((await reader.request.get(urlBase + '&' + invalid)).status(), 422)
  }
  reader.setDefaultTimeout(7000)
  await reader.goto(origin + '/projects/canvas-project?tab=story')
  await reader.getByRole('button', { name: '项目大纲', exact: true }).click()
  const dialog = reader.getByRole('dialog', { name: '项目大纲' })
  const rows = dialog.getByRole('article')
  await rows.nth(1).waitFor()
  await dialog.getByLabel('起始章').fill('2')
  await rows.first().getByText('2. 留白').waitFor()
  assert.match(await rows.first().innerText(), /尚未生成/)
  await dialog.getByRole('button', { name: '清除筛选' }).click()
  await rows.first().getByText('1. 车间').waitFor()
  const picker = dialog.getByLabel('按项目身份筛选')
  await picker.selectOption(doctor.id)
  await rows.first().getByText('误以为', { exact: true }).click()
  assert.match(await rows.first().innerText(), /待定.*现实.*阿旧.*误认.*阿旧误以为这副眼镜属于林渡/s)
  assert.doesNotMatch(await rows.first().innerText(), /澄清|站在车间外/)
  assert.equal(await rows.count(), 1)
  await picker.selectOption(teacher.id)
  await rows.nth(1).getByText('3. 夜班').waitFor()
  assert.equal(await rows.count(), 2)
  await rows.first().getByText('澄清', { exact: true }).click()
  assert.match(await rows.first().innerText(), /林渡.*待定.*现实.*对话.*林渡在车间里澄清，眼镜属于工程师。/s)
  assert.doesNotMatch(await rows.first().innerText(), /没有听见|站在车间外/)
  await rows.nth(1).getByText('站在车间外', { exact: true }).click()
  assert.match(await rows.nth(1).innerText(), /工程师.*工程师一直站在车间外.*工程师 · 拥有 · 眼镜/s)
  await dialog.getByLabel('结束章').fill('2')
  await rows.nth(1).waitFor({ state: 'detached' })
  await rows.first().getByText('1. 车间').waitFor()
  await dialog.getByLabel('起始章').fill('2')
  await dialog.getByText('没有符合条件的剧情').waitFor()
  await dialog.getByRole('button', { name: '清除筛选' }).click()
  await rows.nth(2).getByText('3. 夜班').waitFor()
  console.log('交叉引用', chapter.id, third)
}
