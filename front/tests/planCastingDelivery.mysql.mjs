import { fileCastingUses } from './fileCastingUses.mjs'
import { appearanceSelection } from './appearance-selection.mjs'
import { recordLookTrace } from './recordLookTrace.mjs'
import { selectImage } from './lookConfirmations.mjs'
import { appendFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const librarySource = process.argv.includes('--library')
const looks = process.argv.includes('--looks-journey')
assert.ok(!looks || process.argv.includes('--assistant-casting'))
const fileRace = process.argv.includes('--file-race')
const fileUndo = fileRace || process.argv.includes('--file-undo')
const fileUses = fileUndo || process.argv.includes('--file-uses')
const journey = process.argv.includes('--casting-journey')
const windowTrial = journey || process.argv.includes('--window')
const exitSource = process.argv.includes('--exit-source')
const withdraw = exitSource || process.argv.includes('--withdraw')
const namesakes = process.argv.includes('--namesakes')
const undoLinked = process.argv.includes('--undo-linked')
const linked = undoLinked || process.argv.includes('--linked')
const produce = linked || withdraw || namesakes || process.argv.includes('--produce')
assert.ok(exitSource ? librarySource && !namesakes : !withdraw || !(namesakes || librarySource), '逐级撤回使用候选建档')
assert.ok(!fileUses || !(produce || windowTrial), '文件用途样本独立执行')
assert.ok(!(produce && windowTrial), '请选择一种拍摄场景')
assert.match(
  process.env.CANVAS_BROWSER_DATABASE_URL ?? '',
  fileRace
    ? /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:33237\/jellyfish_check_s12b37_\d+$/
    : fileUndo
    ? /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:33218\/jellyfish_check_s12b18_\d+$/
    : journey || fileUses
    ? /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:274[01]1\/jellyfish_check_s10b74_\w+$/
    : undoLinked
    ? /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:24301\/jellyfish_check_s10b43_\w+$/
    : linked
    ? /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:24001\/jellyfish_check_s10b40_\w+$/
    : exitSource
    ? /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:21301\/jellyfish_check_s10b13_\w+$/
    : withdraw
    ? /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:21201\/jellyfish_check_s10b12_\w+$/
    : namesakes
    ? /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:21101\/jellyfish_check_s10b11_\w+$/
    : windowTrial
    ? /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:214[01]1\/jellyfish_check_s10b14_\w+$/
    : produce
    ? /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:204[01]1\/jellyfish_check_s10b04_\w+$/
    : /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s09b44_\w*$/,
)

const trace = process.argv.includes('--trace')
const movie = journey && process.env.TMPDIR + '/sample.mp4'
if (movie) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', ...(looks
  ? ['color=teal:s=128x128:r=10:d=3,format=rgb24', '-c:v', 'libx264rgb', '-crf', '0']
  : ['color=blue:s=128x128:r=10:d=5', '-c:v', 'libx264']), movie])
const port = fileRace ? 41237 : fileUndo ? 37418 : journey || fileUses ? (librarySource ? 27412 : 27402) : undoLinked ? 24302 : linked ? 24002 : exitSource ? 21302 : withdraw ? 21202 : namesakes ? 21102 : windowTrial ? (librarySource ? 21412 : 21402) : produce ? (librarySource ? 20412 : 20402) : librarySource ? 32445 : 32444
const lines = [
  '青年林渡向门右递出怀表。',
  '老年林渡拄着手杖接住怀表。',
  '林渡转身。',
  '阿青从20到21岁，换职业、换装、短暂受伤，更换演员。',
]
const raw = lines.join('\n')
const identities = [
  {
    unit: 1,
    excerpt: '青年林渡',
    name: '林渡',
    attributes: { kind: 'person' },
    reason: '同一人跨时相见',
    roles: [
      { name: '青年', scope: '穿越时', reason: '来自过去', unit: 1, excerpt: lines[0] },
      { name: '老年', scope: '迎接时', reason: '未来的自己', unit: 2, excerpt: lines[1], traits: ['手杖'] },
    ],
    role_questions: [{ unit: 3, excerpt: lines[2], reason: '转身者阶段不明' }],
  },
  { unit: 4, excerpt: '阿青', name: '阿青', attributes: { kind: 'person' }, reason: '连续经历' },
]
const assistantCasting = process.argv.includes('--assistant-casting')
assert.ok(!assistantCasting || journey, '助手核对须配合 --casting-journey')
const received = []
const provider = assistantCasting &&
  await (await import('./appearanceAssistant.browser-helpers.mjs')).startAssistant(async (messages, turn) => {
    if (looks && received.length >= 2) return (await import('./reviewLooks.mjs')).reply(messages, turn)
    received.push(JSON.stringify(messages))
    return messages.some(m => m.tool_call_id === 'skill')
      ? { role: 'assistant', content: '已核对窗右。' }
      : { role: 'assistant', tool_calls: [{ id: 'skill', index: 0, type: 'function',
          function: { name: 'load_canvas_skill', arguments: JSON.stringify({ skill_id: 'shot-staging' }) } }] }
  })
