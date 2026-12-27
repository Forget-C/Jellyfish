import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-participants-', port: 19308, apiPort: 18308, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const shot = { id: 'shot', type: 'direction.shot', name: '双影', sound: { text: '江涛去哪了？' } }
  const save = (revision, card) => page.request.put(path, { data: {
    request_id: crypto.randomUUID(), expected_revision: revision, document: { ...document, cards: [...document.cards, card] },
  } })
  const person = { participant_id: 'one', identity: '林渡', look: '青年' }
  const response = await save(0, { ...shot, participants: [person] })
  assert.ok(response.ok(), await response.text())
  const saved = await send(path)
  assert.equal(saved.document.cards.find(c => c.id === 'shot').participants[0].look, '青年')
  for (const participants of [[person, person], [{ ...person, references: [{ card_id: 'missing', file_id: 'lost', purpose: '造型' }] }]]) {
    assert.equal((await save(saved.revision, { ...shot, participants })).status(), 422)
  }
} finally { await cleanup() }
