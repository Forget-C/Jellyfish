import assert from 'node:assert/strict'
import test from 'node:test'
import { loadFrontendModule } from './load-frontend-module.mjs'

const { createCanvasOperations } = await loadFrontendModule('pages/aiStudio/generationCanvas/canvasOperations')
const { createGraphRules } = await loadFrontendModule('pages/aiStudio/generationCanvas/graphRules')
const port = (id, value_kind) => ({ id, value_kind, label: id })
const input = (id, value_kind) => ({ id, accepts: [value_kind], label: id })
const definition = (type, outputs = [], inputs = []) => ({ type, title: type, outputs, inputs })
const connection_policies = [
  ...[['content.character', 'text', 'name'], ['content.image', 'image', 'image_source']].map(([source_type, source_port, target_port]) => ({ source_type, source_port, target_type: 'reference.character', target_port, adoption_allowed: true, connect: 'candidate' })),
  ...['image', 'first_frame'].map(target_port => ({ source_type: 'content.image', source_port: 'image', target_type: 'model.image', target_port, adoption_allowed: true, connect: 'candidate', cancel: 'keep_connection', disconnect: 'protect' })),
  { source_type: 'direction.criterion', source_port: 'criterion', target_type: 'direction.shot', target_port: 'acceptance_basis', adoption_allowed: true, connect: 'associate_acceptance', cancel: 'remove_connection', disconnect: 'release' },
]
const rules = createGraphRules({ connection_policies, cards: [
  definition('direction.criterion', [port('criterion', 'criterion')]),
  definition('direction.shot', [], [input('acceptance_basis', 'criterion')]),
  definition('content.image', [port('image', 'image')]),
  definition('content.text', [port('text', 'text')]),
  definition('content.character', [port('text', 'text')]),
  definition('reference.character', [], [input('name', 'text'), input('image_source', 'image')]),
  definition('model.image', [port('image', 'image')], [input('image', 'image'), input('first_frame', 'image')]),
] })
const operations = createCanvasOperations(rules)
const source = { canvas_id: 'canvas', card_id: 'image', port_id: 'image', position: 0 }
const image = { id: 'image', type: 'content.image', file_id: 'file' }
const text = { id: 'text', type: 'content.text', text: '正文' }
const edge = { id: 'edge', source_card: 'image', source_port: 'image', target_card: 'model', target_port: 'image' }
const model = { id: 'model', type: 'model.image', input_bindings: [{ id: 'binding', source, input_port: 'image' }], prompt: { segments: [] } }
const document = overrides => ({ id: 'canvas', cards: [image, text, model], edges: [edge], input_order: { model: { image: ['edge'] } }, groups: [], ...overrides })

test('one adopted source rejects the entire deletion batch without changing the document', () => {
  const original = document()
  const before = structuredClone(original)
  const result = operations.remove(original, ['text', 'image'], new Set(), id => id)
  assert.equal(result.document, undefined)
  assert.equal(result.protection.cardId, 'model')
  assert.deepEqual(original, before)
})

test('fixing the same result position again preserves the live result before an older fixed result', () => {
  const output = { ...source, card_id: 'generator', position: 1 }
  const live = { ...edge, id: 'live', source_card: 'generator' }
  const earlier = { ...edge, id: 'earlier', order_anchor: { edge_id: live.id, position: 1 } }
  const original = document({ cards: [image, model, { id: 'generator', type: 'model.image', prompt: {},
    detached_results: [{ position: 1, result_set_id: 'first', content_card_id: image.id }] }],
  edges: [live, earlier], input_order: { model: { image: [live.id, earlier.id] } } })
  const fixed = { id: 'later', type: 'content.image', file_id: 'second-file' }
  const result = operations.detachResult(original, { source: output, result_set_id: 'second' }, fixed)
  assert.ok(result.document, result.reason)
  const fixedSources = result.document.input_order.model.image.map(id => result.document.edges.find(item => item.id === id))
    .filter(item => item.order_anchor?.position === 1).map(item => item.source_card)
  assert.deepEqual(fixedSources, [fixed.id, image.id])
})

