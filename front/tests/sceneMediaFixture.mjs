import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'

/** 媒体回归通过公开接口准备真实场次和任务，浏览器直接打开已采用的画布。 */
export async function prepareMediaScene(request, poll, chapterApi, projectUrl, chapter, text) {
  const { id } = await request(chapterApi + '/sequences', 'POST', { title: '两人等候', position: 0,
    source_version: createHash('sha256').update(text).digest('hex'), span: { start: 0, end: Array.from(text).length } })
  const scene = chapterApi + '/sequences/' + id
  const url = canvas => projectUrl + '/chapters/' + chapter + '/sequences/' + id + '/canvas-workbench?canvas=' + canvas
  await request(scene + '/objects/extractions/tasks', 'POST', { request_id: randomUUID() })
  const prepared = await poll(() => request(scene + '/objects'),
    value => value.revision || value.task?.status === 'failed', 'object preparation did not finish')
  assert.ok(prepared.objects.length > 0, JSON.stringify(prepared))
  const finish = async task => {
    const path = scene + '/storyboards/' + task.task_id
    const done = await poll(() => request(path), item => ['succeeded', 'failed'].includes(item.status),
      'storyboard did not finish')
    assert.equal(done.status, 'succeeded', JSON.stringify(done))
    return path
  }
  const generate = async body => {
    const task = await request(scene + '/storyboards', 'POST', { request_id: randomUUID(), ...body })
    const path = await finish(task)
    const { candidate } = await request(path)
    await request(path + '/apply', 'POST', { expected_revision: candidate.base_revision })
    return task
  }
  const review = async (canvas, before, body, overwrite = []) => {
    let path = await finish(await request(scene + '/canvases/' + canvas + '/storyboards', 'POST',
      { request_id: randomUUID(), ...body }))
    const choice = { expected_revision: before.revision, overwrite_card_ids: [] }
    let diff = await request(path + '/diff', 'POST', choice)
    choice.overwrite_card_ids = [...diff.modified, ...diff.removed]
      .filter(card => card.manually_edited && overwrite.includes(card.id)).map(card => card.id)
    if (choice.overwrite_card_ids.length) diff = await request(path + '/diff', 'POST', choice)
    if (diff.continuity_review?.stale) {
      path = await finish(await request(path + '/retry', 'POST', { request_id: randomUUID(), review_plan: choice }))
      diff = await request(path + '/diff', 'POST', choice)
    }
    const apply = () => request(path + '/apply', 'POST', { ...choice,
      confirmed_auto_stack_ids: diff.automatic_stacks.map(stack => stack.id) })
    const restore = (expected_revision, direction = 'undo', document = before.document) =>
      request(path + '/restore', 'POST', { request_id: randomUUID(), expected_revision, direction, document })
    return { diff, apply, restore }
  }
  return { scene, url, generate, review }
}