const {
  api,
  studio,
  origin,
  device: newDevice,
  output,
  cleanup,
} = await chapterDeliveryRuntime({
  prefix: 'joint44-',
  port,
  apiPort: fileUses || windowTrial || produce ? port + 1 : port + 100,
  env: {
    ...(provider && { CANVAS_BROWSER_ASSISTANT_PROVIDER: provider.url, CANVAS_DIRECT_CHECK: '1' }),
    ...(looks && { CANVAS_JOINT_HISTORY: '1', CANVAS_ASSISTANT_FRAME: '1' }),
    ...(fileUses && { CANVAS_BROWSER_PRIVATE_BUCKET: '1' }),
    ...(movie && { CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: movie }),
    PORTRAIT_BROWSER_FIXTURE: '1',
    CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    ...((windowTrial || produce) && { RECORD_IMAGE_DIGEST: '1', LOOK_ANGLE_FIXTURE: '1' }),
  },
}).catch(error => { if (provider) provider.close(); throw error })
const { device, tasks, log } = recordLookTrace(newDevice, output, trace)
let browserPage
async function run() {
  if (windowTrial && !journey) console.log('分析一次、候选一次出图或副本零次。初检共享两用不发。只换窗右，交付共享三处、新图一处。两次明确授权各一编辑，依序手势、表情。撤销只恢复交付，保留已拍运行，复拍两用共享。')
  if (undoLinked) console.log('撤销应恢复两镜人选和照片，保留另行绑定、历史及手改。重新采用后旧图失效只恢复独立摄影，禁止额外调用。')
  if (linked) console.log('准备分析与候选各一次，门左窗右共换人和图，漏选拒绝、失效项保留、独立拍法可改。交付不发图，分别授权两镜各一次编辑。')
  else if (exitSource) console.log('分析一次，导入和交付不发图。撤原项目权限后发项目副本，采用片段定妆照，换主图仍发原定妆照。撤当前项目权限、原件缺失及暂不可读都不新增任务，恢复原图、重选本镜各发一次，停止后只发文字。')
  else if (withdraw) console.log('分析一次、建档一次。保留青年林渡演员和原件，只发本次、片段、镜头、本场各一图，明确不用仅发文字，解除后先主图，再选同名套别的右侧默认，最后采用无默认图时唯一的演员形象。多解、无权、读取失败、预检和重读不增加任务。')
  else if (namesakes) console.log('分析与建档各一次，保留两身份共用青衣，交付与候选不制作。多解选门右白衣、唯一选门左青衣，各确认一次单图编辑，禁止混发、模型判名与重开重发。')
  else if (produce) console.log('准备分析一次，候选建档出图一次或副本零次。保留 gate 同镜门左青年递表、门右老年接表，按此顺序只发两张非主图，预检前后无调用，确认后一次编辑，重读不重发。')
  const page = await device({ viewport: { width: 1366, height: 768 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = (name) => page.getByRole('button', { name, exact: true })

  browserPage = page
  console.log(output)
  const project_id = 'canvas-project'
  const read = storyboardRequests(await device(), controls).send
  let imported, trial, actor, lib, callsBefore, tasksBefore, canvasUrl
  if (journey) {
    if (looks) console.log('只换窗右，图片一次，助手核准窗边双主体和翻窗单图各一次，选窗边，读首帧，单验及衔接各一次。仅改窗边手势，禁止重做或重验。')
    else console.log('保留两场七镜和旧选片，仅窗右换图。准备后图片一次、视频两次，撤销仅预检，不增任务。')
    const settings = api + '/api/v1/llm/model-settings'
    const { default_text_model_id } = await send(settings)
    const mode = { supported: true, ratios: ['16:9'], duration_by_resolution: { '720p': [5] } }
    const images = { ...mode, reference_kinds: ['image'], max_references: 2 }
    await send(api + '/api/v1/llm/models/story-video-model', {
      capability_profile: { video_modes: { text_to_video: mode } },
    }, 'PATCH')
    await send(api + '/api/v1/llm/models', {
      id: 'cast-video', name: 'viduq3', category: 'video', provider_id: 'story-video-provider',
      capability_profile: { video_modes: { subject_reference: images, reference_images: images } },
    })
    await send(settings, { default_text_model_id, default_video_model_id: 'story-video-model' }, 'PUT')
  }
  if (!librarySource) {
    const project = origin + '/projects/' + project_id
    await page.goto(project + '?tab=actors')
    await button('新建').first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click()
    const { submit } = appearanceSelection({ page, api, studio, send, button })
    const [photo] = await submit('青年短发，眉尾有痣', [])
    const received = await send(controls)
    assert.equal(received.media_calls.length, 1)
    await button('选用这张图片').click()
    await page.getByRole('textbox', { name: '演员姓名' }).fill('江涛')
    await page.getByRole('combobox', { name: '档案照视角' }).click()
    await page.locator('.ant-select-item-option').getByText('正面', { exact: true }).click()
    const creating = page.waitForResponse(
      (r) => r.url().endsWith('/entities/actor/image-source') && r.request().method() === 'POST',
    )
    await button('确认创建演员').click()
    const candidate = (await (await creating).json()).data
    const actors = studio + '/entities/actor'
    assert.equal((await read(actors + '/' + candidate.id + '/images')).items[0].file_id, photo.file)
    const create = (name, id = project_id) => send(actors, { id: crypto.randomUUID(), project_id: id, name })
    await assert.rejects(create(' 江涛 '), /409/)
    const twin = await create('江涛（2）')
    assert.notEqual(twin.id, candidate.id)

    actor = candidate
    console.log('candidate', actor.id, photo)
  } else {
    const project = await send(studio + '/projects', {
      id: crypto.randomUUID(),
      name: '项目甲',
      style: '真人都市',
    })
    const actors = studio + '/entities/actor'
    const local = await send(actors, {
      id: crypto.randomUUID(),
      name: '江涛',
      project_id: project.id,
      hair: '短发',
      age_appearance: '青年',
      supplementary_info: '左手',
      build: '高挑',
    })
    const image = async (actor) => (await read(actors + '/' + actor.id + '/images')).items.find((row) => row.file_id)
    const portrait = await device()
    await portrait.setContent('<body style="background:gold">Portrait</body>')
    if (exitSource) await portrait.setContent('<body style="margin:0"><svg width="180" height="100"><rect width="180" height="100" fill="gold"/><circle cx="90" cy="50" r="44" fill="linen"/><circle cx="72" cy="40" r="6"/><circle cx="108" cy="40" r="6"/><path d="M70 65 Q90 85 110 65" fill="none" stroke="black" stroke-width="4"/></svg></body>')
    const buffer = await portrait.screenshot({ clip: { x: 0, y: 0, width: 180, height: 100 } })
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button(local.name).click()
    const chooser = page.waitForEvent('filechooser')
    chooser.catch(() => {})
    await button('上传档案照').click()
    await (await chooser).setFiles({ name: 'portrait.png', mimeType: 'image/png', buffer })
    await page
      .getByRole('dialog')
      .filter({ has: button('确认加入档案') })
      .last()
      .getByText('正面', { exact: true })
      .click()
    const submit = async (label, suffix, method = 'POST') => {
      const pending = page.waitForResponse((r) => r.url().endsWith(suffix) && r.request().method() === method)
      await button(label).click()
      const result = await pending
      assert.ok(result.ok(), await result.text())
      return (await result.json()).data
    }
    await submit('确认加入档案', '/images')
    const originalRole = await send(studio + '/entities/character', {
      id: crypto.randomUUID(),
      project_id: project.id,
      name: '少年',
      default_actor_id: local.id,
    })
    const costume = await page.request.post(studio + '/entities/character/' + originalRole.id + '/looks', {
      multipart: {
        request_id: crypto.randomUUID(),
        name: '工装',
        view_angle: 'FRONT',
        file: { name: 'costume.png', mimeType: 'image/png', buffer },
      },
    })
    assert.ok(costume.ok(), await costume.text())
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: '进入资产库' }).click()
    await page.getByText('将复制 1 张档案照').waitFor()
    const library = await submit('确认入库', '/publish-to-library')
    const source = await image(library)
    const create = (name, id = project_id) => send(actors, { id: crypto.randomUUID(), project_id: id, name })
    const twin = await create('江涛')
    lib = async (role, target, plan) => {
      const first = { target, plan }
      const drawer = page.getByRole('dialog', { name: '从资产库导入', exact: true })
      const open = async () => {
        await button('方案选角').click()
        await button('从资产库导入演员').click({ timeout: 5000 })
        await button('选择江涛').click()
        await drawer.getByText(library.id, { exact: true }).waitFor()
      }
      await open()
      await drawer.getByText('将复制 1 张档案照').waitFor()
      await button('查看同名演员').click()
      await drawer.getByText(twin.id, { exact: true }).waitFor()
      const preview = drawer.getByAltText('来源图片 ' + source.id)
      await preview.evaluate((img) => img.decode())
      await preview.click()
      await page.locator('.ant-image-preview-img').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
      assert.deepEqual(await read(first.target), first.plan)
      const copyName = drawer.getByRole('textbox', { name: '副本名称', exact: true })
      assert.equal(await copyName.inputValue(), '江涛（2）')
      await drawer.getByRole('button', { name: '返回', exact: true }).click()
      await button('放弃修改并离开').click()
      await drawer.waitFor({ state: 'hidden' })
      await send(actors + '/' + twin.id, { name: '无关演员', expected_settings: { name: twin.name } }, 'PATCH')
      await open()
      await drawer.getByText('将复制 1 张档案照').waitFor()
      const one = await submit('仅导入', '/actor/image-source')
      await drawer.waitFor({ state: 'hidden' })
      assert.deepEqual(await read(target), plan)
      await open()
      await button('再次导入').click()
      await drawer.getByText('将复制 1 张档案照').waitFor()
      const savedPlan = () => page.waitForResponse((r) => r.request().method() === 'PUT' && r.url() === first.target)
      const verify = async (pending, actor) => {
        const receipt = (await (await pending).json()).data
        assert.deepEqual(receipt, {
          ...first.plan,
          revision: first.plan.revision + 1,
          plan_cast: { [role]: { id: actor.id, name: actor.name } },
        })
        assert.deepEqual(await read(first.target), receipt)
        first.plan = receipt
        console.log(JSON.stringify({ plan: receipt.id, revision: receipt.revision, cast: receipt.plan_cast }))
        await drawer.waitFor({ state: 'hidden' })
      }
      assert.equal(one.name, '江涛')
      await copyName.fill('江涛替身')
      const savedCast = savedPlan()
      const two = await submit('导入并选用', '/actor/image-source')
      await verify(savedCast, two)
      await open()
      const radio = (actor) => drawer.getByRole('radio', { name: '复用' + actor.name, exact: true })
      await radio(two).waitFor()
      assert.equal(await drawer.getByRole('radio').count(), 2)
      assert.ok(await button('选用项目演员').isDisabled())
      await radio(one).check()
      const reused = savedPlan()
      await button('选用项目演员').click()
      await verify(reused, one)
      const ids = new Set(),
        files = new Set()
      for (const actor of [local, library, one, two]) {
        const member = await image(actor)
        const fresh = await read(actors + '/' + actor.id)
        assert.equal(fresh.hair, '短发')
        if ([one, two].includes(actor)) {
          assert.equal(fresh.project_id, project_id)
          assert.equal(fresh.source_id, library.id)
        }
        assert.equal(member.view_angle, 'FRONT')
        ids.add(member.id)
        files.add(member.file_id)
        const file = studio + '/files/' + member.file_id
        const locations = (await read(file)).asset_locations
        assert.ok(
          locations.some((row) => row.asset_id === actor.id && row.image_id === member.id && row.project_id === actor.project_id),
          JSON.stringify(locations),
        )
        assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffer)
        console.log(
          JSON.stringify({
            actor: actor.id,
            project: actor.project_id,
            source: fresh.source_id,
            member: member.id,
            file: member.file_id,
          }),
        )
      }
      assert.equal(ids.size, 4)
      assert.equal((await read(actors + '/' + library.id)).source_id, local.id)
      assert.equal(files.size, 4)

      actor = one
      if (fileUses) imported = { project, original: await image(local), copy: await image(one) }
      if (exitSource) {
        await portrait.locator('rect').evaluate(rect => rect.setAttribute('fill', 'teal'))
        const costumeFace = await portrait.screenshot({ clip: { x: 0, y: 0, width: 180, height: 100 } })
        imported = { project, original: await image(local), copy: await image(one), buffer, costumeFace }
      }
    }
  }
  const replacement = crypto.randomUUID()
  if (linked) await send(studio + '/entities/actor', { id: replacement, project_id, name: '夏河' })
  for (const name of ['林雨', '阿武']) await send(studio + '/entities/actor', { id: crypto.randomUUID(), project_id, name })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('初判短章')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('分析设置').click()
  await button('仅全文身份').click({ timeout: 5000 })
  await button('自动身份 2').waitFor({ timeout: 12000 })
  const created = page.waitForResponse((r) => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await (await created).json()
  assert.ok(response.data, JSON.stringify(response))
  const chapter = response.data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.understanding.identity_reading.identities[0].source, 'automatic')
  const [lin, qing] = saved.understanding.identity_reading.identities
  const path = studio + '/chapters/' + chapter.id

  const person = (id, name, position, role = 0) => ({ id, name, position, identity_id: lin.id, role_id: lin.roles[role].id })
  const script = {
    objects: [],
    scenes: [
      {
        id: 'gate',
        participants: [person('young', '青年林渡', '门左'), person('old', '老年林渡', '门右', 1)],
        items: produce ? [
          { id: 'give', kind: 'action', text: lines.slice(0, 2).join(''), participant_ids: ['young', 'old'] },
        ] : [
          { id: 'give', kind: 'action', text: lines[0], participant_ids: ['young'] },
          { id: 'take', kind: 'action', text: lines[1], participant_ids: ['old'] },
        ],
      },
      {
        id: 'mirror',
        participants: [person('left', '递表者', '窗左'), namesakes ? { id: 'right', name: '接表者', position: '窗右', identity_id: qing.id } : person('right', '接表者', '窗右'),
          ...(linked ? [{ id: 'other', name: '青年林渡', position: '楼下', identity_id: qing.id }] : [])],
        items: [
          { id: 'pass', kind: 'action', text: '左边林渡递出怀表，右边林渡接住。', participant_ids: ['left', 'right'] },
          {
            id: 'say',
            kind: 'dialogue',
            participation: { left: { roles: ['speaker'] } },
            text: '收好。',
            participant_ids: ['left'],
          },
          { id: 'jump', kind: 'action', text: '林渡翻窗。', participant_ids: ['left'] },
          { id: 'land', kind: 'action', text: '落地。', participant_ids: ['left'] },
          {
            id: 'again',
            kind: 'dialogue',
            participation: { [linked ? 'other' : 'left']: { roles: ['speaker'] } },
            text: '别弄丢了。',
            participant_ids: [linked ? 'other' : 'left'],
          },
        ],
      },
    ],
  }
  if (fileUses) {
    const mirror = script.scenes.pop()
    script.scenes[0].participants.push(...mirror.participants)
    script.scenes[0].items.push(...mirror.items)
  }
  const adopted = await send(path, { structured_script: script }, 'PATCH')
  if (adopted.structured_script.identity_basis.status !== 'confirmed') {
    await send(
      path,
      { confirm_script_identities: adopted.structured_script.identity_basis.assignments.map((row) => row.key) },
      'PATCH',
    )
  }
  let choices, namesakePhoto
  const buffers = new Map()
  const prepare = async (name, colors, view_angle, id = crypto.randomUUID(), uncastPrimary = false) => {
    const roles = studio + '/entities/character'
    if (name !== '青衣') await send(roles, { id, name, project_id })
    const url = roles + '/' + id + '/looks'
    const images = []
    for (const color of colors) {
      const buffer = exitSource && color === 'purple' ? imported.costumeFace : execFileSync('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=' + color + ':s=96x64',
        '-frames:v',
        '1',
        '-f',
        'image2pipe',
        '-c:v',
        'png',
        'pipe:1',
      ])
      const response = await page.request.post(url + '/uploads', {
        multipart: { file: { name: color + '.png', mimeType: 'image/png', buffer } },
      })
      assert.ok(response.ok(), await response.text())
      buffers.set((await response.json()).data, buffer)
      images.push({
        upload_id: (await response.json()).data,
        view_angle,
        actual_actor_id: uncastPrimary && !images.length ? undefined : linked && color === 'purple' ? replacement : name === '青衣' ? actor?.id : undefined,
      })
    }
    const look = await send(url + '/confirm-uploads', { name, images, request_id: crypto.randomUUID() })
    if ((linked || withdraw) && name === '青衣' && !choices) choices = look.images
    if (fileUses && name === '翻窗替身') return { ...look.images.find(image => !image.is_primary), character_id: id }
    const member = uncastPrimary || (linked && name === '青衣') ? look.images.find(i => !i.is_primary && i.actual_actor?.id === actor.id) : look.images[1]
    if (linked && name === '白衣') namesakePhoto = look.images.find(i => i.id !== member.id)
    return { ...member, character_id: id }
  }
  const youngRole = crypto.randomUUID()
  await send(studio + '/entities/character', { id: youngRole, name: '青衣', project_id })
  let young

  const stunt = (journey || fileUses) && await prepare('翻窗替身', ['brown', 'yellow'], 'BACK')
  const old = await prepare('白衣', ['blue', 'white'], 'FRONT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id)
  await button('新建拍摄方案').click()
  let target
  const save = async (name) => {
    const pending = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
    await button(name).click()
    const result = await pending
    target = result.url()
    const receipt = await result.json()
    const reread = await read(target)
    appendFileSync(output + '/receipts.jsonl', JSON.stringify({ receipt, reread }) + '\n')
    assert.ok(result.ok(), JSON.stringify(receipt))
    assert.deepEqual(receipt.data, reread)
    return reread
  }
  await save('保存方案')
  page.setDefaultTimeout(fileRace || linked ? 18000 : 7000)
  const place = (label) => '.*· ' + (fileUses && ['递表者', '接表者'].includes(label) ? 3 : !produce && label === '老年林渡' ? 2 : 1) + ' · #. ' + label
  const open = (label) => button(new RegExp('选用定妆照' + place(label))).click()
  const dialog = page.getByRole('dialog', { name: /选用定妆照/ })
  const choose = async (label, role, angle, purpose, order, reuse) => {
    await button(new RegExp('选用制作角色' + place(label))).click()
    await page.getByRole('radio', { name: role }).check()
    await save('本场选用')
    if (label === '青年林渡') {
      if (lib) await lib(youngRole, target, await read(target))
      else {
        await button('方案选角').first().click()
        await page.getByRole('radio', { name: new RegExp(actor.id) }).check()
        await save('确认方案选角')
      }
      young = await prepare('青衣', ['red', 'green', 'orange', 'purple'], 'RIGHT', youngRole)
    }
    await open(label)
    if (linked) {
      const image = role === '青衣' ? young : old
      await dialog.locator('figure').filter({ has: page.locator('img[src*="' + image.file_id + '"]') }).getByRole('radio').check()
    } else await dialog.getByRole('radio', { name: angle }).check()
    await dialog.getByLabel('参考用途').fill(purpose)
    await dialog.getByLabel('参考顺序').fill(String(order))
    await dialog.getByLabel('带入方案形象').check()
    if (label === '老年林渡') await dialog.getByLabel('复用形象').selectOption('new')
    if (reuse) await dialog.getByLabel('复用形象').selectOption(reuse)
    else await dialog.getByLabel('共同描述', { exact: true }).fill(role)
    return save('保存到本次出镜')
  }
  const first = await choose('青年林渡', '青衣', /右侧.*#2/, '递表', 1)
  const shared = first.shared_looks[0].id
  const both = await choose('老年林渡', '白衣', /正面.*#2/, '接表', 2)
  assert.equal(both.shared_looks.length, 2)
  await choose('递表者', '青衣', /右侧.*#2/, '手势', 1, shared)
  const actorUrl = studio + '/entities/actor/' + actor.id
  const originalActor = provider && await read(actorUrl)
  const initial = await choose('接表者', '青衣', /右侧.*#2/, '接表动作', 1, namesakes ? undefined : shared)
  await open('接表者')
  await dialog.getByRole('radio', { checked: true }).waitFor()
  await dialog.getByLabel('参考用途').fill('表情')
  await dialog.getByLabel('参考顺序').fill('2')
  const right = await save('保存到本次出镜')
  const selected = right.production_objects.flatMap(o => o.uses).find(u => u.participant_id === 'right')
  assert.equal(selected.look_photo.purpose, '表情')
  assert.deepEqual(right.shared_looks, initial.shared_looks)

  if (linked) {
    await button(/选用制作角色.*· 5 · #3 青年林渡/).click()
    await page.getByRole('radio', { name: '白衣' }).check()
    await save('本场选用')
    await button(/选用定妆照.*· 5 · #3 青年林渡/).click()
    await dialog.locator('figure').filter({ has: page.locator('img[src*="' + namesakePhoto.file_id + '"]') }).getByRole('radio').check()
    await dialog.getByLabel('参考用途').fill('楼下对白')
    await dialog.getByLabel('参考顺序').fill('1')
    await save('保存到本次出镜')
  }

  {
    // 第六个位置是窗左翻窗。核对其余位置未继承动作替身。
    const pick = button('本场与动作选角').nth(5)
    await pick.click()
    await page.getByRole('radio', { name: /林雨/ }).check()
    await save('确认局部选角')
    await pick.click()
    await page.getByRole('radio', { name: '本次动作选角' }).check()
    await page.getByRole('radio', { name: /阿武/ }).check()
    const localPlan = await save('确认局部选角')
    console.log(
      'cast',
      JSON.stringify(
        localPlan.production_objects.flatMap((o) =>
          o.uses.map((u) => [u.item_id, u.participant_id, u.scene_cast, u.action_cast]),
        ),
      ),
    )
    for (const member of [young, old]) {
      const url = studio + '/entities/character/' + member.character_id + '/looks'
      const look = (await read(url))[0]
      console.log('look', JSON.stringify(look.images.map((i) => [i.id, i.file_id, i.is_primary, i.actual_actor])))
      const other = look.images.find((i) => i.id !== member.id)
      await selectImage(send, url + '/' + look.id, other.id, 'primary')
      assert.equal((await read(url))[0].images.find((i) => i.id === member.id).is_primary, false)
      const file = studio + '/files/' + member.file_id
      console.log('loc', JSON.stringify((await read(file)).plan_locations))
      assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffers.get(member.id))
    }
  }

  {
    for (const [id, names] of [
      ...(produce ? [['give', ['青年林渡 · 门左', '老年林渡 · 门右']]] : [
        ['give', ['青年林渡 · 门左']],
        ['take', ['老年林渡 · 门右']],
      ]),
      ['pass', ['递表者 · 窗左', '接表者 · 窗右']],
      ['say', ['递表者 · 窗左']],
      ['jump', ['递表者 · 窗左']],
      ['land', ['递表者 · 窗左']],
      ['again', [linked ? '青年林渡 · 楼下' : '递表者 · 窗左']],
    ]) {
      await button('手写一镜').click()
      await page.getByLabel('镜头剧本位置').selectOption(id)
      for (const [label, value] of Object.entries({
        创作意图: '拍' + id,
        画面: exitSource && id === 'give' ? '青年林渡门左递表，遮脸不揭示身份' : '同场递表' + id,
        声音: '环境声',
        拍法: '固定',
        预计秒数: '5',
      }))
        await page.getByLabel(label, { exact: true }).fill(value)
      for (const [i, name] of names.entries()) {
        await button('安排' + name).click()
        await page
          .getByLabel('动作', { exact: true })
          .nth(i)
          .fill((id === 'pass' || (produce && id === 'give')) ? (i ? '接表' : '递表') : id)
        await page
          .getByLabel('出入时段', { exact: true })
          .nth(i)
          .fill(i ? '2到5秒' : '0到4秒')
      }
      if (['say', 'again'].includes(id)) {
        await button('安排对白').click()
        await page.getByLabel('持续秒数', { exact: true }).fill('3')
      }
      if (withdraw && id === 'give') {
        await button('新增动作片段').first().click()
        await page.getByLabel('片段动作').fill('递表')
        await page.getByLabel('起始秒').fill('1')
        await page.getByLabel('结束秒').fill('3')
        for (const [name, member] of [['指定本镜图片', choices[2]], ['指定片段图片', choices[3]]]) {
          await button(name).first().click()
          const file = await read(studio + '/files/' + member.file_id)
          await button('选用 ' + file.name).click()
          await page.getByLabel('图片用途').last().fill(name)
        }
      }
      if (id === 'land') {
        await button('指定本镜图片').click()
        const file = await read(studio + '/files/' + young.file_id)
        console.log('local', file.name, young.file_id)
        await button('选用 ' + file.name).click()
        await page.getByLabel('图片用途').fill('落地手势')
      }
      if (id === 'jump') {
        await button('新增动作片段').click()
        await page.getByLabel('片段动作').fill('翻窗')
        await page.getByLabel('起始秒').fill('1')
        await page.getByLabel('结束秒').fill('3')
        await page.getByLabel('片段替身').fill('阿武')
        if (journey || fileUses) {
          await button('指定片段图片').click()
          await button('选用 ' + (await read(studio + '/files/' + stunt.file_id)).name).click()
          await page.getByLabel('图片用途').last().fill('翻窗背影')
        }
      }
      const result = await save('保存镜头')
      if ((produce && id === 'give') || ((windowTrial || linked) && id === 'pass')) {
        await button('图片与外部制作').last().click()
        await page.getByLabel('制作用途').selectOption('image')
        await page.getByLabel('制作要求').fill(id === 'pass' ? '窗左手势，窗右表情' : '青年递表，老年接表')
        await save('保存制作位置')
      }
      if (journey && ['pass', 'jump'].includes(id)) {
        await button('直配视频').last().click()
        await page.getByLabel('视频模式').selectOption('text_to_video')
        await page.getByLabel('生成秒数').fill('5')
        const video = await save('保存视频安排')
        console.log('video', JSON.stringify(video.video_positions))
      }
      console.log('shot', result.revision, JSON.stringify(result.shots.at(-1).staging))
    }
  }

  {
    for (const n of fileUses ? [1] : [1, 2]) await page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
    console.log('PREVIEW', (await page.getByRole('region', { name: '交付准备预览' }).innerText()).replaceAll('\n', ' | '))
  }

  {
    callsBefore = await send(controls)
    tasksBefore = await read(api + '/api/v1/film/tasks')
    await button('交付并打开新画布').waitFor()
    const pending = page.waitForResponse((r) => r.url().includes('/first-delivery?'))
    await button('交付并打开新画布').click()
    const resp = await pending
    console.log('delivery', resp.status(), await resp.text())
    const rec = (await resp.json()).data
    assert.deepEqual((await read(target)).first_delivery, rec)
    canvasUrl = studio + '/generation-canvases/' + rec.canvas_id + '?project_id=canvas-project'
    assert.equal(rec.omitted.length, 0)
    const cv = await read(canvasUrl)
    const rows = Object.values(cv.document.fixed_source.shot_basis).flatMap((b) => b.appearances ?? [])
    if (withdraw) {
      const { withdrawCasting } = await import('./withdrawCasting.mjs')
      return withdrawCasting({ imported, page, read, send, studio, controls, api, canvasUrl, target, cv, rec,
        callsBefore, tasksBefore, young, actor, buffers, choices, button, save, open, prepare,
        list: origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id })
    }
    const common = rows.filter((r) => r.casting?.photo?.file_id === young.file_id)
    assert.equal(common.length, 3)
    assert.ok(common.every((row) => row.casting.photo.look_image_id === young.id && row.casting.photo_actor_id === actor.id))
    const elder = rows.find((row) => row.participant_id === 'old')
    assert.equal(elder.casting.actor_id, null)
    assert.equal(elder.casting.angle, 'FRONT')
    assert.equal(elder.casting.photo.look_image_id, old.id)
    assert.equal(new Set(common.map((r) => r.card_id)).size, namesakes ? 2 : 1)
    assert.deepEqual(
      Object.fromEntries(
        common.map((r) => [r.participant_id, [r.casting.photo.purpose, r.casting.photo.order, r.casting.angle]]),
      ),
      { young: ['递表', 1, 'RIGHT'], left: ['手势', 1, 'RIGHT'], right: ['表情', 2, 'RIGHT'] },
    )
    await button('适应全部').waitFor()
    if (linked) {
      const { linkedCasting } = await import('./linkedCasting.mjs')
      return linkedCasting({ undoLinked, page, read, send, studio, controls, api, canvasUrl, target, cv, rec, button,
        callsBefore, tasksBefore, young, old, namesakePhoto, replacement, actor, buffers, photo: choices.find(i => i.actual_actor?.id === replacement),
        list: origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id })
    }
    if (produce) {
      const { produceCasting } = namesakes ? await import('./produceNamesakes.mjs') : await import('./produceCasting.mjs')
      return produceCasting({
        page, read, send, studio, controls, api, canvasUrl, target, cv, rec, librarySource,
        callsBefore, tasksBefore, young, old, actor, buffers,
        list: origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id,
      })
    }
  }

  {
    await button('适应全部').click()
    await page.waitForTimeout(400)
    await button('林渡-青衣').click()
    const title = page.getByLabel('卡片名称')
    await title.fill('门左青年')
    await title.press('Enter')
    await button('保存画布').click()
    await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
    console.log('renamed', (await read(canvasUrl)).document.display_titles)
    const list = origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id
    if (windowTrial) {
      const { windowShoot } = await import('./windowShoot.mjs')
      trial = windowShoot({ page, read, send, studio, canvasUrl, controls, api, list, young, buffers, callsBefore, librarySource, actor, target })
      await trial.preview()
    }
    await page.goto(list)
    await button('拍摄设计').click()
    // 在独立会话撤下从未用于方案的候选成员。
    const original = await read(target)
    const url = studio + '/entities/character/' + young.character_id + '/looks'
    const look = (await read(url))[0]
    const [replacement, third] = look.images.filter((i) => !i.is_primary && i.id !== young.id)
    if (fileUndo) {
      const after = await read(canvasUrl)
      await fileCastingUses({ read, device, studio, origin, current: original, after, young, old, stunt, right: replacement, buffers, phase: '首交' })
    }
    const radio = (image) =>
      dialog
        .locator('figure')
        .filter({ has: page.locator('img[src*="' + image.file_id + '"]') })
        .getByRole('radio')
    await open('接表者')
    await radio(third).check()
    await read(url + '/' + look.id + '/images/' + third.id, undefined, 'DELETE')
    const pending = page.waitForResponse((r) => r.url() === target && r.request().method() === 'PUT')
    await button('保存到本次出镜').click()
    assert.equal((await pending).status(), 409)
    await button('重新核实套内图片').click()
    await dialog.getByText(/所选成员已失效/).waitFor()
    assert.equal(await dialog.getByRole('radio', { checked: true }).count(), 0)
    assert.deepEqual(await read(target), original)
    await radio(replacement).check()
    const replace = () => save('保存到本次出镜')
    const compete = async () => {
      const { queuedWrites } = await import('./personLockRace.mjs')
      const files = await device()
      const path = studio + '/files/' + replacement.file_id
      const remove = () => files.request.delete(path + '?project_id=canvas-project')
      const before = await read(canvasUrl)
      const [changed, rejected] = librarySource
        ? (await queuedWrites('file', replacement.file_id, remove, replace)).reverse()
        : await queuedWrites('file', replacement.file_id, replace, remove)
      console.log('窗右竞争', librarySource ? '先删' : '先换', replacement.file_id, changed.revision, rejected.status())
      assert.equal(rejected.status(), 409)
      assert.deepEqual(await read(canvasUrl), before)
      await files.close()
      return changed
    }
    const changed = await (fileRace ? compete() : replace())
    if (fileUndo) {
      const after = await read(canvasUrl)
      await fileCastingUses({ read, device, studio, origin, current: await read(target), after, young, old, stunt, right: replacement, buffers, phase: '仅方案换图' })
    }
    console.log('change', changed.revision, JSON.stringify(changed.production_objects))
    assert.deepEqual(changed.shared_looks, original.shared_looks)
    if (provider) {
      await button('编辑摄影方向').first().click()
      await button('打开方案助手').click()
      await page.getByLabel('@专业与场次').selectOption('camera:mirror')
      const roles = page.getByLabel('@角色与造型')
      const option = roles.locator('option').filter({ hasText: /接表者.*right.*pass/ })
      await roles.selectOption(await option.getAttribute('value'))
      await page.getByLabel('读取本次造型详情').check()
      await page.getByLabel('给方案助手发消息').fill('核对接表动作的图和顺序')
      await button('发送消息').click()
      await page.getByText('已核对窗右。').waitFor({ timeout: 30000 })
      assert.equal(received.length, 2)
      for (const message of received) {
        assert.ok(message.includes(replacement.id))
        assert.ok(!message.includes(young.id) && !message.includes(third.id))
        assert.match(message, /表情/)
        assert.match(message, /顺序.{1,8}2/)
      }
      assert.deepEqual(await read(target), changed)
      assert.deepEqual(await read(actorUrl), originalActor)
      await button('收起方案助手').click()
    }
  }

  {
    await button('查看设计差异').click()
    await page.getByRole('checkbox', { name: '一起采用配套声画' }).waitFor()
    const after = await send(controls)
    for (const key of ['analysis_calls', 'direction_calls', 'media_calls', 'calls'])
      console.log(key, callsBefore[key]?.length, after[key]?.length)
    console.log('runtime', (await read(canvasUrl.replace('?', '/runtime?'))).runs)
    assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasksBefore)
    console.log('task same')
  }
  {
    const before = await read(canvasUrl)
    const checkbox = page.getByRole('checkbox', { name: '一起采用配套声画' })
    assert.equal(await checkbox.count(), 1)
    await checkbox.check()
    const wait = page.waitForResponse((r) => r.url().includes('/apply-design?'))
    await button('更新画布').click()
    const response = await wait
    console.log('apply', response.status(), await response.text())
    assert.ok(response.ok())
    const after = await read(canvasUrl)
    const current = await read(target)
    const rows = (cv) => Object.values(cv.document.fixed_source.shot_basis).flatMap((b) => b.appearances ?? [])
    console.log('rows', JSON.stringify(rows(after)))
    const check = async (cv) => {
      const data = rows(cv)
      for (const id of ['young', 'old', 'left', 'right']) {
        const a = data.find((row) => row.participant_id === id && row.casting?.photo)
        const photo = a.casting.photo
        assert.equal(a.reference_file_id, photo.file_id)
        const file = studio + '/files/' + photo.file_id
        const refs = await read(file)
        console.log('file', id, photo.file_id, refs.plan_locations.length, refs.canvas_locations.length)
        assert.equal(refs.canvas_locations.length, photo.file_id === young.file_id ? 3 : 1)
        assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffers.get(photo.look_image_id))
      }
      assert.deepEqual(
        Object.fromEntries(
          data.filter((row) => row.participant_id === 'left').map((row) => [row.item_id, row.casting.actor_name]),
        ),
        { pass: '林雨', say: '林雨', jump: '阿武', land: '林雨', again: '林雨' },
      )
      assert.ok(
        data.filter((row) => ['young', 'right'].includes(row.participant_id)).every((row) => row.casting.actor_id === actor.id),
      )
    }
    assert.equal(after.revision, before.revision + 1)
    const affected = rows(after).find((a) => a.participant_id === 'right')
    assert.equal(
      affected.casting.photo.file_id,
      current.production_objects.flatMap((o) => o.uses).find((u) => u.participant_id === 'right').look_photo.file_id,
    )
    assert.notEqual(affected.casting.photo.file_id, young.file_id)
    assert.deepEqual(
      rows(before).filter((a) => a.participant_id !== 'right'),
      rows(after).filter((a) => a.participant_id !== 'right'),
    )
    assert.deepEqual(before.document.display_titles, after.document.display_titles)
    assert.deepEqual(before.document.cards, after.document.cards)
    await check(after)
    if (fileUses) {
      await fileCastingUses({ read, device, studio, origin, current, after, young, old, stunt, right: affected.casting.photo, buffers })
    }
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id)
    await page.getByRole('link', { name: current.name, exact: true }).click()
    await button('门左青年').waitFor()
    assert.deepEqual(await read(canvasUrl), after)
    assert.deepEqual(await read(target), current)
    if (fileUses && imported) {
      await send(controls, { subject: ['default', 'reader'], denied_projects: [imported.project.id] })
      const source = studio + '/files/' + imported.original.file_id
      assert.equal((await page.request.get(source)).status(), 404)
      const copy = await read(studio + '/files/' + imported.copy.file_id)
      assert.ok(!JSON.stringify(copy).includes(imported.project.id))
      assert.ok(!JSON.stringify(copy).includes(imported.original.file_id))
      await send(controls, { subject: ['default', 'admin'] })
    }
    const calls = await send(controls)
    for (const key of ['analysis_calls', 'direction_calls', 'media_calls', 'calls'])
      assert.deepEqual(callsBefore[key], calls[key])
    assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasksBefore)
    assert.deepEqual((await read(canvasUrl.replace('?', '/runtime?'))).runs, [])

    const landing = Object.values(after.document.fixed_source.shot_basis).find((b) => b.shot.item_ids.includes('land'))
    assert.equal(landing.shot.staging.players[0].reference.file_id, young.file_id)
    assert.equal(landing.shot.staging.players[0].reference.purpose, '落地手势')
    const imageRun = trial && await trial.shoot(affected.casting.photo)
    let verify
    if (journey) {
      const { castingVideos } = await import('./castingVideos.mjs')
      verify = await castingVideos({ looks, page, read, send, studio, controls, api, canvasUrl, young, buffers, stunt, movie, imageRun,
        right: affected.casting.photo, list: origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id })
    }
    if (looks) return
    let late
    if (fileUndo) {
      late = { id: crypto.randomUUID(), type: 'content.image', type_version: 1, uploading: false, file_id: affected.casting.photo.file_id }
      const document = structuredClone(after.document)
      document.cards.push(late)
      await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: after.revision, document }, 'PUT')
      const saved = await read(canvasUrl)
      assert.deepEqual(saved.document.cards, document.cards)
      assert.deepEqual(await read(target), current)
      await fileCastingUses({ read, device, studio, origin, current, after: saved, young, old, stunt, right: affected.casting.photo, buffers, phase: '新增引用', late })
    }
    const undo = new URL(response.url().replace('/apply-design?', '/undo-delivery?'))
    undo.searchParams.set('canvas_id', after.id)
    undo.searchParams.set('canvas_revision', (await read(canvasUrl)).revision)
    undo.searchParams.set('delivery_revision', after.revision)
    const receipt = await send(undo.href, {})
    if (trial) console.log('撤销', JSON.stringify(receipt))
    assert.deepEqual(receipt.skipped ?? [], [])
    const restored = await read(canvasUrl)
    assert.deepEqual(rows(restored), rows(before))
    if (verify) await trial.preview(await verify(restored, before))
    else assert.deepEqual(restored.document.cards, late ? [...before.document.cards, late] : before.document.cards)
    if (late) {
      assert.deepEqual(await read(target), current)
      await fileCastingUses({ read, device, studio, origin, current, after: restored, young, old, stunt, right: affected.casting.photo, buffers, phase: '撤销', late })
      if (fileRace) {
        const { raceShotImage } = await import('./raceSelections.mjs')
        await raceShotImage({ page, device, studio, target, read, current, restored, canvasUrl,
          edit_token: response.request().postDataJSON().edit_token, buffer: buffers.get(young.look_image_id ?? young.id) })
      }
      const final = await send(controls)
      for (const key of ['analysis_calls', 'direction_calls', 'media_calls', 'calls'])
        assert.deepEqual(final[key], callsBefore[key])
      assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasksBefore)
    } else assert.deepEqual((await read(studio + '/files/' + affected.casting.photo.file_id)).canvas_locations, [])
    if (trial && !journey) await trial.retake()
    console.log('pass', current.id, current.revision, after.id, after.revision)
  }
}
try {
  await run()
} catch (error) {
  log(['exception', error.stack])
  console.log(await browserPage?.locator('body').innerText())
  throw error
} finally {
  await Promise.all(tasks)
  try {
    writeFileSync(output + '/controls.json', await (await fetch(api + '/test/runtime-controls')).text())
  } finally {
    if (provider) provider.close()
    await cleanup()
  }
}
