import assert from 'node:assert/strict'
import { readdir, rename, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t36-', port: 38436, apiPort: 39436, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(9000)
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = project_id => send(actors, { hair: "短发", age_appearance: "青年", supplementary_info: "左手", build: "高挑", id: crypto.randomUUID(), name: '江涛', project_id })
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
    await (await chooser).setFiles({ name: '同名.png', mimeType: 'image/png', buffer })
    await page.getByRole("dialog").last().getByText(label, { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    console.log(color, data.id, data.file_id, data.view_angle)
    originals.set(data.file_id, buffer)
    return data
  }
  const front = await add('red', '正面')
  const side = await add('yellow', '侧面')
  const middle = await add('green', '正面')
  const other = await add("blue", '正面')
  const review = ({ id, file_id, view_angle, is_primary, is_view_default }) =>
    ({ id, file_id, view_angle, is_primary, is_view_default })
  const library = await send(actors + '/' + local.id + '/publish-to-library', {
    name: '江海', expected_actor_fields: {}, expected_profile_images: [review(front)],
  })
  const [copy] = await rows(library)
  assert.notEqual(copy.file_id, front.file_id)
  const source = await rows(local)
  const media = async () => (await readdir(output + '/media')).sort()
  const region = page.getByRole('region', { name: '档案照对照' })
  async function open() {
    await reopen(local)
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: "更新入库副本", exact: true }).click()
    await region.waitFor({ timeout: 5000 })
  }
  const choice = (label, row = other) => region.getByRole('checkbox', { name: label + ' #' + row.id, exact: true })
  const primary = '设为主图'
  const angle = '设为视角默认'
  const append = '追加档案照'
  const read = actor => send(actors + '/' + actor.id)
  const choose = (name, action) => page.getByRole('region', { name, exact: true }).getByRole('button', {
    name: action, exact: true,
  }).click()

  await open()
  await choose('发型发色', '采用项目值')
  await button('预览更新').click()
  const independent = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
  await button('确认更新').click()
  assert.ok((await independent).ok())
  assert.equal((await read(library)).hair, '短发')
  assert.ok(copy.is_primary && copy.is_view_default)
  async function preview() {
    await open()
    await choose('外观年龄', '采用项目值')
    await choice(append, side).check()
    await choice(append, middle).check()
    await choice(primary).check()
    await choice(angle).check()
    await button('预览更新').click()
  }
  await preview()
  const sql = statement => execFileSync(process.env.CANVAS_TEST_PYTHON, ['-c', `
import os, sys, pymysql
from urllib.parse import urlsplit, unquote
url = urlsplit(os.environ["CANVAS_BROWSER_DATABASE_URL"])
with pymysql.connect(host=url.hostname, port=url.port, user=url.username,
                   password=unquote(url.password or ""), database=url.path[1:]) as db:
  with db.cursor() as cursor:
      cursor.execute(sys.argv[1])
      print(cursor.fetchone()[0] if cursor.description else "")
`, statement], { encoding: 'utf8' })
  const records = () => sql('SELECT JSON_ARRAY((SELECT COUNT(*) FROM files), (SELECT COUNT(*) FROM file_usages), (SELECT COUNT(*) FROM actor_images), (SELECT COUNT(*) FROM actors))')
  const baseline = records()
  const file = row => studio + '/files/' + row.file_id
  const existing = [...source, copy]
  originals.set(copy.file_id, originals.get(front.file_id))
  const download = async row => {
    const result = await page.request.get(file(row) + '/download')
    assert.ok(result.ok())
    return result.body()
  }
  const snapshot = () => Promise.all([
    read(local), rows(local), read(library), rows(library), ...existing.map(row => send(file(row))),
  ])
  let saved = await snapshot()
  const initial = await media()
  const url = actors + '/' + local.id + '/update-library-copy'
  let data
  const submit = async () => {
    if (data) return page.request.post(url, { data })
    const pending = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
    await button('确认更新').click()
    const result = await pending
    data = result.request().postDataJSON()
    return result
  }
  // 隔离库用非事务表区分复制进度与回滚后保留的正式文件。
  sql('CREATE TABLE copy_probe (file_id VARCHAR(64)) ENGINE=MEMORY')
  sql('CREATE TRIGGER observe_copy AFTER INSERT ON files FOR EACH ROW INSERT INTO copy_probe VALUES (NEW.id)')
  for (const fault of ['partial', 'offline', 'association']) {
    sql('DELETE FROM copy_probe')
    const row = fault === 'partial' ? middle : other
    const path = output + '/media/' + row.file_id + '.png'
    if (fault === 'partial') await writeFile(path, 'truncated')
    if (fault === 'offline') await rename(path, path + '.offline')
    if (fault === 'association') sql(`
      CREATE TRIGGER reject_last BEFORE INSERT ON actor_images FOR EACH ROW
      BEGIN
        IF (SELECT COUNT(*) FROM copy_probe) = 3 THEN
          INSERT INTO copy_probe VALUES ('rejected');
          SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='last association rejected';
        END IF;
      END`)
    try {
      const result = await submit()
      console.log(fault, result.status(), (await result.text()).slice(0, 180))
      assert.equal(result.status(), fault === 'association' ? 500 : 409)
    } finally {
      if (fault === 'partial') await writeFile(path, originals.get(row.file_id))
      if (fault === 'offline') await rename(path + '.offline', path)
      if (fault === 'association') sql('DROP TRIGGER reject_last')
    }
    const count = Number(sql('SELECT COUNT(*) FROM copy_probe WHERE file_id != \'rejected\''))
    if (fault === 'association') assert.equal(Number(sql("SELECT COUNT(*) FROM copy_probe WHERE file_id = 'rejected'")), 1)
    console.log('copies', count, 'extra media', (await media()).filter(key => !initial.includes(key)))
    assert.equal(count, fault === 'partial' ? 1 : fault === 'offline' ? 2 : 3)
    assert.deepEqual(await snapshot(), saved)
    assert.equal(records(), baseline)
    assert.deepEqual(await media(), initial)
    for (const item of existing) assert.deepEqual(await download(item), originals.get(item.file_id))
    if (fault === 'partial') {
      const change = await page.request.patch(actors + '/' + local.id, { data: {
        age_appearance: '中年', expected_settings: { age_appearance: '青年' },
      } })
      assert.ok(change.ok(), await change.text())
      const changed = await snapshot()
      assert.deepEqual(changed.slice(1), saved.slice(1))
      assert.equal(changed[0].age_appearance, '中年')
      const stale = await submit()
      assert.equal(stale.status(), 409)
      console.log('stale', data.request_id, await stale.text())
      assert.deepEqual(await snapshot(), changed)
      assert.deepEqual(await media(), initial)
      saved = changed
      data = undefined
      await preview()
    }
  }
  sql('DROP TRIGGER observe_copy')
  sql('DROP TABLE copy_probe')
  let appended
  for (let i = 0; i < 2; i++) {
    const result = await submit()
    assert.ok(result.ok(), await result.text())
    console.log(data.request_id, library.id, result.status())
    const receipt = (await result.json()).data
    if (!i) appended = receipt.appended_ids
    assert.deepEqual(receipt, { request_id: data.request_id, target_id: library.id, appended_ids: i ? {} : appended })
  }
  const [actor, photos, updated, members, ...usage] = await snapshot()
  assert.deepEqual([actor, photos, ...usage], [saved[0], saved[1], ...saved.slice(4)])
  assert.equal(updated.age_appearance, '中年')
  assert.equal(updated.hair, '短发')
  assert.equal(members.length, 4)
  assert.equal((await media()).length, initial.length + 3)
  const remaining = new Set([side, middle, other])
  for (const member of members) {
    if (member.id === copy.id) {
      assert.equal(member.file_id, copy.file_id)
      assert.ok(!member.is_primary && !member.is_view_default)
      continue
    }
    const bytes = await download(member)
    const src = [...remaining].find(item => originals.get(item.file_id).equals(bytes))
    assert.ok(src && !originals.has(member.file_id))
    assert.equal(appended[src.id], member.id)
    remaining.delete(src)
    assert.equal(member.view_angle, src.view_angle)
    assert.equal(member.is_primary, src === other)
    assert.equal(member.is_view_default, src !== middle)
    const detail = await send(file(member))
    assert.equal(detail.usage_count, 1)
    const [location] = detail.asset_locations
    assert.equal(location.project_id, null)
    assert.equal(location.asset_id, library.id)
    assert.equal(location.image_id, member.id)
    console.log(src.id, review(member))
  }
  await send(api + '/test/runtime-controls', { subject: ['other', 'admin'] })
  for (const member of members) {
    assert.equal((await page.request.get(file(member))).status(), 404)
    assert.equal((await page.request.get(file(member) + '/download')).status(), 404)
  }
  await send(api + '/test/runtime-controls', { subject: ['default', 'admin'] })
  assert.deepEqual(await rows(library), members)
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
