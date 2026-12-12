import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath, withFixedSource } from './storyboard-canvas-fixture.mjs'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-generation-canvas-carried-images-')
const api = 'http://127.0.0.1:8667', base = `${api}/api/v1/studio/generation-canvases`
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_images_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache', CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_PORT: '8667' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let i = 0; i < 80; i++) {
    if (backend.exitCode !== null) throw Error('isolated photography backend exited')
    try { if ((await fetch(base)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready)
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4667, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1440, height: 960 } })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const canvas = await createStoryboardCanvas(base, '摄影设计')
  const form = new FormData()
  form.set('project_id','canvas-project');form.set('usage_kind','generation_upload')
  form.set('file',new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+lmN8AAAAASUVORK5CYII=','base64')],{type:'image/png'}),'reference.png')
  const uploaded=await fetch(`${api}/api/v1/studio/files/upload`,{method:'POST',body:form})
  assert.ok(uploaded.ok,await uploaded.clone().text());const file=(await uploaded.json()).data.id
  const identity=id=>({canvas_id:canvas.id,card_id:id,port_id:id==='reference'?'image':'text',position:0})
  const document={...canvas.document,cards:[{id:'reference',type:'content.image',file_id:file},
    {id:'second',name:'出发',type:'direction.shot',productions:[{model_card_id:'v1',role:'segment'},{model_card_id:'alt',role:'alternative'},{model_card_id:'v2',role:'segment'}]},
    ...['v1','v2','alt'].map(id=>({id,type:'model.video'})),
    {id:'shot',type:'direction.shot',productions:[{model_card_id:'image',role:'start_frame'}],visible_result:{state:'proposal',document:{segments:[{id:'before',kind:'text',text:'参考人物：'},{id:'image',kind:'reference',source:identity('reference')}]}}},
    {id:'review',type:'review.check',name:'服装色调'},
    {id:'image',type:'model.image',model_id:'canvas-image-model',prompt:{segments:[{id:'description',kind:'reference',binding_id:'use-shot'}]},input_bindings:[{id:'use-shot',input_port:'text',source:identity('shot')},{id:'direct-image',input_port:'image',prompt_owned:false,source:identity('reference')}]}],
    edges:[{id:'check-link',source_card:'image',source_port:'check_basis',target_card:'review',target_port:'check_basis'},
      {id:'ref',source_card:'reference',source_port:'image',target_card:'shot',target_port:'image'}, {id:'design',source_card:'shot',source_port:'text',target_card:'image',target_port:'text'},
      {id:'direct-image-edge',source_card:'reference',source_port:'image',target_card:'image',target_port:'image'}],
    input_order:{review:{check_basis:['check-link']},shot:{image:['ref']},image:{text:['design'],image:['direct-image-edge']}}}
  const seed=await fetch(storyboardCanvasApi(base, canvas.id),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:'seed',expected_revision:0,document: withFixedSource(canvas, document)})});assert.ok(seed.ok,await seed.text())
  const read=async()=> (await (await fetch(storyboardCanvasApi(base, canvas.id))).json()).data
  const poll=async predicate=>{for(let i=0;i<80;i++){const state=await read();if(predicate(state))return state;await delay(100)}throw Error('carried save did not arrive')}
  const compiled=async()=> (await (await fetch(storyboardCanvasApi(base, canvas.id, `/cards/image/compile`))).json()).data
  await page.goto(`http://127.0.0.1:4667${storyboardCanvasPath(canvas)}`)
  const lines = page.locator('.generation-production-edge')
  const layout = page.getByRole('button', { name: '布局', exact: true })
  await layout.click()
  assert.equal(await lines.count(), 0)
  const toggle = page.getByRole('button', { name: '显示全部制作连线', exact: true })
  await toggle.click()
  assert.deepEqual(await lines.locator('text').allTextContents(), ['制作片段 1', '备选拍法', '制作片段 2', '起始图'])
  await toggle.click()
  assert.equal(await lines.count(), 0)
  await page.keyboard.press('Escape')
  const fit = page.getByRole('button', { name: '适应全部', exact: true })
  await fit.click()
  const dragProduction = async (source, target) => {
    const from = page.locator(`[data-card-id="${source}"] [data-connection-side="right"]`)
    const to = page.locator(`[data-card-id="${target}"] [data-connection-side="left"]`)
    await from.dragTo(to)
  }
  const owner = id => state => state.document.cards.filter(card => card.productions?.some(item => item.model_card_id === 'image')).map(card => card.id).join() === id
  const original = (await read()).document
  const transfer = page.getByRole('dialog', { name: '转移制作归属' })
  await dragProduction('second', 'image')
  await transfer.getByText(/镜头卡.*出发/).waitFor()
  await transfer.getByText(/保留验收关联.*服装色调/).waitFor()
  await transfer.getByRole('button', { name: '取消' }).click()
  assert.ok(owner('shot')(await read()))
  await dragProduction('second', 'image')
  await transfer.getByRole('button', { name: '确认转移' }).click()
  await poll(owner('second'))
  const undo = page.getByRole('button', { name: '撤销操作', exact: true })
  await undo.click()
  await poll(owner('shot'))
  await page.getByRole('button', { name: '重做操作', exact: true }).click()
  await poll(owner('second'))
  await page.reload()
  await fit.click()
  const moved = (await read()).document
  assert.deepEqual(moved.cards.find(card => card.id === 'image'), original.cards.find(card => card.id === 'image'))
  assert.deepEqual(moved.edges, original.edges)
  await dragProduction('shot', 'image')
  await transfer.getByRole('button', { name: '确认转移' }).click()
  await poll(owner('shot'))
  await dragProduction('shot', 'image')
  const editor = page.getByRole('dialog', { name: '编辑制作归属', exact: true })
  await editor.getByRole('button', { name: '取消' }).click()
  assert.equal(await lines.count(), 1)
  await lines.getByRole('button').press('Enter')
  await editor.getByRole('button', { name: '解除制作归属' }).click()
  await poll(state => !state.document.cards.find(card => card.id === 'shot').productions?.length)
  assert.equal((await read()).document.edges.length, 4)
  await dragProduction('shot', 'image')
  const create = page.getByRole('dialog', { name: '关联制作', exact: true })
  await create.getByRole('button', { name: '取消' }).click()
  assert.equal(await lines.count(), 0)
  await dragProduction('shot', 'image')
  await create.getByRole('combobox', { name: '制作用途' }).click()
  await page.getByRole('option', { name: '结束图', exact: true }).click()
  await create.getByRole('button', { name: '确认关联' }).click()
  await lines.locator('text').filter({ hasText: '结束图' }).waitFor()
  await lines.getByRole('button').press('Enter')
  await editor.getByRole('combobox', { name: '制作用途' }).click()
  await page.getByRole('option', { name: '起始图', exact: true }).click()
  await editor.getByRole('button', { name: '保存用途' }).click()
  await poll(state => state.document.cards.find(card => card.id === 'shot').productions?.[0]?.role === 'start_frame')
  await page.reload()
  await page.locator('[data-card-id="image"]').press('Enter')
  await lines.locator('text').filter({ hasText: '起始图' }).waitFor({ state: 'attached' })
  const material = page.locator('[data-generation-edge-id="design"] .canvas-edge-line')
  assert.notEqual(await lines.locator('.canvas-edge-line').getAttribute('d'), await material.getAttribute('d'))
  assert.notEqual(await lines.locator('.canvas-edge-line').evaluate(path => getComputedStyle(path).strokeDasharray), 'none')
  assert.equal(await lines.count(), 1)
  assert.equal((await read()).document.cards.find(card=>card.id==='shot').productions.length,1)
  await page.getByRole('region',{name:'关联来源',exact:true}).getByRole('button',{name:/镜头卡/}).click()
  await poll(state=>state.document.cards.find(c=>c.id==='image').input_bindings?.length===2)
  await page.getByRole('region',{name:'随设计携带的素材',exact:true}).waitFor()
  assert.equal((await compiled()).media.length,1)
  assert.equal((await read()).document.edges.length,4,'adoption does not add a direct media edge')
  await page.getByText('此素材也由本卡直接采用', { exact: true }).waitFor()
  const strip = page.getByRole('region', { name: '关联来源', exact: true })
  assert.equal(await strip.locator('.generation-material-reference').count(), 2, 'carried paths do not create duplicate source entries')
  await page.keyboard.press('Escape')
  await strip.getByRole('button', { name: /图片内容卡/ }).click()
  await page.locator('.canvas-association-inspect:visible').getByRole('button', { name: /^取消采用/ }).click()
  await poll(state => !state.document.cards.find(card => card.id === 'image').input_bindings.some(binding => binding.id === 'direct-image'))
  await page.keyboard.press('Escape')
  await strip.getByRole('button', { name: /镜头卡/ }).click()
  await page.getByRole('region', { name: '随设计携带的素材', exact: true }).waitFor()
  assert.equal((await compiled()).media.length, 1, 'clearing direct adoption preserves the carried path')
  await page.screenshot({path:join(output,'carried-images.png'),animations:'disabled'})
  await page.getByRole('button',{name:'查看 镜头卡 · 可见结果',exact:true}).click()
  const field=page.getByRole('textbox',{name:'可见结果内容',exact:true})
  await field.waitFor();await delay(350);await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='可见结果内容')
  await page.screenshot({path:join(output,'carried-image-origin.png'),animations:'disabled'})
  assert.deepEqual(await lines.locator('text').allTextContents(), ['起始图'])
  const role = page.getByRole('combobox', { name: /的制作用途$/ })
  await role.click()
  await page.getByRole('option', { name: '结束图', exact: true }).click()
  assert.deepEqual(await lines.locator('text').allTextContents(), ['结束图'])
  await page.getByRole('button', { name: /^解除制作归属/ }).click()
  assert.equal(await lines.count(), 0)
  assert.equal(await material.count(), 1)
  await field.fill('改为纯文字风格')
  await poll(state=>state.document.cards.find(c=>c.id==='shot').visible_result.document.segments.every(s=>s.kind==='text'))
  await page.getByRole('button',{name:'关闭详情',exact:true}).click()
  await page.locator('[data-card-id="image"]').press('Enter');await page.getByRole('region',{name:'关联来源',exact:true}).getByRole('button',{name:/镜头卡/}).click()
  for(let i=0;i<80&&(await compiled()).media.length;i++)await delay(100)
  assert.equal((await compiled()).media.length,0)
  assert.equal(await page.getByRole('region',{name:'随设计携带的素材',exact:true}).count(),0)
  await page.setViewportSize({width:390,height:844})
  await page.screenshot({path:join(output,'carried-image-mobile.png'),animations:'disabled'})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  console.log(`Design-carried image, explicit adoption, origin field navigation and last-reference removal passed: ${output}`)
} finally { await cleanup() }
