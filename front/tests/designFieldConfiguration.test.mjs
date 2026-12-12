import assert from 'node:assert/strict'
import test from 'node:test'
import { loadFrontendModule } from './load-frontend-module.mjs'

const { isDesignFieldConfigured } = await loadFrontendModule('pages/aiStudio/generationCanvas/designFieldConfiguration')
const { designMediaSourcePorts } = await loadFrontendModule('pages/aiStudio/generationCanvas/designSources')
test('schema defaults do not masquerade as authored configuration, including empty retained documents', () => {
  for (const defaults of [{ state: 'empty', purpose: 'background' }, { state: 'empty', purpose: 'constraint' }, { state: 'undecided', purpose: 'design' }]) {
    assert.equal(isDesignFieldConfigured({ ...defaults, text: '' }, defaults), false)
    assert.equal(isDesignFieldConfigured({ ...defaults, document: { segments: [] } }, defaults), false)
    assert.equal(isDesignFieldConfigured({ ...defaults, text: '明确内容' }, defaults), true)
    assert.equal(isDesignFieldConfigured({ ...defaults, source_locator: '原文' }, defaults), true)
  }
})
test('authored purpose, state, reference and framing changes count in every design family', () => {
  const defaults = { state: 'empty', purpose: 'design' }
  for (const field of [{ ...defaults, purpose: 'background' }, { ...defaults, state: 'absent' }, { ...defaults, size: 'wide' }, { ...defaults, document: { segments: [{ kind: 'reference', source: {} }] } }]) assert.equal(isDesignFieldConfigured(field, defaults), true)
})
test('only actual media ports produce addable media choices', () => {
  assert.deepEqual(designMediaSourcePorts(['participant', 'text', 'image', 'video']), ['image', 'video'])
})

const { promptPresets } = await loadFrontendModule('pages/aiStudio/generationCanvas/promptPresets')
test('professional presets retain editable instructions without card data', () => {
  assert.equal(new Set(promptPresets.map(preset => preset.value)).size, 46)
  for (const preset of promptPresets) assert.ok(preset.text.trim().length > 1)
  for (const category of ['space', 'appearance', 'hands_props', 'environment', 'photography', 'dialogue_sound']) {
    assert.ok(promptPresets.find(preset => preset.value === 'continuity-' + category))
  }
})
