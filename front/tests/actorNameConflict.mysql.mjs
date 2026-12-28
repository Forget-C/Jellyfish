import { recordLookTrace } from './recordLookTrace.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { appearanceSelection } from './appearance-selection.mjs'

const { api, studio, origin, device: newDevice, cleanup, output } = await storyRuntime({
  prefix: 's05b-name-', port: 31596, apiPort: 31696,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
const { device, tasks, log } = recordLookTrace(newDevice, output, true)
async function run() {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const read = storyboardRequests(await device()).send
  const button = name => page.getByRole('button', { name, exact: true })
  const project_id = crypto.randomUUID()
  await send(studio + '/projects', { id: project_id, name: '潮汐', style: '真人都市' })
  const project = origin + '/projects/' + project_id
  const actors = studio + '/entities/actor'
  const original = await send(actors, { id: crypto.randomUUID(), project_id, name: '江涛', hair: '黑长发' })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const useSuggestion = async name => {
    await page.locator('.ant-alert').filter({ hasText: '建议使用「' + name + '」' })
      .getByRole('button', { name: '使用建议名称', exact: true }).click()
  }
  const check = async (label, step) => {
    await button('查看同名演员').click()
    await page.getByText(original.id, { exact: true }).waitFor()
    assert.equal(await field(label).inputValue(), '江涛')
    await page.screenshot({ path: output + '/' + step + '.png' })
    await page.locator('.ant-alert').filter({ hasText: original.id }).getByRole('button', { name: /收\s*起/ }).click()
  }
  await page.goto(project + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  const { submit } = appearanceSelection({ page, api, studio, send, button })
  const [photo] = await submit('青年短发，眉尾有痣', [])
  const received = await send(controls)
  console.log(JSON.stringify(received.media_calls.map(row => row.body)))
  assert.equal(received.media_calls.length, 1)
  await button('选用这张图片').click()
  await page.getByRole('textbox', { name: '演员姓名' }).fill('江涛')
  await page.getByRole('combobox', { name: '档案照视角' }).click()
  await page.locator('.ant-select-item-option').getByText('正面', { exact: true }).click()
  await field('外貌补充信息（可选）').fill('耳廓明显')
  await button('确认创建演员').click()
  await check('演员姓名', 'candidate')
  assert.equal(await field('外貌补充信息（可选）').inputValue(), '耳廓明显')
  await useSuggestion('江涛（2）')
  assert.equal((await read(actors + '?project_id=' + project_id)).items.length, 1)
  const creating = page.waitForResponse(r => r.url().endsWith('/entities/actor/image-source') && r.request().method() === 'POST')
  await button('确认创建演员').click()
  const candidate = (await (await creating).json()).data
  assert.equal(candidate.name, '江涛（2）')
  const primary = (await read(actors + '/' + candidate.id + '/images')).items[0]
  assert.equal(primary.file_id, photo.file)
  assert.equal(primary.view_angle, 'FRONT')
  await page.goto(project + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^填写设定/ }).click()
  await field('名称').fill('江涛')
  await field('体型').fill('高瘦')
  await button('保存设定').click()
  await check('名称', 'manual')
  assert.equal(await field('体型').inputValue(), '高瘦')
  await field('名称').fill('李青')
  const save = async method => {
    const result = page.waitForResponse(r => r.url().includes('/entities/actor') && r.request().method() === method)
    await button('保存设定').click()
    return (await (await result).json()).data
  }
  const manual = await save('POST')
  await page.goto(project + '?tab=actors')
  await button('李青').click()
  await field('名称').fill('江涛')
  await field('发型发色').fill('白发')
  await button('保存设定').click()
  await check('名称', 'edit')
  await useSuggestion('江涛（3）')
  assert.equal((await read(actors + '/' + manual.id)).name, '李青')
  const updated = await save('PATCH')
  assert.equal(updated.id, manual.id)
  assert.equal(updated.hair, '白发')
  assert.equal(updated.name, '江涛（3）')
  await page.goto(project + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^上传图片/ }).click()
  await field('名称').fill('江涛')
  await field('补充信息').fill('半身')
  const uploaded = page.waitForResponse(r => r.url().includes('/files/upload'))
  const buffer = await (await page.request.get(studio + '/files/' + photo.file + '/download')).body()
  await page.locator('.resource-upload-form input[type=file]').setInputFiles({ name: 'model.png', mimeType: 'image/png', buffer })
  const file = (await (await uploaded).json()).data.id
  await button('创建').click()
  await check('名称', 'upload')
  assert.equal(await field('补充信息').inputValue(), '半身')
  await useSuggestion('江涛（4）')
  const concurrent = await send(actors, { id: crypto.randomUUID(), project_id, name: '江涛（4）' })
  await button('创建').click()
  await button('查看同名演员').click()
  await page.getByText(concurrent.id, { exact: true }).waitFor()
  assert.equal(await field('名称').inputValue(), concurrent.name)
  await page.screenshot({ path: output + '/concurrent.png' })
  await field('名称').fill('夏青')
  const saved = page.waitForResponse(r => r.url().endsWith('/entities/actor/image-source') && r.request().method() === 'POST')
  await button('创建').click()
  const upload = (await (await saved).json()).data
  assert.equal((await read(actors + '/' + upload.id + '/images')).items[0].file_id, file)
  assert.equal(upload.name, '夏青')
  assert.deepEqual(await read(actors + '/' + concurrent.id), concurrent)
  assert.deepEqual(await read(actors + '/' + original.id), original)
}
try { await run() } catch (e) { log(['exception', e.stack]); throw e } finally {
  await Promise.all(tasks)
  try { console.log(JSON.stringify(await (await fetch(api + '/test/runtime-controls')).json())) }
  finally { await cleanup() }
}
