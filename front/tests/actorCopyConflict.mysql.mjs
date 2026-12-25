import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t32-', port: 38432, apiPort: 39432, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const peer = await device({ viewport: { width: 1440, height: 900 } })
  const second = storyboardRequests(peer, api + '/test/runtime-controls').send
  for (const mode of ['publish-to-library', 'image-source', 'derive']) {
    const derive = mode === 'derive'
    const importing = mode === 'image-source'
    const name = '演员' + mode
    const create = project_id => send(actors, { id: crypto.randomUUID(), name, project_id, age_appearance: '青年' })
    const local = await create(importing ? null : project.id)
    const images = actor => actors + '/' + actor.id + '/images'
    const rows = async actor => {
      const { items } = await send(images(actor))
      for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
      return items.filter(item => item.file_id)
    }
    const reopen = async ({ project_id }) => {
      await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
      await page.getByRole(project_id ? 'button' : 'link', { name, exact: true }).click()
      await page.locator(`input[value="${name}"]`).waitFor()
    }
    const button = name => page.getByRole('button', { name, exact: true })
    const tasks = api + '/api/v1/film/tasks'
    const before = await send(tasks)
    const originals = new Map()
    async function add(color, label, actor = local) {
      await reopen(actor)
      const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
      const chooser = page.waitForEvent('filechooser')
      await button('上传档案照').click()
      await (await chooser).setFiles({ name: '绝密任务' + color + '.png', mimeType: 'image/png', buffer })
      if (label) await page.getByText(label, { exact: true }).last().click()
      const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
      await button('确认加入档案').click()
      const response = await confirmed
      assert.ok(response.ok(), await response.text())
      const { data } = await response.json()
      originals.set(data.file_id, buffer)
      console.log(color, data.id, data.file_id, data.view_angle)
      return data
    }
    const front = await add('red', '正面')
    const other = await add('green', '正面')
    const url = actors + '/' + local.id
    const check = row => page.getByRole('checkbox', { name: '复制档案照 ' + row.id, exact: true })
    if (importing) {
      await page.goto(origin + '/projects/' + project.id + '?tab=actors')
      await button('新建').first().click()
      await page.getByRole('button', { name: /^从资产库导入/ }).click()
      await button('选择' + name).click()
    } else {
      await reopen(local)
      await button('更多操作').click()
      await page.getByRole('menuitem', { name: derive ? '衍生演员' : '进入资产库' }).click()
    }
    const form = derive ? page.getByRole('dialog', { name: '衍生演员' }) : page
    const input = form.getByRole('textbox', { name: derive || importing ? '名称' : '副本名称', exact: true })
    await input.fill(name + '副本')
    if (derive) await form.getByRole('textbox', { name: '发型发色' }).fill('短发')
    await check(other).uncheck()
    const submit = async status => {
      const confirm = page.getByRole('button', { name: derive ? /确认衍生$/ : importing ? /^导入$/ : /确认入库$/ })
      await page.locator('button.ant-btn-loading').first().waitFor({ state: 'hidden' })
      const [res] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/' + mode) && r.request().method() === 'POST'),
        confirm.click({ timeout: 5000 }),
      ])
      console.log(mode, res.status(), (await res.json()).message)
      assert.equal(res.status(), status, await res.text())
      if (status === 409) {
        await form.getByText(/请重新核对/).first().waitFor({ timeout: 5000 })
        assert.equal(await input.inputValue(), name + '副本')
        assert.equal(await check(other).isChecked(), false)
      }
      return (await res.json()).data
    }
    await second(url, { age_appearance: '中年', expected_settings: { age_appearance: '青年' } }, 'PATCH')
    await submit(409)
    if (derive) assert.equal(await form.getByRole('textbox', { name: '外观年龄' }).inputValue(), '中年')
    else await page.getByText(/中年/).first().waitFor({ timeout: 4000 })
    for (const key of ['primary', 'view_default']) {
      await second(images(local) + '/' + other.id, {
        ['is_' + key]: true, expected_choice: { file_id: other.file_id, view_angle: 'FRONT', [key]: front.id },
      }, 'PATCH')
      await submit(409)
    }
    const path = images(local) + '/' + front.id
    await second(path, { view_angle: 'BACK', expected: {
      file_id: front.file_id, view_angle: 'FRONT', source_default: other.id, target_default: null,
    } }, 'PATCH')
    await submit(409)
    await second(api + '/test/runtime-controls', { unavailable_media_key: 'files/' + front.file_id + '.png' })
    await submit(409)
    await second(api + '/test/runtime-controls', { unavailable_media_key: null })
    assert.ok(await check(front).isChecked())
    const { review } = await second(path + '/removal')
    assert.ok((await peer.request.delete(path + '?review=' + review)).ok())
    await submit(409)
    await form.getByText(/原选档案照已失效/).waitFor({ timeout: 4000 })
    await form.getByText('将复制 0 张档案照').waitFor()
    assert.equal(await check(front).count(), 0)
    assert.deepEqual((await rows(local)).map(row => row.id), [other.id])
    assert.deepEqual(await (await peer.request.get(studio + '/files/' + front.file_id + '/download')).body(), originals.get(front.file_id))
    await second(url, { build: '高挑', expected_settings: { build: null } }, 'PATCH')
    await second(images(local), { file_id: other.file_id, view_angle: 'LEFT' })
    const copy = await submit(201)
    const saved = await second(actors + '/' + copy.id)
    console.log(mode, local.id, saved.id, saved.name, saved.age_appearance)
    assert.equal(saved.name, name + '副本')
    assert.equal(saved.age_appearance, '中年')
    assert.equal(saved.build, null)
    if (derive) assert.equal(saved.hair, '短发')
    assert.deepEqual(await rows(copy), [])
    assert.equal((await send(url)).build, '高挑')
    assert.equal((await rows(local)).length, 2)
    assert.deepEqual(await send(tasks), before)
  }
} finally {
  await cleanup()
}
