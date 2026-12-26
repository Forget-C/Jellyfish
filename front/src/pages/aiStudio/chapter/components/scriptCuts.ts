import type { ScriptDraft, ScriptFact, ScriptItem_Input as ScriptItem } from '../../../../services/generated'

// 只为展示和核对投影当前位置，不改写转换任务的原始回执。
export function withPieces(draft: ScriptDraft): ScriptDraft {
  const proof = draft.conversion
  if (!proof) return draft
  const inserted = []
  const groups = new Map<string, ScriptItem[]>()
  for (const scene of [...draft.scenes, ...draft.removals?.map(row => row.scene) ?? []]) for (const item of scene.items) {
    if (item.insertion) inserted.push(item.insertion.link)
    if (!item.piece) continue
    const list = groups.get(item.piece.original) ?? []
    list.push(item)
    groups.set(item.piece.original, list)
  }
  if (!groups.size && !inserted.length) return draft
  const links = [...proof.links, ...inserted].flatMap(link => {
    const group = groups.get(link.target)
    if (!group) return [link]
    if (link.field === 'speaker') return group.map(item => ({ ...link, target: item.id }))
    if (link.field !== group[0].kind) return [link]
    const chars = Array.from(link.excerpt)
    return group.map(item => {
      const { start, end } = item.piece!
      return { ...link, target: item.id, start, end, excerpt: chars.slice(start - link.start, end - link.start).join('') }
    })
  })
  // 同一次事实可以落到多个片段。持有承接只追踪原接收人的实际出现位置。
  const project = (id: string, span?: { start?: number; end?: number }) => groups.get(id)?.filter(({ piece }) =>
    !span?.end || span.start === undefined || (piece!.start < span.end && span.start < piece!.end)).map(item => item.id) ?? [id]
  const facts = (rows?: ScriptFact[]) => rows?.map(row => ({
    ...row, targets: row.targets.flatMap(id => project(id, row.fact)),
  }))
  const continuity = proof.continuity?.flatMap(edge => {
    const sources = project(edge.source, edge)
    const targets = project(edge.target)
    const recipient = edge.kind === '持有' && proof.events?.find(row => row.targets.includes(edge.source)
      && row.fact.transfer)?.fact.transfer.started
    const linked = typeof recipient === 'string' ? targets.filter(id => includesIdentity(links, proof.references, id, recipient)) : []
    return sources.flatMap(source => (linked?.length ? linked : targets).map(target => ({ ...edge, source, target })))
  })
  return { ...draft, conversion: { ...proof, links, continuity, events: facts(proof.events),
    relations: facts(proof.relations), fact_waits: facts(proof.fact_waits) } }
}

type Proof = NonNullable<ScriptDraft['conversion']>

export function includesIdentity(links: Proof['links'], refs: Proof['references'], target: string, identity: string) {
  return links.some(link => link.target === target && refs.some(ref => ref.targets?.length === 1 &&
    ref.targets[0] === identity && link.start <= ref.start && ref.end <= link.end))
}

// 拆开承接项时同步迁移已经决定的未决范围，旧任务回执仍然不动。
export function splitPending(draft: ScriptDraft, scenes: ScriptDraft['scenes']) {
  if (!draft.recipient_edits?.some(row => row.pending.length)) return draft.recipient_edits
  const proof = withPieces({ ...draft, scenes }).conversion!
  const previous = draft.scenes.flatMap(scene => scene.items)
  const items = scenes.flatMap(scene => scene.items)
  return draft.recipient_edits.map(edit => {
    const recipient = proof.events?.[edit.event_index]?.fact.transfer?.started
    return { ...edit, pending: edit.pending.flatMap(id => {
      const original = previous.find(item => item.id === id)?.piece
      if (!items.find(item => item.id === id)?.piece) return [id]
      return items.filter(item => item.piece && item.piece.original === (original?.original ?? id)
        && (!original || (original.start <= item.piece.start && item.piece.end <= original.end)))
        .map(item => item.id).filter(key => includesIdentity(proof.links, proof.references, key, recipient))
    }) }
  })
}

