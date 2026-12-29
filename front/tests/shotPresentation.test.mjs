import assert from 'node:assert/strict'
import test from 'node:test'
import { loadFrontendModule } from './load-frontend-module.mjs'

const { suggestionBlocked } = await loadFrontendModule('pages/aiStudio/generationCanvas/shotPresentation')

test('连续性建议区分加载、待答、在途和可提交状态', () => {
  const t = key => key
  assert.match(suggestionBlocked({}, t), /加载/)
  assert.match(suggestionBlocked({ snapshot: { pending_question: {} }, busy: true }, t), /画布助手.*作答/)
  assert.match(suggestionBlocked({ snapshot: {}, commandPending: true, busy: true }, t), /提交/)
  assert.match(suggestionBlocked({ snapshot: {}, busy: true }, t), /处理/)
  assert.equal(suggestionBlocked({ snapshot: { pending_question: null } }, t), undefined)
})
