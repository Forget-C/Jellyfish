import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t34-', port: 38434, apiPort: 39434, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = (project_id, name = '江涛') => send(actors, { hair: "短发", age_appearance: "青年", supplementary_info: "左手", build: "高挑", id: crypto.randomUUID(), name, project_id })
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
  const peer = await device({})
  assert.notEqual(page.context(), peer.context())
  async function saved(response) {
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  async function upload(actor, color) {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    return saved(await page.request.post(studio + '/files/upload', { multipart: {
      ...(actor.project_id && { project_id: actor.project_id }),
      file: { name: color + '.png', mimeType: 'image/png', buffer },
    } }))
  }
  async function add(actor, color, view_angle = 'FRONT', client = peer) {
    const file = await upload(actor, color)
    return saved(await client.request.post(images(actor), { data: { file_id: file.id, view_angle } }))
  }
  const front = await add(local, 'red')
  const other = await add(local, 'blue')
  const review = ({ id, file_id, view_angle, is_primary, is_view_default }) =>
    ({ id, file_id, view_angle, is_primary, is_view_default })
  const library = await send(actors + '/' + local.id + '/publish-to-library', {
    name: '江海', expected_actor_fields: {}, expected_profile_images: [review(front)],
  })
  const [copy] = await rows(library)
  assert.notEqual(copy.file_id, front.file_id)
  const media = async () => (await readdir(output + '/media')).sort()
  const region = page.getByRole('region', { name: '档案照对照' })
  async function open(reverse = false) {
    await reopen(local)
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: reverse ? "从入库副本更新项目" : "更新入库副本", exact: true }).click()
    await region.waitFor({ timeout: 5000 })
  }
  const choice = (label, row = other) => region.getByRole('checkbox', { name: label + ' #' + row.id, exact: true })
  const primary = '设为主图'
  const angle = '设为视角默认'
  const append = '追加档案照'
  const confirm = async (ok = true) => {
    const pending = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
    await button('确认更新').click()
    const response = await pending
    assert.equal(response.ok(), ok, await response.text())
    if (!ok) assert.equal(response.status(), 409, await response.text())
    return response.request().postDataJSON()
  }
  const read = actor => send(actors + '/' + actor.id)
  const choose = (name, action) => page.getByRole('region', { name, exact: true }).getByRole('button', {
    name: action === '手改' ? /^手\s*改$/ : action, exact: true,
  }).click()
  async function combined(previous = copy) {
    await open()
    await choose('外观年龄', '采用项目值')
    await choose('补充信息', '手改')
    await page.getByLabel('手改补充信息').fill('惯用左手')
    await choice(primary).check()
    await choice(angle).check()
    await page.getByLabel('筛选字段').fill('体型')
    await button('预览更新').click()
    for (const label of ['保留库端 · 体型 · —', '手改 · 补充信息', '采用项目值 · 外观年龄',
      '正面 · 设为主图 · #' + previous.id + ' → 追加档案照 #' + other.id]) {
      await page.getByText(label, { exact: true }).waitFor()
    }
  }
  const alternative = await add(library, 'orange')
  await combined()
  const patch = async (actor, row, data) => saved(await peer.request.patch(images(actor) + '/' + row.id, { data }))
  const conflict = async () => {
    const snapshot = () => Promise.all([read(library), rows(library), media()])
    const expected = await snapshot()
    const body = await confirm(false)
    assert.deepEqual(await snapshot(), expected)
    console.log('409', body.request_id, body.display_choices, expected[1].map(review))
    await page.getByText('资料已变化，请重新核对', { exact: true }).waitFor()
    return body
  }
  for (const field of ['primary', 'view_default']) {
    await patch(library, alternative, { ['is_' + field]: true, expected_choice: {
      file_id: alternative.file_id, view_angle: 'FRONT', [field]: copy.id,
    } })
    await conflict()
    const action = field === 'primary' ? primary : angle
    await page.getByText('上次选择 · ' + action + ' #' + other.id + ' · #' + copy.id + ' → #' + alternative.id, { exact: true }).waitFor()
    assert.ok(!await choice(action).isChecked())
    assert.ok(await choice(append).isChecked())
    assert.ok(await choice(field === 'primary' ? angle : primary).isChecked())
    await choice(action).check()
    await button('预览更新').click()
  }
  await patch(local, other, { view_angle: 'LEFT', expected: {
    file_id: other.file_id, view_angle: 'FRONT', source_default: front.id, target_default: null,
  } })
  await conflict()
  await page.getByText('上次选择 · 追加档案照 #' + other.id + ' · 正面 → 侧面').waitFor()
  assert.ok(!await choice(append).isChecked())
  await choice(primary).check()
  await choice(angle).check()
  await choice(append, front).check()
  await button('预览更新').click()
  const path = images(local) + '/' + other.id
  const prior = await send(path + '/removal')
  assert.ok((await peer.request.delete(path + '?review=' + prior.review)).ok())
  await conflict()
  await page.getByText('上次选择 · 追加档案照 #' + other.id + ' · 侧面 → —').waitFor()
  assert.ok(await choice(append, front).isChecked())
  assert.equal(await choice(append).count(), 0)
  await choice(primary, front).check()
  await choice(angle, front).check()
  await button('预览更新').click()
  const unrelated = await add(library, 'yellow', 'BACK')
  const body = await confirm()
  console.log('200', body.request_id, body.target_id)
  assert.deepEqual(body.append_images.map(row => row.id), [front.id])
  const latest = await read(library)
  assert.equal(latest.age_appearance, '青年')
  assert.equal(latest.supplementary_info, '惯用左手')
  const result = await rows(library)
  console.log(result.map(review))
  assert.equal(result.length, 4)
  assert.ok(result.some(row => row.id === unrelated.id && row.is_view_default))
  const current = result.find(row => row.is_primary)
  assert.ok(current.is_view_default && ![copy.id, alternative.id, unrelated.id].includes(current.id))
  assert.equal((await send(studio + '/files/' + current.file_id)).usage_count, 1)
  const empty = await create(project.id, '首图竞争')
  for (const view_angle of ['FRONT', 'LEFT']) {
    const files = await Promise.all(['green', 'purple'].map(color => upload(empty, color)))
    const receipts = await Promise.all([page, peer].map(async (client, i) =>
      saved(await client.request.post(images(empty), { data: { file_id: files[i].id, view_angle } }))))
    const all = await rows(empty)
    console.log(receipts.map(review), all.map(review))
    assert.ok(receipts.every(item => all.some(row => row.id === item.id && row.file_id === item.file_id)))
    assert.equal(all.length, view_angle === 'FRONT' ? 2 : 4)
    assert.equal(all.filter(row => row.is_primary).length, 1)
    for (const view of new Set(all.map(row => row.view_angle)))
      assert.equal(all.filter(row => row.view_angle === view && row.is_view_default).length, 1)
  }
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
