import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { browserOutput, chapterDeliveryRuntime } from './browser-runtime.mjs'

const fixture = await browserOutput('jellyfish-sample-fresh-') + '/sample.mp4'
const { output, api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-sample-fresh-', port: 5546, apiPort: 9546,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture,
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const render = (path, color) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=' + color + ':s=160x90:d=0.5', '-frames:v', '1', path])
  render(fixture, 'red')
  render(output + '/media/costume.png', 'blue')
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), String(response.status()))
    const body = await response.json()
    return url === controls ? body : body.data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const query = '?project_id=canvas-project'
  const { text: raw, spans } = JSON.parse(readFileSync(process.env.CANVAS_TEST_SAMPLE, 'utf8'))
  const parts = spans.map(({ start, end }) => [...raw].slice(start, end).join(''))
  const note = parts.pop()
  const explanation = note.split('。').find(line => line.includes('终端')).trim()
  assert.equal(parts.length, 5)
  const llm = api + '/api/v1/llm/model-settings'
  await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
    default_video_model_id: 'story-video-model' }, 'PUT')
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '分镜规划', index: 0, raw_text: raw })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '生成分镜' }).click()
  await page.getByLabel('画布名称').fill('同一草稿交付')
  await page.getByLabel('画布名称').press('Enter')
  await page.getByText('已保存', { exact: true }).waitFor()
  const id = new URL(page.url()).searchParams.get('draft')
  const configure = new URL(page.url())
  configure.searchParams.set('step', 'configure')
  page.setDefaultTimeout(30000)
  assert.ok(id)
  const path = chapters + '/planning/storyboard-drafts/' + id
  const read = () => send(path + query)
  const cross = path + '/cross-scene-objects' + query
  const until = async predicate => {
    for (let i = 0; i < 90; i++) {
      if (await predicate()) return
      await delay(150)
    }
    assert.fail('未等到预期状态')
  }
  await send(controls, {
    sample_division: {
      scenes: parts.map((excerpt, i) => ({ title: '样本' + i, purpose: '叙事场次', excerpt })),
      source_notes: [{ category: 'continuity', excerpt: note }],
      shooting_notes: [{ text: explanation, source_numbers: [1], scene_numbers: [1], kind: 'explicit' }],
    },
    organization_sources: Object.fromEntries(parts.map(text => [text.trim(), [{
      name: '林渡', kind: 'character', description: '主人公', excerpt: text.slice(text.indexOf('林渡'), text.indexOf('林渡') + 22).trim(),
    }]])),
    storyboard_release: 100,
  })
  await button('智能划分').click()
  await button('放弃候选').waitFor({ timeout: 9000 })
  await button('确认划分').click()
  await button('查看场次 · 样本0').waitFor()
  const draft = await read()
  assert.equal(draft.scenes.length, 5)
  assert.equal(draft.shooting_notes[0].text, explanation)
  await button('批量提取对象').click()
  await button('提取所选（5 场）').click()
  await until(async () => (await send(controls)).organization_calls?.length > 0)
  const normalize = rows => rows.map(text => text.trim()).sort()
  assert.deepEqual(normalize((await send(controls)).note_objects.map(row => row.script_text)), normalize(parts))
  await until(async () => new Set((await send(cross)).items.map(row => row.story_id ?? row.candidate.id)).size === 1)
  await page.reload()
  await button('全场对象管理').click()
  await button('确认本组').press('Enter')
  await until(async () => Object.values((await read()).contexts).filter(row => row.objects.length === 1).length === 5)
  const initial = await read()
  const { items } = await send(cross)
  assert.equal(items.length, 5)
  await send(cross, { revision: initial.revision, expected_impact: initial.object_impact,
    decisions: Object.fromEntries(items.map(({ candidate, task_id, story_id }) => [candidate.id, {
      task_id, story_id, asset_id: 'object-browser-character', image_file_id: 'object-browser-image', reference_changed: true,
    }])) })
  await page.goto(configure.href)
  await button('查看场次 · 样本0').click()
  await button('生成本场分镜').click()
  const progress = page.getByRole('navigation', { name: '场次进度' })
  await progress.getByRole('button').filter({ hasText: '样本0' }).getByText('已完成').waitFor()
  await button('分镜配置').click()
  await button('生成剩余分镜（4 场）').click()
  await button('创建画布').waitFor()
  const canvasId = (await read()).canvas_id
  const before = await send(controls)
  assert.deepEqual(before.media_calls, [])
  assert.equal(before.group_designs.length, 5)
  assert.equal(before.group_designs[0].shooting_notes[0].text, explanation)
  await button('创建画布').click()
  await page.waitForURL('**/canvases/' + canvasId)
  await page.reload()
  await button('对象参考').waitFor()
  const runUrl = path => studio + '/generation-canvases/' + canvasId + path + query
  const { document } = await send(runUrl(''))
  const after = await send(controls)
  assert.equal(after.model_invocations, before.model_invocations)
  assert.deepEqual(after.media_calls, [])
  assert.equal(document.storyboard.shots.length, 15)
  assert.equal(document.storyboard.scenes[0].shooting_notes[0].text, explanation)
  const image = 'data:image/png;base64,' + readFileSync(output + '/media/asset.png', 'base64')
  const images = { 'object-browser-image': image }
  const history = new Map()
  const submit = async (model, expected) => {
    const index = history.size
    const checked = await send(runUrl('/precheck'), { card_id: model.id })
    assert.ok(checked.can_run, JSON.stringify(checked.diagnostics))
    const { subjects } = checked.input.video_media
    assert.deepEqual(subjects.flatMap(group => group.media.map(item => item.file_id)), expected)
    const result = await send(runUrl('/runs'), { preview_token: checked.preview_token, request_id: crypto.randomUUID() })
    for (let i = 0; i < 100; i++) {
      const run = (await send(runUrl('/runtime'))).runs.find(row => row.id === result.run_id)
      if (run.lifecycle === 'finished') {
        assert.equal(run.nodes[0].status, 'succeeded', JSON.stringify(run.nodes[0]).slice(-850))
        assert.equal(run.nodes[0].card_id, model.id)
        history.set(result.run_id, run.nodes[0].basis)
        break
      }
      await delay(150)
    }
    assert.ok(history.has(result.run_id), 'video did not finish')
    const { media_calls } = await send(controls)
    assert.equal(media_calls.length, index + 1)
    const { body } = media_calls[index]
    assert.ok(body.prompt.startsWith(model.prompt.segments[0].text))
    assert.deepEqual(body.subjects, subjects.map(({ name, media }) => ({
      name, images: media.map(item => images[item.file_id]),
    })))
  }
  for (const index of [0, 4]) {
    const segment = document.storyboard.shots[index].segments[0]
    await submit(document.cards.find(row => row.id === segment.model_card_id), ['object-browser-image'])
  }
} finally {
  await cleanup()
}
