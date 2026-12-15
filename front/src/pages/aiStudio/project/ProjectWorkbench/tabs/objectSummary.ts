import { useMemo } from 'react'
import type { AdoptedObject, DraftRead, SourceSpan } from '../../../../../services/generated'

export function reliableExcerpt(chars: string[], span?: SourceSpan | null, excerpt?: string | null, scene?: SourceSpan) {
  const start = scene?.start ?? 0
  return !!span && !!excerpt?.trim() && Number.isInteger(span.start) && Number.isInteger(span.end) &&
    span.start >= 0 && span.start < span.end && start + span.end <= (scene?.end ?? chars.length) &&
    chars.slice(start + span.start, start + span.end).join('') === excerpt
}

/** 同一章的原文只按 Unicode 字符拆分一次。候选选段以本场起点为零。 */
export function useObjectSummary(draft: DraftRead) {
  const chars = useMemo(() => Array.from(draft.raw_text), [draft.raw_text])
  return (sceneId: string, item: AdoptedObject, profile?: string | null) => {
    const scene = draft.scenes.find(row => row.id === sceneId)
    const excerpt = scene && reliableExcerpt(chars, item.span, item.excerpt, scene.span) ? item.excerpt : ''
    return { excerpt, description: item.description.trim() || profile?.trim() || excerpt }
  }
}
