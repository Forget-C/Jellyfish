import assert from 'node:assert/strict'
import test from 'node:test'
import { loadFrontendModule } from './load-frontend-module.mjs'

const { draftDesignPrompt } = await loadFrontendModule('pages/aiStudio/designPrompt')
const position = { position_id: 'p', purpose: 'segment', start: '门闭', intent: '敲三次后转身', end: '背向门', handoff: '承上镜', use_seconds: 7 }

test('position draft preserves local action, timed sound, camera, participant and spare duration', () => {
  const draft = draftDesignPrompt(position, 'video', 8, { camera: '缓慢推进', sound: '第三声后说“请进”', participants: [{ identity: '甲', costume: '蓝衣' }] })
  assert.equal(draft.text, '交接：承上镜\n起始状态：门闭\n参与者：甲，蓝衣\n对应意图：敲三次后转身\n摄影：缓慢推进\n声音：第三声后说“请进”\n结束状态：背向门\n预计使用 7 秒，生成余量 1 秒')
})

test('frames keep their corresponding state and never inherit a timed action or dialogue', () => {
  for (const [purpose, state] of [['start_frame', '起始状态：门闭'], ['end_frame', '结束状态：背向门']]) {
    const frame = { purpose, start: position.start, end: position.end, intent: '近景' }
    assert.equal(draftDesignPrompt(frame, 'image', null, { sound: '对白' }).text, state + '\n对应意图：近景')
  }
})
test('insufficient or uncertain inputs do not yield a partial draft', () => {
  for (const draft of [draftDesignPrompt(position, 'image'), draftDesignPrompt(position, 'video', 6),
    draftDesignPrompt({ ...position, start: ' ' }, 'video', 8), draftDesignPrompt({ ...position, intent: '@图片1' }, 'video', 8),
    draftDesignPrompt(position, 'video', 8, { participants: [{ identity: '甲', binding_id: 'unknown' }] })]) {
    assert.ok(draft.issue)
    assert.equal(draft.text, undefined)
  }
})
