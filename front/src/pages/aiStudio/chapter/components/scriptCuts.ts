import type { ScriptDraft, ScriptItem_Input as ScriptItem } from '../../../../services/generated'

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
  return { ...draft, conversion: { ...proof, links } }
}

// 浏览器选择为 UTF-16，原文以码点计数。已改写的原句没有可靠的自动切点。
export function splitItem(item: ScriptItem, offset: number, proof: ScriptDraft['conversion']) {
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
  const attributes = item.attributes?.speaker ? { speaker: item.attributes.speaker } : undefined
  return [
    { ...item, text, piece: range && { original, start, end: boundary } },
    { ...item, revision: undefined, id: crypto.randomUUID(), text: rest, attributes, joined: [], piece: range && { original, start: boundary, end } },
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