// 浏览器选择为 UTF-16，原文以码点计数。已改写的原句没有可靠的自动切点。
export function splitItem(item: ScriptItem, offset: number, proof: ScriptDraft['conversion'], scene: ScriptDraft['scenes'][number]) {
  if (item.insertion || item.upstream) return
  const text = item.text.slice(0, offset)
  const rest = item.text.slice(offset)
  if (!text.trim() || !rest.trim() || /[\uD800-\uDBFF]$/.test(text)) return
  const original = item.piece?.original ?? item.id
  const links = proof?.links.filter(row => row.target === original && row.field === item.kind) ?? []
  const range = item.piece ?? links[0]
  const start = range?.start ?? 0
  const end = range?.end ?? 0
  if (links.length > 1 || (range && (!links.length || Array.from(links[0].excerpt)
    .slice(start - links[0].start, end - links[0].start).join('') !== item.text))) return
  const boundary = start + Array.from(text).length
  const refs = proof?.references.filter(ref => start <= ref.start && ref.end <= end) ?? []
  if (refs.some(ref => ref.start < boundary && boundary < ref.end)) return
  const members = (a: number, b: number) => {
    if (!range || item.kind !== 'action') return {}
    const participant_ids = item.participant_ids?.filter(id => {
      const identity = scene.participants?.find(row => row.id === id)?.identity_id
      const mentions = refs.filter(ref => ref.targets?.includes(identity))
      return !mentions.length || mentions.some(ref => a <= ref.start && ref.end <= b)
    })
    return { participant_ids, participation: Object.fromEntries(Object.entries(item.participation ?? {})
      .filter(([id]) => participant_ids?.includes(id))) }
  }
  const attributes = item.attributes?.speaker ? { speaker: item.attributes.speaker } : undefined
  return [
    { ...item, ...members(start, boundary), text, piece: range && { original, start, end: boundary } },
    { ...item, ...members(boundary, end), revision: undefined, id: crypto.randomUUID(), text: rest, attributes, joined: [], piece: range && { original, start: boundary, end } },
  ]
}

// 仅两边共用的参与者需要新编号。未被任何项引用的原场成员仍留在前半。
export function splitScene(scenes: ScriptDraft['scenes'], id: string, at: number) {
  const next = [...scenes]
  const index = next.findIndex(scene => scene.id === id)
  const scene = next[index]
  if (!scene || at <= 0 || at >= scene.items.length) return scenes
  const front = scene.items.slice(0, at)
  const back = scene.items.slice(at)
  const before = new Set(front.flatMap(item => item.participant_ids ?? []))
  const after = new Set(back.flatMap(item => item.participant_ids ?? []))
  const shared = new Map([...after].filter(key => before.has(key)).map(key => [key, crypto.randomUUID()]))
  const resolve = (key: string) => shared.get(key) ?? key
  const participants = scene.participants ?? []
  next.splice(index, 1, {
    ...scene, items: front, participants: participants.filter(row => before.has(row.id) || !after.has(row.id)),
  }, {
    id: crypto.randomUUID(), heading: '', source_number: scene.source_number,
    participants: participants.filter(row => after.has(row.id)).map(row => ({ ...row, id: resolve(row.id) })),
    items: back.map(item => ({
      ...item, participant_ids: item.participant_ids?.map(resolve),
      participation: Object.fromEntries(Object.entries(item.participation ?? {}).map(([key, value]) => [resolve(key), value])),
    })),
  })
  return next
}

// 后场的局部要求与原场头一起留在其首项之前，不能升级为整场要求。
export function joinScenes(scenes: ScriptDraft['scenes'], index: number) {
  const first = scenes[index]
  const second = scenes[index + 1]
  if (!first || !second?.items.length) return scenes
  const { items: [head, ...rest], participants, ...header } = second
  const next = [...scenes]
  next.splice(index, 2, {
    ...first, participants: [...first.participants ?? [], ...participants ?? []],
    items: [...first.items, { ...head, joined: [header, ...head.joined ?? []] }, ...rest],
  })
  return next
}
