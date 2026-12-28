import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { storyboardRequests } from './browser-runtime.mjs'
import { storyRuntime } from './story-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const url = process.env.CANVAS_BROWSER_DATABASE_URL
assert.match(url ?? '', /^mysql\+aiomysql:\/\/[^/?#]+@127\.0\.0\.1:\d+\/jellyfish_check_s05a5_t43_\w+$/)
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
function run(...args) {
  return execFileSync(process.env.CANVAS_TEST_PYTHON, ['-m', ...args], {
    cwd: new URL('../../backend/', import.meta.url), env: { ...process.env, DATABASE_URL: url }, encoding: 'utf8',
  }).trim()
}

function initialize() {
  run('app.scripts.migrate_database')
  run('app.scripts.seed_system_data')
}

async function open() {
  const runtime = await storyRuntime({
    prefix: 's05a5-t43-', port: upgraded ? 27147 : 27144, apiPort: upgraded ? 27148 : 27145,
    env: { PORTRAIT_CUTOVER: 'resume', CHAPTER_IDENTITY_TEST: '1' },
  })
  const page = await runtime.device({ viewport: { width: 1440, height: 900 } })
  return { ...runtime, page, ...storyboardRequests(page) }
}

assert.equal(run('alembic', 'current'), '')
const upgraded = process.env.CHECK_UPGRADE === '1'
if (upgraded) {
  process.env.CHECK_PARITY = '1'
  await import('./characterInventory.mysql.mjs')
} else {
  initialize()
  assert.match(run('alembic', 'current'), /^c05b12000001 /)
  await (await open()).cleanup()
}
const first = await open()
const { studio, page, send } = first
const project_id = crypto.randomUUID()
const files = studio + '/files/'
const photo = async color => {
  await page.setContent('<body style="background:' + color + '">')
  return { name: color + '.png', mimeType: 'image/png', buffer: await page.screenshot() }
}
let verify
try {
  await send(studio + '/projects', { id: project_id, name: '试镜', style: '真人都市' })
  const costume = await photo('teal')
  const portrait = await photo('gold')
  const home = first.origin + '/projects/' + project_id + '?tab='
  const click = name => page.getByRole('button', { name, exact: true }).first().click()
  const write = async (suffix, action, method = 'POST') => {
    const saved = page.waitForResponse(r => r.url().endsWith(suffix) && r.request().method() === method)
    await click(action)
    const response = await saved
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const create = async (tab, action, name, kind) => {
    await page.goto(home + tab)
    await click(action)
    await page.getByRole('button', { name: /^填写设定/ }).click()
    await page.getByRole('textbox', { name: '名称', exact: true }).fill(name)
    if (kind === 'character') await page.getByRole('textbox', { name: '角色设定', exact: true }).fill('巡夜人')
    return write('/' + kind, '保存设定')
  }
  const { id: actorId } = await create('actors', '新建', '江涛', 'actor')
  const { id: roleId } = await create('roles', '新建制作角色', '林渡', 'character')
  const role = studio + '/entities/character/' + roleId
  const actor = studio + '/entities/actor/' + actorId
  await page.goto(home + 'roles')
  await click('林渡')
  await click('定妆照')
  await click('新建定妆照')
  await page.getByRole('textbox', { name: '套名' }).fill('夜班')
  await page.getByLabel('上传图片', { exact: true }).setInputFiles(costume)
  await page.getByText('待上传', { exact: true }).waitFor()
  const look = await write('/looks', '保存定妆照')
  await page.getByRole('button', { name: '夜班', pressed: true }).waitFor()
  const [image] = look.images
  assert.equal(image.actual_actor, null)
  assert.equal((await send(role)).default_actor_id, null)
  await page.goto(home + 'roles')
  await click('林渡')
  await click('默认演员 · 未选角')
  await page.getByRole('radio', { name: '江涛', exact: true }).check()
  await write('/default-actor', '保存选角', 'PUT')
  await click('管理江涛的档案照')
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('上传档案照')])
  await chooser.setFiles(portrait)
  await page.getByText('文件已归档，待确认加入演员档案').waitFor()
  await page.getByText('正面', { exact: true }).last().click()
  const member = await write('/images', '确认加入档案')
  const data = { file_id: member.file_id, view_angle: 'FRONT' }
  process.stdout.write([project_id, actorId, roleId, look.id, image.id, member.id].join(' ') + '\n')
  verify = async ({ page, send, api, origin }) => {
    await page.goto(origin + '/projects/' + project_id + '?tab=roles')
    await page.getByRole('button', { name: '林渡', exact: true }).click()
    await page.getByRole('button', { name: '默认演员 · 江涛' }).waitFor()
    await page.locator('img[src*="' + member.file_id + '"]:visible').first().evaluate(node => node.decode())
    await page.getByRole('button', { name: '定妆照', exact: true }).click()
    await page.getByRole('button', { name: '夜班', pressed: true }).waitFor()
    assert.equal((await page.request.post(role + '/images', { data })).status(), 409)
    assert.equal((await page.request.post(role + '/publish-to-library', { data: {} })).status(), 409)
    assert.deepEqual((await send(role + '/images')).items, [])
    const character = await send(role)
    assert.equal(character.description, '巡夜人')
    assert.equal(character.default_actor_id, actorId)
    assert.equal((await send(actor)).name, '江涛')
    const { items } = await send(actor + '/images')
    for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
    assert.deepEqual(items.filter(item => item.file_id).map(item => [item.id, item.file_id]), [[member.id, member.file_id]])
    const looks = await send(role + '/looks')
    assert.deepEqual(looks.map(item => item.id), [look.id])
    assert.deepEqual(looks[0].images, [image])
    const controls = api + '/test/runtime-controls'
    for (const [item, file, owner] of [[image, costume, roleId], [member, portrait, actorId]]) {
      const path = files + item.file_id
      const info = await send(path)
      assert.deepEqual(info.projects, { [project_id]: '试镜' })
      assert.equal(info.asset_locations.length, 1)
      const [location] = info.asset_locations
      assert.equal(location.asset_id, owner)
      assert.equal(owner === roleId ? location.look_image_id : location.image_id, item.id)
      const download = await page.request.get(path + '/download')
      assert.equal(download.status(), 200)
      assert.deepEqual(await download.body(), file.buffer)
      assert.equal(info.size_bytes, file.buffer.length)
      process.stdout.write([item.file_id, info.size_bytes, createHash('sha256').update(file.buffer).digest('hex')].join(' ') + '\n')
      await send(controls, { subject: ['default', 'reader'], denied_projects: [project_id] })
      for (const target of [path, path + '/download']) {
        assert.equal((await page.request.get(target)).status(), 404)
      }
      await send(controls, { subject: ['default', 'admin'] })
    }
    assert.deepEqual((await send(api + '/api/v1/film/tasks?project_id=' + project_id)).items, [])
  }
  await verify(first)
} finally { await first.cleanup() }
initialize()
assert.match(run('alembic', 'current'), /^c05b12000001 /)
const restarted = await open()
try { await verify(restarted) } finally { await restarted.cleanup() }
