import assert from 'node:assert/strict'
import test from 'node:test'
import { batchJourney, shotJourney, prepareShotJourney } from './productionJourneys.mjs'

test('批量旅程从单个场景确定端口和队列夹具', () => {
  assert.equal(batchJourney([]).server.port, 20602)
  const exit = batchJourney(['--target-exit'])
  assert.ok(exit.selection && exit.queue && exit.queueFile && exit.targetExit)
  assert.equal(exit.server.apiPort, 26803)
  assert.throws(() => batchJourney(['--target-exit', '--dynamic']))
})

test('单镜旅程保留原有入口，区分画面和视频，拒绝不同夹具混用', () => {
  assert.equal(shotJourney(['--five-versions', '--history-check', '--file-impacts', '--batch-review', '--mixed-recovery']).port, 41266)
  assert.deepEqual(shotJourney(['--shot-basis']), {})
  assert.equal(shotJourney(['--produce-still', '--archive-recovery']).port, 23105)
  assert.equal(shotJourney(['--archive-recovery', '--paired-video']).port, 23102)
  assert.equal(shotJourney(['--frame-versions', '--file-versions']).port, 41224)
  assert.equal(shotJourney(['--frame-versions', '--file-versions', '--file-race']).port, 41237)
  assert.equal(shotJourney(['--five-versions', '--history-check', '--replace-check']).port, 25602)
  assert.equal(shotJourney(['--narrow-delivery', '--delivery-layout=767,800,mist,en-US', '--touch']).port, 27102)
  assert.throws(() => shotJourney(['--produce-still', '--paired-video']))
  assert.throws(() => shotJourney(['--five-versions', '--history-check', '--judgment-check']))
  assert.throws(() => shotJourney(['--archive-recovery']))
})

test('从五版进入重验只启用本次判断与重验夹具', async () => {
  const redo = await prepareShotJourney(['--five-versions', '--judgment-check', '--redo-check'])
  assert.ok(redo.manualSeven && redo.frameVersions && redo.fiveVersions)
  assert.deepEqual(redo.env, { CANVAS_REDO_CHECK: '1', CANVAS_JUDGMENT_CHECK: '1' })
  assert.deepEqual((await prepareShotJourney([])).env, {})
})