test('updating a reference returns its field changes and both source connections together', () => {
  const character = { id: 'character', type: 'content.character', name: '阿青', text: '人物描述' }
  const reference = { id: 'reference', type: 'reference.character', name: '', image_binding: null }
  const original = document({ cards: [character, image, reference], edges: [], input_order: {} })
  const next = { ...reference, name: '阿青', name_binding: { ...source, card_id: 'character', port_id: 'text' }, image_binding: { file_id: 'file', source } }
  const result = operations.update(original, next)
  assert.equal(result.document.cards[2].name, '阿青')
  assert.deepEqual(result.document.edges.map(edge => [edge.source_card, edge.target_port]), [['character', 'name'], ['image', 'image_source']])
  assert.equal(result.document.input_order.reference.name.length, 1)
  assert.equal(result.document.input_order.reference.image_source.length, 1)
  assert.deepEqual(original.edges, [])
  assert.equal(original.cards[2].name, '')
  const renamed = operations.update(result.document, { ...character, name: '阿蓝' })
  assert.equal(renamed.document.cards[2].name, '阿蓝')
})

test('a rejected source connection does not partially apply the reference update', () => {
  const reference = { id: 'reference', type: 'reference.character', name: '原名称' }
  const character = { id: 'character', type: 'content.character', name: '新名称', text: '' }
  const original = document({ cards: [character, text, reference], edges: [], input_order: {} })
  const before = structuredClone(original)
  const result = operations.update(original, { ...reference, name: '新名称', name_binding: { ...source, card_id: 'character', port_id: 'text' }, image_binding: { source: { ...source, card_id: 'text', port_id: 'text' } } })
  assert.equal(result.document, undefined)
  assert.match(result.reason, /参考图仅支持图片内容卡/)
  assert.deepEqual(original, before)
})

test('one source connection opens all compatible purposes without adopting any', () => {
  const original = document({ edges: [], input_order: {}, cards: [image, { ...model, input_bindings: [] }] })
  const connected = operations.connect(original, edge).document
  assert.deepEqual(connected.edges.map(edge => edge.target_port), ['image', 'first_frame'])
  assert.deepEqual(connected.cards[1].input_bindings, [])
  assert.equal(operations.connect(connected, { ...edge, id: 'duplicate' }).document, connected)
  assert.deepEqual(original.edges, [])
})

test('disconnect from any purpose protects all active uses, then removes the entire source', () => {
  const candidate = { ...edge, id: 'candidate', target_port: 'first_frame' }
  const original = document({ edges: [edge, candidate], input_order: { model: { image: ['edge'], first_frame: ['candidate'] } } })
  assert.match(operations.disconnect(original, edge).reason, /仍有输入被引用/)
  assert.match(operations.disconnect(original, candidate).reason, /仍有输入被引用/)
  const unused = document({ ...original, cards: [image, text, { ...model, input_bindings: [] }] })
  assert.deepEqual(operations.disconnect(unused, candidate).document.edges, [])
})

test('deletion removes candidate edges, input order and group membership while preserving unrelated cards', () => {
  const original = document({ cards: [image, text, { ...model, input_bindings: [] }], groups: [{ id: 'group', kind: 'group', card_ids: ['image', 'text'] }] })
  const result = operations.remove(original, ['image'], new Set(), id => id).document
  assert.deepEqual(result.cards.map(card => card.id), ['text', 'model'])
  assert.deepEqual(result.edges, [])
  assert.deepEqual(result.input_order, { model: { image: [] } })
  assert.deepEqual(result.groups[0].card_ids, ['text'])
  assert.equal(original.cards[0].file_id, 'file')
  assert.deepEqual(original.groups[0].card_ids, ['image', 'text'])
})

test('deletion rechecks runtime and stack protection against the supplied current state', () => {
  const original = document({ cards: [image, text, { ...model, input_bindings: [] }] })
  assert.ok(operations.remove(original, ['image', 'text'], new Set(), id => id).document)
  assert.match(operations.remove(original, ['image', 'text'], new Set(['image']), id => id).reason, /正在运行/)
  const stacked = { ...original, groups: [{ id: 'stack', kind: 'stack', card_ids: ['model'] }] }
  assert.match(operations.remove(stacked, ['image', 'text'], new Set(), id => id).reason, /解除相关堆叠/)
  assert.match(operations.disconnect(stacked, edge).reason, /解除堆叠/)
})

test('legacy reference source cleanup preserves its fixed image and leaves valid documents unchanged', () => {
  const invalid = { ...edge, id: 'legacy', source_card: 'model', target_card: 'reference', target_port: 'image_source' }
  const reference = { id: 'reference', type: 'reference.character', name: '人物', image_binding: { file_id: 'retained-file', source: { ...source, card_id: 'model' } } }
  const original = document({ cards: [model, reference], edges: [invalid], input_order: { reference: { image_source: ['legacy'] } } })
  const result = operations.clean(original)
  assert.deepEqual(result.cards[1].image_binding, { file_id: 'retained-file', source: null })
  assert.deepEqual(result.edges, [])
  assert.deepEqual(result.input_order.reference.image_source, [])
  assert.equal(original.cards[1].image_binding.source.card_id, 'model')
  assert.equal(operations.clean(result), result)
})

