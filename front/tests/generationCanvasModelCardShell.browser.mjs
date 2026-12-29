import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-generation-canvas-images-')
const api = 'http://127.0.0.1:8610', base = `${api}/api/v1/studio/generation-canvases`
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_images_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache', CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_PORT: '8610' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, page
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let attempt = 0; attempt < 80; attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    try { if ((await fetch(base)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready, 'isolated backend ready')
  writeFileSync(join(output, 'openapi.json'), JSON.stringify(await (await fetch(`${api}/openapi.json`)).json()))
  const port = Number(process.env.JELLYFISH_MODEL_SHELL_TEST_PORT || 4610)
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } })
  page = await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('console', message => { if (message.type() === 'error') console.log('BROWSER ERROR', message.text()) })
  page.on('pageerror', error => console.log('PAGE ERROR', error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const request = async (path, body) => {
    const response = await fetch(api + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)
    assert.ok(response.ok, await response.clone().text()); return (await response.json()).data
  }
  const defaults = await fetch(api+'/api/v1/llm/model-settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({default_text_model_id:null,default_image_model_id:null,default_video_model_id:null})})
  assert.ok(defaults.ok,await defaults.text())
  const canvas = await request('/api/v1/studio/generation-canvases', { name: '模型卡固定尺寸与底部状态' })
  const ids = ['short', 'long', 'empty', 'image', 'video']
  const positions = Object.fromEntries([...ids, 'content'].map((id, index) => [id, { x: 120 + index % 3 * 400, y: 200 + Math.floor(index / 3) * 500 }]))
  const contentCards = [
    {id:'content',type:'content.text',text:'长文本摘要。'.repeat(500)},
    {id:'description',type:'content.costume',object_id:'costume',name:'服装',text:'长描述。'.repeat(500)},
    {id:'basis',type:'content.basis',text:'长原文。'.repeat(500)},
  ]
  Object.assign(positions,{description:{x:1500,y:200},basis:{x:1500,y:450}})
  const sizes = { description:{width:440,height:204}, basis:{width:480,height:250}, short: {width:360,height:424}, long:{width:420,height:380}, empty:{width:300,height:160}, image:{width:300,height:251}, video:{width:450,height:500}, content:{width:360,height:180} }
  const layoutKey = `jellyfish:generation-layout::${canvas.id}:view:canvas`
  const transform = {x:0,y:0,scale:1}
  const upload = async (name, data, type) => {
    const form = new FormData(); form.append('file',new Blob([data],{type}),name); form.append('project_id','canvas-project'); form.append('usage_kind','generation_upload')
    const response = await fetch(api+'/api/v1/studio/files/upload',{method:'POST',body:form}); assert.ok(response.ok,await response.clone().text()); return (await response.json()).data.id
  }
  const imageId = await upload('reference.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'),'image/png')
  const videoPath = join(output,'clip.mp4')
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=gray:s=320x180:d=4','-f','lavfi','-i','sine=frequency=440:duration=4','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',videoPath])
  const videoId = await upload('clip.mp4',readFileSync(videoPath),'video/mp4')
  const voicePath = join(output, 'voice.wav')
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', voicePath])
  const voiceId = await upload('voice.wav', readFileSync(voicePath), 'audio/wav')
  const nextVoiceId = await upload('next-voice.wav', readFileSync(voicePath), 'audio/wav')
  const nextVideoId = await upload('next-clip.mp4', readFileSync(videoPath), 'video/mp4')
  contentCards.push({ id: 'voice', type: 'content.audio', file_id: voiceId }, { id: 'clip', type: 'content.video', file_id: videoId })
  Object.assign(positions, { voice: { x: 1550, y: 700 }, clip: { x: 1550, y: 960 } })
  positions['first-video'] = { x: 1950, y: 700 }
  Object.assign(sizes, { voice: { width: 300, height: 251 }, clip: { width: 300, height: 251 } })
  const seeded = await fetch(`${base}/${canvas.id}`, {method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:'seed',expected_revision:0,document:{...canvas.document,cards:[
    ...ids.map(id=>({id,type:`model.${['image','video'].includes(id)?id:'text'}`,...(['long','image','video'].includes(id)?{show_result_cards:true}:{})})), { id: 'first-video', type: 'model.video', config: { ratio: '16:9' } }, ...contentCards
  ],edges:[{id:'caption',source_card:'short',source_port:'text',target_card:'image',target_port:'text'}],input_order:{image:{text:['caption']}}}})})
  assert.ok(seeded.ok,await seeded.text())
  const out = (id,position,modality,extra) => ({source:{canvas_id:canvas.id,card_id:id,port_id:modality,position},modality,available:true,basis_current:true,...extra})
  let scenario = 'succeeded', streamedOutputs, streamFixtures = false
  await page.route(/\/events(?:\?|$)/, async route => {
    if (!streamFixtures) return route.continue()
    const cursor = Number(new URL(route.request().url()).searchParams.get('cursor') || 0)
    const event = streamedOutputs && streamedOutputs.cursor > cursor
      ? { version: 1, canvas_id: canvas.id, type: 'run.finished', cursor: streamedOutputs.cursor,
          payload: { run_id: 'run', current_outputs: streamedOutputs.outputs } }
      : undefined
    await route.fulfill({ contentType: 'text/event-stream', body: event ? `data: ${JSON.stringify(event)}\n\n` : ': waiting\n\n' })
  })
  let scenarioOutputs
  await page.route('**/runtime?project_id=*', async route => {
    const outputs = scenario === 'empty' ? {} : {short:[out('short',0,'text',{text:'一行短文本'})], long:[out('long',0,'text',{text:'很长的生成内容。'.repeat(1000)})], image:[out('image',0,'image',{file_id:imageId}),out('image',1,'image',{file_id:imageId})],video:[out('video',0,'video',{file_id:videoId}),out('video',1,'audio',{file_id:voiceId})]}
    if (scenario === 'succeeded') outputs.video[0].result_set_id = 'recovered-video'
    scenarioOutputs = outputs
    const nodes = scenario === 'empty' ? [] : [...ids.filter(id=>id!=='empty'), 'first-video'].map(id=>({id:'node-'+id,run_id:'run',card_id:id,task_id:null,status:scenario,stage:scenario==='running'?'generating':'finished',progress:scenario==='running'?30:100,text:scenario==='running'&&id!=='first-video'?'正在生成'.repeat(500):'',basis:id==='first-video'?{model:{params:{ratio:'16:9'}}}:{},outputs:outputs[id]||[],result_set_id:id==='video' && scenario==='succeeded'?'recovered-video':null,current_output_updated:scenario==='succeeded' && id!=='video',error_code:scenario==='failed'?'fixture_failure':null,error_message:scenario==='failed'?'生成失败，保留上次结果':null}))
    await route.fulfill({json:{code:200,message:'success',data:{cursor:0,runs:nodes.length?[{id:'run',canvas_id:canvas.id,lifecycle:scenario==='running'?'active':'finished',nodes}]:[],current_outputs:outputs},meta:null}})
  })
  await page.addInitScript(({layoutKey,positions,sizes,transform})=>{
    if(!sessionStorage.getItem('model-shell-seeded')){localStorage.setItem(layoutKey,JSON.stringify({schema:1,positions,sizes,transform,manuallyPlaced:['short','video']}));sessionStorage.setItem('model-shell-seeded','1')}
    const captureFirstFrame=()=>{
      const card=document.querySelector('[data-card-id="short"]')
      if(card?.checkVisibility()) window.firstTextModelHeight=card.offsetHeight
      else requestAnimationFrame(captureFirstFrame)
    }
    requestAnimationFrame(captureFirstFrame)
  },{layoutKey,positions,sizes,transform})
  const url=`http://127.0.0.1:${port}/canvases/${canvas.id}`
  const waitForCardHeight = (id, height) => page.waitForFunction(({ id, height }) =>
    document.querySelector(`[data-card-id="${id}"]`)?.offsetHeight === height, { id, height })
  const checkGeometry = async (scale=1) => {
    const modelHeights = {short:304,long:304,empty:304,image:scenario==='empty'?178:424,video:scenario==='empty'?178:267}
    for (const [id, height] of Object.entries({ ...modelHeights, clip: 234, 'first-video': 267 })) await waitForCardHeight(id, height)
    for (const id of ids) {
      const card = page.locator(`[data-card-id="${id}"]`), body = card.locator(':scope > .generation-card-body'), footer=card.locator('.generation-card-footer')
      const outer=await card.boundingBox(), b=await body.boundingBox(),f=await footer.boundingBox()
      assert.ok(Math.abs(b.width-360*scale)<1,`${id}: shared model card width`)
      assert.ok(Math.abs(outer.height-modelHeights[id]*scale)<1,`${id}: fixed outer height including title, saw ${outer.height}`)
      assert.ok(Math.abs(b.y+b.height-f.y-f.height-scale)<1,`${id}: footer is anchored above the bottom border`)
      const font = await card.locator('header strong').evaluate(e=>parseFloat(getComputedStyle(e).fontSize))
      const statusFont = await footer.evaluate(e=>parseFloat(getComputedStyle(e).fontSize))
      assert.ok(font*scale>=11.99,`${id}: title remains readable when zoomed out`)
      assert.ok(statusFont*scale>=10.99,`${id}: status remains readable when zoomed out`)
      assert.equal(await card.evaluate(e=>e.style.left),positions[id].x+'px');assert.equal(await card.evaluate(e=>e.style.top),positions[id].y+'px')
    }
    const endpoints=await page.locator('[data-generation-edge-id="caption"] .canvas-edge-line').evaluate(path=>
      [['short',0],['image',path.getTotalLength()]].map(([id,length])=>{
        const point=path.getPointAtLength(length).matrixTransform(path.getScreenCTM())
        const card=document.querySelector(`[data-card-id="${id}"]`).getBoundingClientRect()
        return {id,x:point.x,y:point.y,left:card.left,right:card.right,middle:card.top+card.height/2}
      }))
    for(const endpoint of endpoints) {
      assert.ok(Math.min(Math.abs(endpoint.x-endpoint.left),Math.abs(endpoint.x-endpoint.right))<1,`${endpoint.id}: edge touches the card side`)
      assert.ok(Math.abs(endpoint.y-endpoint.middle)<1,`${endpoint.id}: edge follows the card center`)
    }
    const key = `jellyfish:canvas:v1:owner:default:admin::${canvas.id}:layout:view:canvas`
    assert.equal(await page.evaluate(k => localStorage.getItem(k), layoutKey), null)
    const draft = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), key)
    assert.equal(draft.draftVersion, 1)
    assert.equal(draft.draftKey, key)
    const layout = draft.value
    for (const [id, point] of Object.entries(positions)) assert.deepEqual(layout.positions[id],point)
    for (const [id, expected] of [['content',{width:400,height:172}],['description',{width:400,height:172}],['basis',{width:400,height:172}],['voice',{width:300,height:172}],['clip',{width:300,height:234}]]) {
      assert.deepEqual(layout.sizes[id],expected)
      assert.deepEqual(await page.locator(`[data-card-id="${id}"]`).evaluate(card=>({width:card.offsetWidth,height:card.offsetHeight})),expected)
    }
    assert.deepEqual(layout.manuallyPlaced,['short','video'])
    for(const id of ids) assert.deepEqual(layout.sizes[id],{width:360,height:modelHeights[id]})
  }
  for (scenario of ['running','succeeded','empty','failed','cancelled']) {
    await page.goto(url);await page.locator('[data-card-id="video"] .generation-card-footer').waitFor()
    if(scenario!=='empty')await page.locator('[data-card-id="short"]').getByText(scenario==='succeeded'?'已完成':scenario==='running'?'运行中':scenario==='failed'?'失败 · 未完成':'已取消 · 未完成',{exact:true}).waitFor()
    if(scenario!=='empty') assert.equal(await page.locator('[data-card-id="image"] .generation-image-result > img').evaluate(e=>getComputedStyle(e).objectFit),'contain','generated image remains fully visible')
    const videoPreview = page.locator('[data-card-id="video"]').getByRole('region', { name: '模型输出预览' })
    const firstVideo = page.locator('[data-card-id="first-video"]').getByRole('region', { name: '模型输出预览' })
    if (scenario === 'empty') await firstVideo.getByText('尚未生成', { exact: true }).waitFor()
    if (scenario === 'running') {
      await firstVideo.getByRole('status').filter({ hasText: '生成中 · 30%' }).waitFor()
      assert.equal(await firstVideo.getByText('尚未生成', { exact: true }).count(), 0)
      await videoPreview.getByRole('status').filter({ hasText: '正在重新生成 · 生成中 · 30%' }).waitFor()
    }
    if (['running', 'failed', 'cancelled'].includes(scenario)) {
      assert.ok((await videoPreview.getByLabel('视频预览', { exact: true }).getAttribute('src')).includes(videoId))
    }
    await checkGeometry()
    if(scenario==='succeeded') {
      assert.equal(await page.locator('[data-card-id="video"]').getByText('本次结果仅入历史', {exact:true}).count(), 0)
      await page.waitForFunction(()=>window.firstTextModelHeight!==undefined)
      assert.equal(await page.evaluate(()=>window.firstTextModelHeight),304,'a legacy 424px cache does not appear in the first visible frame')
    }
    const preview=page.locator('[data-card-id="long"]').getByRole('region',{name:'模型输出预览'})
    if(scenario==='empty') await preview.getByText('尚未生成',{exact:true}).waitFor()
    else {
      const official=preview.getByText(/^很长的生成内容。/)
      const textBox=await official.boundingBox(), previewBox=await preview.boundingBox()
      const line=await official.evaluate(node=>parseFloat(getComputedStyle(node).lineHeight))
      assert.ok(Math.abs(textBox.height-4*line)<1,'four lines of retained or formal text remain readable')
      assert.ok(textBox.y+textBox.height<=previewBox.y+previewBox.height+1,'formal text is contained in the preview')
      if(scenario==='running') {
        const temporary=preview.getByRole('region',{name:'临时生成预览'})
        await temporary.getByText('临时生成内容 · 未成为正式输出',{exact:true}).waitFor()
        const temporaryTextBox=await temporary.getByText(/^正在生成/).boundingBox()
        assert.ok(Math.abs(temporaryTextBox.height-4*line)<1,'four lines of temporary text remain readable')
        const temporaryBox=await temporary.boundingBox()
        const overrun=temporaryBox.y+temporaryBox.height+12-previewBox.y-previewBox.height
        assert.ok(overrun<=1,`temporary explanation and summary fit alongside the retained result, overflow ${overrun}px`)
      }
    }
    if(scenario==='succeeded') {
      const imageCard=page.locator('[data-card-id="image"]');await imageCard.getByRole('button',{name:'预览下一张图片',exact:true}).click();await imageCard.getByText('2 / 2',{exact:true}).waitFor()
      await imageCard.getByRole('button',{name:'打开完整图片',exact:true}).click();await page.getByRole('dialog',{name:'图片预览',exact:true}).getByRole('button',{name:/^(Close|关闭)$/}).click();await page.getByRole('dialog',{name:'图片预览',exact:true}).waitFor({state:'hidden'})
      const video=page.locator('[data-card-id="video"] video');await video.evaluate(e=>{e.muted=true;return e.play()});assert.equal(await video.evaluate(e=>e.paused),false);await video.evaluate(e=>e.pause())
    }
    await page.screenshot({path:join(output,`model-cards-${scenario}.png`),fullPage:true})
    if(scenario==='failed') {
      const explanation=page.locator('[data-card-id="short"]').getByRole('button',{name:'查看状态说明',exact:true})
      const button=await explanation.boundingBox(),footer=await page.locator('[data-card-id="short"] .generation-card-footer').boundingBox()
      assert.ok(button.y>=footer.y && button.y+button.height<=footer.y+footer.height,'status explanation button is fully visible')
      await explanation.click();await page.getByText('生成失败，保留上次结果',{exact:true}).waitFor()
    }
  }
  // Cached zoom survives reload and the fixed logical dimensions scale with the canvas.
  await page.getByRole('button',{name:'缩小',exact:true}).click();await page.reload();await page.locator('[data-card-id="video"] .generation-card-footer').waitFor();await checkGeometry(.9)
  await page.waitForFunction(()=>window.firstTextModelHeight!==undefined)
  assert.equal(await page.evaluate(()=>window.firstTextModelHeight),304,'the first visible frame after reopen uses the text model size')
  await page.setViewportSize({width:390,height:844});await checkGeometry(.9);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  await page.screenshot({path:join(output,'model-cards-mobile.png')})
  await page.setViewportSize({width:1440,height:1200})
  const header=page.locator('[data-card-id="short"] > header')
  const moveHandle = header.getByRole('button', { name: '移动布局：文本生成卡', exact: true })
  await moveHandle.hover()
  const box = await moveHandle.boundingBox()
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await page.mouse.move(start.x, start.y);await page.mouse.down();await page.mouse.move(start.x+45,start.y+27,{steps:8});await page.mouse.up()
  positions.short={x:positions.short.x+50,y:positions.short.y+30}
  await page.waitForFunction(point=>Math.abs(parseFloat(document.querySelector('[data-card-id="short"]').style.left)-point.x)<.1,positions.short)
  await checkGeometry(.9)
  await moveHandle.press('ArrowRight')
  positions.short.x+=10;await checkGeometry(.9)
  await page.reload();await page.locator('[data-card-id="short"] .generation-card-footer').waitFor();await checkGeometry(.9)
  for(const scale of [.8,.7,.6,.5]) {
    await page.getByRole('button',{name:'缩小',exact:true}).click()
    await page.waitForFunction(value=>parseInt(document.querySelector('[aria-label="画布缩放比例"]').textContent)===Math.round(value*100),scale)
    await checkGeometry(scale)
  }
  // Keep the result reader's normal viewport reveal separate from the layout assertions above.
  scenario = 'succeeded'
  streamFixtures = true
  await page.goto(url)
  const linkedText = page.getByRole('article',{name:'文本生成结果 1',exact:true})
  const summary = linkedText.getByRole('region', { name:'生成结果预览' }).locator('p')
  assert.equal(await summary.evaluate(node => getComputedStyle(node).webkitLineClamp), '4')
  assert.equal(await summary.evaluate(node => getComputedStyle(node).overflowY), 'hidden')
  streamedOutputs = { cursor: 1, outputs: { ...scenarioOutputs, long: [out('long', 0, 'text', { text: '很长的生成内容。'.repeat(1000), basis_current: false })] } }
  await linkedText.getByRole('button', { name: '查看卡片问题' }).press('Enter')
  const resultIssues = page.getByRole('region', { name: '卡片问题', exact: true })
  await resultIssues.getByText('此产物的生成依据已变', { exact: true }).waitFor()
  await resultIssues.getByRole('button', { name: '查看产物', exact: true }).click()
  const resultDetail = page.getByRole('complementary', {name:'文本生成结果 1', exact:true})
  const resultText = resultDetail.getByRole('textbox', {name:'文本内容', exact:true})
  assert.equal(await resultText.inputValue(), '很长的生成内容。'.repeat(1000))
  streamedOutputs = { cursor: 2, outputs: { ...scenarioOutputs, long: [out('long', 0, 'text', { text: '同一输出位置的新正文' })] } }
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="文本内容"]')?.value === '同一输出位置的新正文')
  await linkedText.getByText('同一输出位置的新正文', { exact: true }).waitFor()
  streamedOutputs = { cursor: 3, outputs: { ...scenarioOutputs, long: [] } }
  await resultDetail.getByText('当前输出缺失', { exact: true }).waitFor()
  assert.equal(await resultText.count(), 0, 'missing output does not retain prior text in the detail')
  await resultDetail.getByRole('button', {name:'关闭详情', exact:true}).click()
  streamedOutputs = { cursor: 4, outputs: { ...scenarioOutputs, image: scenarioOutputs.image.map(output =>
    output.source.position === 1 ? { ...output, basis_current: false } : output) } }
  await linkedText.waitFor()
  const imageName = '图片生成结果 2'
  const linkedImage = page.getByRole('article', { name: imageName, exact: true })
  await linkedImage.getByRole('button', { name: '查看卡片问题' }).press('Enter')
  await resultIssues.getByRole('button', { name: '查看产物', exact: true }).press('Enter')
  const imageDetail = page.getByRole('complementary', { name: imageName, exact: true })
  await imageDetail.getByRole('img', { name: '图片预览' }).waitFor()
  await imageDetail.getByRole('button', { name: '关闭详情', exact: true }).click()
  const linkedAudio = page.getByRole('article', { name: '音频生成结果 2', exact: true })
  assert.deepEqual(await linkedAudio.evaluate(node => [node.offsetWidth, node.offsetHeight]), [300, 172])
  for (const card of [page.locator('[data-card-id="voice"]'), linkedAudio]) {
    await card.getByLabel('音频预览', { exact: true }).waitFor()
    await card.getByText('voice', { exact: true }).waitFor()
    await card.getByText('4 秒', { exact: true }).waitFor()
  }
  const readCanvas = () => request('/api/v1/studio/generation-canvases/' + canvas.id)
  const beforePlayback = await readCanvas()
  let cursor = 4
  let currentMedia = scenarioOutputs.video
  const publishMedia = (position, change) => {
    currentMedia = currentMedia.map(output => output.source.position === position ? { ...output, ...change } : output)
    streamedOutputs = { cursor: ++cursor, outputs: { ...scenarioOutputs, video: currentMedia } }
  }
  for (const { position, tag, name, previewName, replacement } of [
    { position: 0, tag: 'video', name: '视频生成结果 1', previewName: '视频预览', replacement: nextVideoId },
    { position: 1, tag: 'audio', name: '音频生成结果 2', previewName: '音频预览', replacement: nextVoiceId },
  ]) {
    const linked = page.getByRole('article', { name, exact: true })
    const detail = page.getByRole('complementary', { name, exact: true })
    if (tag === 'video') {
      await waitForCardHeight(await linked.getAttribute('data-card-id'), 234)
      assert.deepEqual(await linked.evaluate(node => [node.offsetWidth, node.offsetHeight]), [300, 234])
      await linked.getByLabel(previewName, { exact: true }).click({ position: { x: 14, y: 14 } })
      assert.equal(await detail.isVisible(), false, 'using an embedded player does not open details')
    }
    await linked.press('Enter')
    await detail.getByText('生成结果', { exact: true }).waitFor()
    assert.equal(await detail.getByRole('button', { name: '添加媒体', exact: true }).count(), 0)
    const player = detail.getByLabel(previewName, { exact: true })
    await player.evaluate(async media => {
      media.muted = true
      await media.play()
      media.currentTime = 1.1
    })
    publishMedia(position, { basis_current: false })
    await detail.getByText('只读 · 依据已变', { exact: true }).waitFor()
    assert.ok(await player.evaluate(media => !media.paused && media.currentTime >= 1), 'same file refresh preserves playback')
    await detail.getByRole('button', { name: '关闭详情', exact: true }).click()
    await linked.getByRole('button', { name: '查看卡片问题' }).press('Enter')
    await resultIssues.getByRole('button', { name: '查看产物', exact: true }).press('Enter')
    await player.waitFor()
    publishMedia(position, { file_id: replacement, basis_current: true })
    const replaced = detail.locator(`${tag}[src*="${replacement}"]`)
    await replaced.waitFor()
    assert.ok(await replaced.evaluate(media => media.paused && media.currentTime === 0), 'new file starts at rest')
    await linked.locator(`${tag}[src*="${replacement}"]`).waitFor()
    await detail.getByRole('button', { name: '关闭详情', exact: true }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    await linked.press('Enter')
    const narrow = page.getByRole('dialog', { name, exact: true })
    await narrow.getByLabel(previewName, { exact: true }).waitFor()
    if (tag === 'audio') {
      const playback = narrow.getByLabel(previewName, { exact: true })
      const oldPlayer = await playback.elementHandle()
      await playback.evaluate(async media => { media.muted = true; await media.play() })
      publishMedia(position, { available: false })
      await narrow.getByText('当前输出缺失', { exact: true }).waitFor()
      assert.equal(await playback.count(), 0)
      assert.equal(await oldPlayer.evaluate(media => media.paused), true, 'removed output pauses previous playback')
      publishMedia(position, { available: true, file_id: 'missing-audio-fixture' })
      await narrow.getByText('媒体暂不可播放', { exact: true }).waitFor()
    }
    await narrow.getByRole('button', { name: '关闭详情', exact: true }).click()
    await page.setViewportSize({ width: 1440, height: 1200 })
  }
  const afterPlayback = await readCanvas()
  assert.equal(afterPlayback.revision, beforePlayback.revision)
  assert.deepEqual(afterPlayback.document, beforePlayback.document, 'reading and runtime updates do not edit canvas')
  console.log('PASS fixed model dimensions, full image preview, readable zoom, fixed footer and cached positions',output)
} catch(error) { if(page)await page.screenshot({path:join(output,'failure.png'),fullPage:true});throw error } finally { await cleanup() }
