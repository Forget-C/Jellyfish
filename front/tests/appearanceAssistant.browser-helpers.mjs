import { createServer } from 'node:http'
import { once } from 'node:events'

export async function startAssistant(script) {
  const reads = []
  const provider = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const { messages, model, stream, tools } = JSON.parse(Buffer.concat(chunks))
    const turn = messages.slice(messages.findLastIndex(m => m.role === 'user'))
    const result = turn.find(m => m.tool_call_id === 'objects')
    if (result && !turn.some(m => m.tool_call_id === 'proposal')) reads.push(JSON.parse(result.content))
    let answer = { role: 'assistant', tool_calls: [{
      id: 'objects', type: 'function', index: 0, function: { name: 'read_canvas', arguments: JSON.stringify({ card_type: 'content.character' }) },
    }] }
    if (script) answer = await script(messages, turn, { model, tools })
    else if (result) {
      const read = reads.at(-1)
      const changes = read.cards.filter(card => read.appearances?.[card.id]?.story_name === '林渡'
        && read.target_card_ids.includes(card.id)).map(card => ({
        kind: 'edit_field', change: { card_id: card.id, target: { kind: 'card_text' },
          text: turn[0].content.includes('所有形象') ? '戴红围巾' : '青色围巾配白衬衣' },
      }))
      answer = turn.some(m => m.tool_call_id === 'proposal') || !changes
        ? { role: 'assistant', content: changes.length ? '已核对形象范围' : '请指定要修改的形象' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', index: 0, type: 'function', function: {
          name: 'preview_canvas_changes', arguments: JSON.stringify({ groups: [{ title: '调整围巾', changes }] }),
        } }] }
    }
    const payload = JSON.stringify({ id: 'object-read', model, object: 'chat.completion', created: 1, choices: [{
      index: 0, [stream ? 'delta' : 'message']: answer, finish_reason: answer.tool_calls ? 'tool_calls' : 'stop',
    }] })
    res.writeHead(200, { 'Content-Type': stream ? 'text/event-stream' : 'application/json' })
    res.end(stream ? 'data: ' + payload + '\n\ndata: [DONE]\n\n' : payload)
  })
  provider.listen(0, '127.0.0.1')
  await once(provider, 'listening')
  return { url: 'http://127.0.0.1:' + provider.address().port + '/v1', reads, close: () => provider.close() }
}
