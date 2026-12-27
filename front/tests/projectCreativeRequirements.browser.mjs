import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, origin, studio, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'project-requirements-', port: 19303, apiPort: 18303, env: { CHAPTER_IDENTITY_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  async function createProject(name) {
    await page.goto(origin + '/projects')
    await page.getByRole('button', { name: /新建项目/ }).click()
    const dialog = page.getByRole('dialog', { name: '新建短剧项目' })
    await dialog.getByRole('textbox', { name: /项目名称/ }).fill(name)
    await dialog.getByRole('button', { name: '创建并进入' }).click()
    await page.waitForURL(url => url.pathname.startsWith('/projects/'))
    const path = new URL(page.url()).pathname
    await page.goto(origin + path + '?tab=settings')
    return path
  }

  const project = await createProject('夜雨')
  const direction = page.getByRole('textbox', { name: '共同方向' })
  async function save(status = 200) {
    const result = page.waitForResponse(r => r.request().method() === 'PATCH')
    await page.getByRole('button', { name: /保\s*存$/ }).click()
    assert.equal((await result).status(), status)
  }
  await direction.fill('第三声后才转身')
  await save()
  await page.reload()
  assert.equal(await direction.inputValue(), '第三声后才转身')
  const camera = page.getByRole('textbox', { name: '摄影要求' })
  const sound = page.getByRole('textbox', { name: '声音要求' })
  await camera.fill('固定机位\n不露正脸')
  await sound.fill('保留三声敲击')
  await save()
  await page.reload()
  assert.equal(await camera.inputValue(), '固定机位\n不露正脸')
  assert.equal(await sound.inputValue(), '保留三声敲击')
  assert.equal(await direction.inputValue(), '第三声后才转身')
  // Another editor changed sound after this tab opened.
  await send(studio + project, { sound_requirements: '远处汽笛' }, 'PATCH')
  const toggle = page.getByRole('switch', { name: '风格统一' })
  await toggle.click()
  await save()
  await page.reload()
  assert.equal(await sound.inputValue(), '远处汽笛')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await page.getByRole('combobox', { name: /视觉风格/ }).click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await save()
  const updated = await send(studio + project)
  assert.equal(updated.visual_style, '动漫')
  assert.equal(updated.unify_style, false)
  assert.equal(updated.sound_requirements, '远处汽笛')

  const copy = await camera.inputValue()
  const second = await createProject('清晨')
  assert.equal(await direction.inputValue(), '')
  await direction.fill(copy)
  await direction.press('ControlOrMeta+End')
  await direction.press('Enter')
  await page.keyboard.insertText('改为逆光')
  await save()
  await page.reload()
  assert.equal(await direction.inputValue(), copy + '\n改为逆光')
  await page.goto(origin + project + '?tab=settings')
  assert.equal(await camera.inputValue(), copy)
  await camera.fill('取消修改')
  await page.getByRole('button', { name: /取\s*消$/ }).click()
  assert.equal(await camera.inputValue(), copy)

  await send(controls, { subject: ['default', 'reader'] })
  await page.reload()
  assert.equal(await camera.inputValue(), copy)
  await camera.fill('只读不能改')
  await save(403)
  assert.equal(await camera.inputValue(), '只读不能改')
  await page.reload()
  assert.equal(await camera.inputValue(), copy)
  await send(controls, { subject: ['other', 'admin'] })
  await page.reload()
  await page.getByText('项目不存在', { exact: true }).waitFor()
  assert.equal((await page.request.patch(studio + project, { data: { creative_direction: '越权' } })).status(), 404)
  await send(controls, { subject: ['default', 'admin'] })
  await page.reload()
  assert.equal(await direction.inputValue(), '第三声后才转身')
  for (const input of [direction, camera, sound]) await input.clear()
  await save()
  const fresh = await device({ viewport: { width: 375, height: 768 } })
  await fresh.goto(origin + project + '?tab=settings')
  for (const name of ['共同方向', '摄影要求', '声音要求']) {
    assert.equal(await fresh.getByRole('textbox', { name }).inputValue(), '')
  }
  assert.equal((await send(studio + second)).creative_direction, copy + '\n改为逆光')
  assert.deepEqual((await send(api + '/api/v1/film/tasks')).items, [])
  const received = await send(controls)
  assert.deepEqual(received.calls, [])
  assert.deepEqual(received.check_calls, [])
  assert.deepEqual(received.media_calls, [])
  console.log('PASS project creative requirements', project, second)
} finally {
  await cleanup()
}