test('copying incoming connections preserves explicit input order rather than edge array order', () => {
  const secondImage = { ...image, id: 'second-image' }
  const secondEdge = { ...edge, id: 'second-edge', source_card: secondImage.id }
  const original = document({ cards: [image, secondImage, model], edges: [edge, secondEdge], input_order: { model: { image: ['second-edge', 'edge'] } } })
  const copy = { ...model, id: 'copy' }
  const result = operations.copyIncoming(original, 'model', copy).document
  const incoming = result.edges.filter(edge => edge.target_card === 'copy')
  assert.equal(incoming.length, 4)
  assert.ok(incoming.every(edge => !['edge', 'second-edge'].includes(edge.id)))
  assert.deepEqual(result.input_order.copy.image.map(id => incoming.find(edge => edge.id === id).source_card), ['second-image', 'image'])
  assert.deepEqual(result.input_order.model.image, ['second-edge', 'edge'])
  assert.equal(original.cards.length, 3)
  assert.equal(original.edges.length, 2)
})


test('acceptance connections immediately associate, disconnect atomically and protect explicit model inputs', () => {
  const criterion = { id: 'criterion', type: 'direction.criterion', criterion_id: 'hand', name: '手部可见' }
  const shot = { id: 'shot', type: 'direction.shot', input_bindings: [] }
  const relation = { id: 'acceptance', source_card: 'criterion', source_port: 'criterion', target_card: 'shot', target_port: 'acceptance_basis' }
  const original = document({ cards: [criterion, shot], edges: [], input_order: {} })
  const connected = operations.connect(original, relation).document
  assert.equal(connected.cards[1].input_bindings[0].source.object_id, 'hand')
  assert.equal(operations.clean(connected), connected)
  const disconnected = operations.disconnect(connected, relation).document
  assert.deepEqual(disconnected.cards[1].input_bindings, [])
  assert.deepEqual(disconnected.edges, [])
  const removed = operations.remove(connected, ['criterion'], new Set(), id => id).document
  assert.deepEqual(removed.cards[0].input_bindings, [])
  const direct = { ...model, input_bindings: [{ id: 'direct', input_port: 'text', source: { ...source, card_id: 'criterion', port_id: 'text' } }] }
  assert.equal(operations.remove({ ...connected, cards: [...connected.cards, direct] }, ['criterion'], new Set(), id => id).document, undefined)
  const legacy = { ...original, edges: [relation], input_order: { shot: { acceptance_basis: ['acceptance'] } } }
  assert.deepEqual(operations.clean(legacy).edges, [])
  assert.deepEqual(original.cards[1].input_bindings, [])
})

test('acceptance source has a single directly adopted use and disconnect removes it', async () => {
  const rules = createGraphRules({ connection_policies, cards: [definition('direction.criterion', [port('text', 'text'), port('criterion', 'criterion')]), definition('direction.shot', [], [input('text', 'text'), input('acceptance_basis', 'criterion')])] })
  const operations = createCanvasOperations(rules)
  const cards = [{ id: 'criterion', type: 'direction.criterion', criterion_id: 'rule', name: '可见' }, { id: 'shot', type: 'direction.shot', input_bindings: [] }]
  const edge = { id: 'source', source_card: 'criterion', source_port: 'criterion', target_card: 'shot', target_port: 'acceptance_basis' }
  const connected = operations.connect(document({ cards, edges: [], input_order: {} }), edge).document
  assert.equal(connected.edges.length, 1)
  assert.equal(connected.cards[1].input_bindings[0].input_port, 'acceptance_basis')
  const disconnected = operations.disconnect(connected, edge).document
  assert.equal(disconnected.edges.length, 0)
  assert.equal(disconnected.cards[1].input_bindings.length, 0)
})

