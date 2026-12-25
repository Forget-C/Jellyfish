import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { execFileSync, spawn } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t41-', port: 38441, apiPort: 39441, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const other = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '另一个项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = project_id => send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const local = await create(project.id)
  const images = actor => actors + '/' + actor.id + '/images'
  const rows = async actor => {
    const { items } = await send(images(actor))
    for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
    return items.filter(item => item.file_id)
  }
  const reopen = async ({ project_id }) => {
    await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(project_id ? 'button' : 'link', { name: '江涛', exact: true }).click()
    await page.locator('input[value="江涛"]').waitFor()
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
    await page.getByText(label, { exact: true }).last().click()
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
  const path = actors + '/' + local.id
  const publish = path + '/publish-to-library'
  const file = row => studio + '/files/' + row.file_id
  const source = await send(file(front))
  const controls = api + '/test/runtime-controls'
  const operator = await device()
  const set = state => storyboardRequests(operator, controls).send(controls, { subject: ['default', 'admin'], ...state })
  const media = async () => (await readdir(output + '/media')).sort()
  const originalFiles = await media()
  // 独立连接持有命名锁，确认写入已到达指定表后才允许另一客户端改变权限。
  async function during(table, submit, state, status) {
    const gate = spawn(process.env.CANVAS_TEST_PYTHON, ['-u', '-c', `
import os, sys, time, pymysql
from urllib.parse import urlsplit, unquote
url = urlsplit(os.environ["CANVAS_BROWSER_DATABASE_URL"])
with pymysql.connect(host=url.hostname, port=url.port, user=url.username,
                     password=unquote(url.password or ""), database=url.path[1:]) as db, db.cursor() as c:
    c.execute("SELECT GET_LOCK('resume41', 5)")
    assert c.fetchone()[0] == 1
    c.execute(f"""CREATE TRIGGER pause41 AFTER INSERT ON {sys.argv[1]} FOR EACH ROW
        BEGIN
          DO GET_LOCK('arrived41', 1);
          IF GET_LOCK('resume41', 15) != 1 THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='gate timeout';
          END IF;
          DO RELEASE_LOCK('resume41');
          DO RELEASE_LOCK('arrived41');
        END""")
    print("ready")
    try:
        for _ in range(500):
            c.execute("SELECT IS_USED_LOCK('arrived41')")
            if c.fetchone()[0]:
                print("waiting")
                input()
                break
            time.sleep(.02)
    finally:
        c.execute("SELECT RELEASE_LOCK('resume41')")
        c.execute("DROP TRIGGER pause41")
    print("released")
`, table], { stdio: ['pipe', 'pipe', 'inherit'] })
    const lines = createInterface({ input: gate.stdout })[Symbol.asyncIterator]()
    assert.equal((await lines.next()).value, 'ready')
    const pending = submit()
    try {
      const point = await lines.next()
      if (point.value !== 'waiting') assert.fail('未到达停点 ' + await (await pending).text())
      await set(state)
    } finally {
      gate.stdin.end('\n')
    }
    assert.equal((await lines.next()).value, 'released')
    const response = await pending
    console.log(table, state, response.status(), (await response.text()).slice(0, 120))
    assert.equal(response.status(), status)
    await set({})
  }
  await reopen(local)
  await button('更多操作').click()
  await page.getByRole('menuitem', { name: '衍生演员' }).click()
  const form = page.getByRole('dialog', { name: '衍生演员', exact: true })
  const name = form.getByRole('textbox', { name: '名称', exact: true })
  const checked = form.getByRole('checkbox', { name: '复制档案照 ' + front.id, exact: true })
  await checked.waitFor()
  assert.ok(await checked.isChecked())
  await form.getByAltText('来源图片 ' + front.id).evaluate(img => img.decode())
  await name.fill('安全输入')
  const derive = async () => {
    // 首次核权失败后先等确认按钮退出加载状态，再提交下一次独立确认。
    await form.locator('button.ant-btn-loading').first().waitFor({ state: 'hidden' })
    const confirm = form.locator('button').filter({ hasText: '确认衍生' })
    await confirm.and(page.locator(':enabled')).waitFor({ timeout: 5000 }).catch(async error => {
      console.log('衍生确认不可用', await form.locator('button').evaluateAll(nodes => nodes.slice(0, 2).map(node => node.outerHTML)))
      throw error
    })
    assert.ok(await checked.isChecked())
    const [result] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/derive') && r.request().method() === 'POST'),
      confirm.press('Enter'),
    ])
    return result
  }
  await set({ subject: null })
  const first = await derive()
  assert.equal(first.status(), 503)
  await form.getByText('暂时无法核实身份').waitFor()
  await set({})
  assert.equal(await name.inputValue(), '安全输入')
  const request = () => page.request.post(path + '/derive', { data: first.request().postDataJSON() })
  await set({ denied_actions: ['create'] })
  assert.equal((await derive()).status(), 403)
  await set({})
  await form.waitFor({ state: 'hidden', timeout: 3000 })
  await during('actor_images', request, { denied_actions: ['create'] }, 403)
  assert.deepEqual(await send(file(front)), source)
  assert.equal((await send(actors + '?project_id=' + project.id)).items.length, 1)
  await reopen(local)
  await button('更多操作').click()
  await page.getByRole('menuitem', { name: '进入资产库' }).click()
  const preview = page.getByAltText('入库图片 ' + front.id)
  await preview.evaluate(img => img.decode())
  await set({ denied_projects: [project.id] })
  const denial = page.waitForResponse(r => r.url().endsWith('/publish-to-library'))
  await button('确认入库').click()
  assert.equal((await denial).status(), 403)
  await preview.waitFor({ state: 'hidden' })
  await page.locator('input[value="江涛"]').waitFor({ state: 'hidden' })
  await set({})
  const review = ({ id, file_id, view_angle, is_primary, is_view_default }) =>
    ({ id, file_id, view_angle, is_primary, is_view_default })
  const data = { request_id: crypto.randomUUID(), expected_actor_fields: {}, expected_profile_images: [review(front)] }
  const submit = () => page.request.post(publish, { data })
  await during('files', submit, { denied_projects: [project.id] }, 403)
  await during('files', submit, { subject: null }, 503)
  assert.deepEqual(await media(), originalFiles)
  assert.deepEqual((await send(actors)).items, [])
  assert.equal((await send(path)).library_copy_id, null)
  const copy = await send(publish, data)
  assert.equal((await send(publish, data)).id, copy.id)
  const [photo] = await rows(copy)
  const files = await media()
  const library = actors + '/' + copy.id
  const detail = await send(file(photo))
  assert.notEqual(photo.file_id, front.file_id)
  const download = file(front) + '/download'
  await set({ subject: ['default', 'member'] })
  const issued = await page.request.get(download)
  await set({ subject: ['default', 'member'], denied_projects: [project.id] })
  assert.deepEqual(await issued.body(), originals.get(front.file_id))
  assert.equal((await page.request.get(download)).status(), 404)
  assert.equal((await send(library)).source_id, null)
  assert.deepEqual(await (await page.request.get(file(photo) + '/download')).body(), originals.get(front.file_id))
  await set({})
  await page.goto(origin + '/projects/' + other.id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^从资产库导入/ }).click()
  await button('选择江涛').click()
  const candidate = page.getByAltText('来源图片 ' + photo.id)
  await candidate.evaluate(img => img.decode())
  await set({ membership_invalid: true })
  const rejected = page.waitForResponse(r => r.url().endsWith('/actor/image-source'))
  await button('导入').click()
  assert.equal((await rejected).status(), 403)
  await candidate.waitFor({ state: 'hidden', timeout: 3000 })
  await set({})
  const imports = { id: crypto.randomUUID(), name: '江涛', source_id: copy.id, project_id: other.id,
    expected_actor_fields: {}, expected_profile_images: [review(photo)] }
  const importUrl = actors + '/image-source'
  await during('files', () => page.request.post(importUrl, { data: imports }), { denied_actions: ['create'] }, 403)
  assert.deepEqual((await send(actors + '?project_id=' + other.id)).items, [])
  assert.deepEqual(await media(), files)
  const side = await add('blue', '侧面')
  const current = await send(path)
  const saved = await send(library)
  const stable = await media()
  await reopen(local)
  await button('更多操作').click()
  await page.getByRole('menuitem', { name: '更新入库副本', exact: true }).click()
  await page.getByRole('checkbox', { name: '追加档案照 #' + side.id, exact: true }).check()
  await button('预览更新').click()
  await page.getByText('追加档案照 · 1', { exact: true }).waitFor()
  await set({ denied_projects: [project.id] })
  const refused = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
  await button('确认更新').click()
  assert.equal((await refused).status(), 403)
  await button('返回编辑').waitFor({ state: 'hidden', timeout: 4000 })
  assert.equal(await page.locator('input[value="江涛"]').count(), 0)
  await set({})
  const update = { request_id: crypto.randomUUID(), target_id: copy.id,
    expected_source: { supplementary_info: current.supplementary_info },
    expected_target: { supplementary_info: saved.supplementary_info }, values: { supplementary_info: '左撇子' },
    retained_images: [review(photo)], append_images: [review(side)] }
  const url = path + '/update-library-copy'
  const apply = () => page.request.post(url, { data: update })
  await during('actor_images', apply, { read_only: true }, 403)
  await during('actor_images', apply, { membership_invalid: true }, 403)
  await during('actor_images', apply, { subject: null }, 503)
  await reopen(copy)
  assert.deepEqual(await send(library), saved)
  assert.deepEqual(await send(path), current)
  assert.deepEqual(await rows(copy), [photo])
  assert.deepEqual(await media(), stable)
  assert.deepEqual(await send(file(photo)), detail)
  const receipt = await send(url, update)
  assert.equal(receipt.request_id, update.request_id)
  const added = (await rows(copy)).find(row => row.id !== photo.id)
  assert.deepEqual(receipt.appended_ids, { [side.id]: added.id })
  assert.deepEqual(await send(url, update), { ...receipt, appended_ids: {} })
  assert.equal((await rows(copy)).length, 2)
  assert.equal((await send(library)).supplementary_info, '左撇子')
  assert.deepEqual(await send(path), current)
  assert.deepEqual(await send(tasks), before)
  console.log('copy, photo and update', copy.id, photo.id, receipt)
} finally {
  await cleanup()
}
