import type { ReferenceEvidence, SourceExplanation, SourceClassification, SourceIdentity } from '../../../../services/generated'

const significant = (text: string) => text.replace(/[\s\p{P}]/gu, '')

// 在仅排版、标点变化时，按正文字符的原序号找回完全相同的重复段落。
function indexText(raw: string) {
  const chars = Array.from(raw)
  const offsets: number[] = []
  const order = chars.map((char, i) => {
    const index = offsets.length
    if (significant(char)) offsets.push(i)
    return index
  })
  return { chars, offsets, order, content: significant(raw) }
}

/** 保留上次可靠的定位基准，逐字输入中暂时删掉的摘录仍可在改回时找回。 */
export function sourceRelocation() {
  const anchors = new WeakMap<ReferenceEvidence, { raw: string; span: ReferenceEvidence }>()
  const notes = new WeakMap<SourceExplanation, ReferenceEvidence>()
  return (before: string, after: string, identities: SourceIdentity[], classifications: SourceClassification[],
    explanations: SourceExplanation[], version: string) => {
    const current = indexText(after)
    const next = current.chars
    const previous = new Map<string, ReturnType<typeof indexText>>()
    function move<T extends ReferenceEvidence>(row: T): T {
      const original = anchors.get(row)
      if (!original && row.needs_review) return { ...row }
      const basis = original ?? { raw: before, span: row }
      const source = previous.get(basis.raw) ?? indexText(basis.raw)
      previous.set(basis.raw, source)
      const prior = source.chars
      const { start, end, excerpt } = basis.span
      if (prior.slice(start, end).join('') !== excerpt) return { ...row, needs_review: true }
      if (source.content === current.content && significant(prior[start]) && significant(prior[end - 1])) {
        const first = current.offsets[source.order[start]]
        const last = current.offsets[source.order[end - 1]] + 1
        const result = { ...row, start: first, end: last, excerpt: next.slice(first, last).join(''), needs_review: undefined }
        anchors.set(result, basis)
        return result
      }
      // 比较前一动作的主体与动作，避免只看句尾时把换人误当成平移。
      const context = prior.slice(Math.max(0, start - 128), start).join('')
      const event = context.split(/[。！？!?；;\n]/u).map(significant).filter(Boolean).pop() ?? ''
      const left = event.length >= 4 ? event : significant(context).slice(-4)
      const right = significant(prior.slice(end, end + 24).join('')).slice(0, 3)
      const candidates = []
      for (let i = 0; i < next.length; i++) {
        if (next[i] !== prior[start] || next.slice(i, i + end - start).join('') !== excerpt) continue
        const head = significant(next.slice(Math.max(0, i - 128), i).join(''))
        const tail = significant(next.slice(i + end - start, i + end - start + 24).join(''))
        if (head.endsWith(left) && tail.startsWith(right)) candidates.push(i)
      }
      const offset = basis.raw === after ? start : candidates.length === 1 ? candidates[0] : undefined
      const result = offset === undefined ? { ...row, needs_review: true } : { ...row, needs_review: undefined, start: offset, end: offset + end - start }
      anchors.set(result, basis)
      return result
    }
    return {
      explanations: explanations.map(note => {
        const { start, end, excerpt } = note
        if (!excerpt || typeof start !== 'number' || typeof end !== 'number') return note
        const original = notes.get(note)
        if (!original && (!version || note.source_version !== version)) return note
        const moved = move(original ?? { start, end, excerpt })
        const result = { ...note, excerpt: moved.excerpt, start: moved.start, end: moved.end, source_version: '' }
        notes.set(result, moved)
        return result
      }),
      bind: (note: SourceExplanation, hash: string) => {
        const result = { ...note, source_version: hash }
        const anchor = notes.get(note)
        if (anchor) notes.set(result, anchor)
        return result
      },
      canBind: (note: SourceExplanation) => {
        const anchor = notes.get(note)
        return anchor && !anchor.needs_review
      },
      classifications: classifications.map(move),
      identities: identities.map(identity => {
        const item = move(identity)
        if (item.aliases) item.aliases = item.aliases.map(move)
        if (item.references) item.references = item.references.map(ref => {
          const updated = move(ref)
          if (ref.evidence) updated.evidence = ref.evidence.map(move)
          return updated
        })
        return item
      }),
    }
  }
}