test('empty acceptance names reject connection before changing the document', () => {
  for (const name of ['', '   ', undefined]) {
    const cards = [{ id: 'criterion', type: 'direction.criterion', criterion_id: 'rule', name }, { id: 'shot', type: 'direction.shot', input_bindings: [] }]
    const edge = { id: 'source', source_card: 'criterion', source_port: 'criterion', target_card: 'shot', target_port: 'acceptance_basis' }
    const rules = createGraphRules({ connection_policies, cards: [definition('direction.criterion', [port('text', 'text'), port('criterion', 'criterion')]), definition('direction.shot', [], [input('text', 'text'), input('acceptance_basis', 'criterion')])] })
    const original = document({ cards, edges: [], input_order: {} })
    const before = structuredClone(original)
    const result = createCanvasOperations(rules).connect(original, edge)
    assert.equal(result.reason, '请先填写验收要求名称')
    assert.equal(result.document, undefined)
    assert.deepEqual(original, before)
  }
})


test('direct acceptance cancellation removes the connection in the same update', () => {
  const source = { id: 'criterion', type: 'direction.criterion', criterion_id: 'rule', name: '清晰' }
  const target = { id: 'shot', type: 'direction.shot', input_bindings: [] }
  const edge = { id: 'rule', source_card: 'criterion', source_port: 'criterion', target_card: 'shot', target_port: 'acceptance_basis' }
  const connected = operations.connect(document({ cards: [source, target], edges: [], input_order: {} }), edge).document
  const removed = operations.update(connected, { ...connected.cards[1], input_bindings: [] }).document
  assert.equal(removed.edges.length, 0)
  assert.equal(removed.cards[1].input_bindings.length, 0)
})


test('restoring equal multi-use source documents produces equal stable edge identities', () => {
  const connection_policies = [['text', 'text'], ['object', 'participant']].map(([source_port, target_port]) => ({
    source_type: 'content.character', source_port, target_type: 'direction.shot', target_port,
    connect: 'candidate', cancel: 'keep_connection', disconnect: 'protect', adoption_allowed: true,
  }))
  const localRules = createGraphRules({ connection_policies, cards: [definition('content.character', [port('text', 'text'), port('object', 'object')]), definition('direction.shot', [], [input('text', 'text'), input('participant', 'object')])] })
  const localOperations = createCanvasOperations(localRules)
  const original = document({ cards: [{ id: 'person', type: 'content.character' }, { id: 'shot', type: 'direction.shot', input_bindings: [] }], edges: [{ id: 'old', source_card: 'person', source_port: 'text', target_card: 'shot', target_port: 'text' }], input_order: {} })
  const first = localOperations.clean(structuredClone(original)), second = localOperations.clean(structuredClone(original))
  assert.deepEqual(first, second)
  assert.equal(first.edges.length, 2)
  assert.equal(localOperations.clean(first), first)
  const adoptedOnly = structuredClone(original)
  adoptedOnly.edges = []
  adoptedOnly.cards[0].object_id = 'person-id'
  adoptedOnly.cards[1].input_bindings = [{ id: 'adopted', input_port: 'participant', source: { canvas_id: 'canvas', card_id: 'person', port_id: 'object', object_id: 'person-id', position: 0 } }]
  const restored = localOperations.clean(adoptedOnly)
  assert.equal(restored.edges.length, 2)
  assert.equal(localOperations.clean(restored), restored)

})

test('repairing missing candidate edges and recovering old drafts respects the 64-character edge ID limit', () => {
  const origin = 'a'.repeat(32), target = 'b'.repeat(32)
  const existing = { ...edge, id: 'repair-1', source_card: origin, target_card: target }
  const before = document({ cards: [{ ...image, id: origin }, { ...model, id: target, input_bindings: [] }],
    edges: [existing], input_order: { [target]: { image: [existing.id] } } })
  const cleaned = operations.clean(before)
  assert.equal(cleaned.edges.length, 2)
  assert.ok(cleaned.edges.every(item => item.id.length <= 64))
  assert.equal(new Set(cleaned.edges.map(item => item.id)).size, 2)
  assert.deepEqual(operations.clean(before), cleaned)
  const legacy = structuredClone(cleaned)
  const repaired = legacy.edges.find(item => item.target_port === 'first_frame')
  const oldId = repaired.id = `connection:${target}:first_frame:${origin}:image`
  legacy.input_order[target].first_frame = [oldId]
  legacy.edges[0].order_anchor = { edge_id: oldId, position: 0 }
  const recovered = operations.clean(legacy)
  const id = recovered.edges.find(item => item.target_port === 'first_frame').id
  assert.ok(id.length <= 64)
  assert.deepEqual(recovered.input_order[target].first_frame, [id])
  assert.equal(recovered.edges[0].order_anchor.edge_id, id)
  assert.equal(recovered.edges[0].id, existing.id)
  assert.equal(operations.clean(recovered), recovered)
})
