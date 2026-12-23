import type { ReferenceEvidence, SourceExplanation, SourceClassification, SourceIdentity } from '../../../../services/generated'

// 保留相邻句及分隔符。实际换行、断句、引号都参与核对，视觉折行不进入正文。
function context(chars: string[], start: number, end: number) {
  const left = chars.slice(Math.max(0, start - 256), start).join('')
  const right = chars.slice(end, end + 256).join('')
  const boundary = /([。！？!?；;\r\n]+)/u
  return [left.trimStart().split(boundary).slice(-3).join(''), right.split(boundary).slice(0, 3).join('')]
}

/** 保留上次可靠的定位基准，逐字输入中暂时删掉的摘录仍可在改回时找回。 */
export function sourceRelocation() {
  const anchors = new WeakMap<ReferenceEvidence, { raw: string; span: ReferenceEvidence }>()
  const notes = new WeakMap<SourceExplanation, { span: ReferenceEvidence; original: SourceExplanation }>()
  return (before: string, after: string, identities: SourceIdentity[], classifications: SourceClassification[],
    explanations: SourceExplanation[], version: string) => {
    const next = Array.from(after)
    const previous = new Map<string, string[]>()
    function move<T extends ReferenceEvidence>(row: T): T {
      const original = anchors.get(row)
      if (!original && row.needs_review) return { ...row }
      const basis = original ?? { raw: before, span: row }
      const prior = previous.get(basis.raw) ?? Array.from(basis.raw)
      previous.set(basis.raw, prior)
      const { start, end, excerpt } = basis.span
      if (prior.slice(start, end).join('') !== excerpt) return { ...row, needs_review: true }
      if (basis.raw === after || (/[。！？!?]$/u.test(basis.raw) && after.startsWith(basis.raw)
        && !after.includes(excerpt, basis.raw.length))) {
        // 句尾续写后撤回仍按续写前定位，避免把临时新增的下一句当作必要上下文。
        const result = { ...row, start, end, excerpt, needs_review: undefined }
        anchors.set(result, basis)
        return result
      }
      const [left, right] = context(prior, start, end)
      const candidates = []
      for (let i = 0; i < next.length; i++) {
        if (next[i] !== prior[start] || next.slice(i, i + end - start).join('') !== excerpt) continue
        const [head, tail] = context(next, i, i + end - start)
        if (head === left && tail === right) candidates.push(i)
      }
      const offset = candidates.length === 1 ? candidates[0] : undefined
      const result = offset === undefined ? { ...row, start, end, excerpt, needs_review: true }
        : { ...row, needs_review: undefined, start: offset, end: offset + end - start }
      anchors.set(result, basis)
      return result
    }
    return {
      explanations: explanations.map(note => {
        const { start, end, excerpt } = note
        if (!excerpt || typeof start !== 'number' || typeof end !== 'number') return note
        const original = notes.get(note)
        if (!original && (!version || note.source_version !== version)) return note
        const moved = move(original?.span ?? { start, end, excerpt })
        // 平移只恢复坐标。本轮撤回所有正文修改时，恢复原解释的确认状态。
        const prior = original?.original ?? note
        const result = { ...note, policy_version: undefined, excerpt: moved.excerpt, start: moved.start, end: moved.end, source_version: '' }
        notes.set(result, { span: moved, original: prior })
        return result
      }),
      bind: (note: SourceExplanation, hash: string) => {
        const anchor = notes.get(note)
        if (anchor?.original.source_version === hash) return anchor.original
        const result = { ...note, source_version: hash }
        if (anchor) notes.set(result, anchor)
        return result
      },
      canBind: (note: SourceExplanation) => {
        const anchor = notes.get(note)
        return anchor && !anchor.span.needs_review
      },
      classifications: classifications.map(move),
      identities: identities.map(identity => {
        const item = move(identity)
        if (item.aliases) item.aliases = item.aliases.map(move)
        if (item.references) item.references = item.references.map(ref => {
          const updated = move(ref)
          if (ref.evidence) {
            updated.evidence = ref.evidence.map(move)
            const original = anchors.get(updated)?.span ?? ref
            if (updated.evidence.some((row, i) => {
              const prior = anchors.get(row)?.span ?? ref.evidence![i]
              return row.needs_review || (prior.start < original.start) !== (row.start < updated.start)
            })) updated.needs_review = true
          }
          return updated
        })
        return item
      }),
    }
  }
}
