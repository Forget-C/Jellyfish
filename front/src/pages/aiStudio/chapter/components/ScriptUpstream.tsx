import { Button } from 'antd'
import { useState } from 'react'
import type { ScriptDraft, ScriptLink, SourceIdentity, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { AutomaticReading } from './ReferenceReader'
import { withPieces } from './scriptCuts'

function lines(text: string) {
  let start = 0
  return text.split('\n').map(excerpt => {
    const row = { start, end: start + Array.from(excerpt).length, excerpt }
    start = row.end + 1
    return row
  })
}

// 两稿中均唯一的整行可以平移坐标。重复行与改写只供对照，不能自动替换出处。
export function compareScriptSource(original: string, raw: string) {
  const before = lines(original)
  const after = lines(raw)
  const index = (rows: typeof before) => {
    const found = new Map<string, typeof before[number] | null>()
    for (const row of rows) found.set(row.excerpt, found.has(row.excerpt) ? null : row)
    return found
  }
  const old = index(before)
  const latest = index(after)
  const relocate = <T extends SourceSpan>(link: T): T | undefined => {
    if (original === raw) return link
    let left = 0, right = before.length
    while (left + 1 < right) {
      const middle = Math.floor((left + right) / 2)
      if (before[middle].start <= link.start) left = middle
      else right = middle
    }
    const row = before[left]
    if (row.end < link.end || !old.get(row.excerpt)) return
    const current = latest.get(row.excerpt)
    if (!current) return
    const delta = current.start - row.start
    return { ...link, start: link.start + delta, end: link.end + delta }
  }
  const additions = after.filter(row => row.excerpt.trim() && (!old.has(row.excerpt) || !latest.get(row.excerpt)))
  return { relocate, additions }
}

type Props = {
  version: string
  original: string
  raw: string
  draft: ScriptDraft
  reading?: AutomaticReading | null
  identities: SourceIdentity[]
  locate: (span: SourceSpan) => void
}

export function ScriptUpstream({ version, original, raw, draft, reading, identities, locate }: Props) {
  const t = useUiText()
  const [open, show] = useState(false)
  const proof = withPieces(draft).conversion
  const { relocate, additions } = compareScriptSource(original, raw)
  const refs = [...identities.flatMap(person => person.references?.map(ref => ({
    ...ref, targets: ref.targets ?? [person.id], role_id: undefined,
  })) ?? []), ...reading?.references ?? []]
  const people = new Map([...identities, ...reading?.identity_reading?.identities ?? []].map(row => [row.id, row]))
  const describe = (ids?: string[] | null) => ids?.map(id => people.get(id)?.name ?? id).join('、') || t('待核对')
  const changes = proof?.references.flatMap(ref => {
    const span = relocate({ start: ref.start, end: ref.end })
    if (!span) return []
    const match = refs.find(row => row.start === span.start && row.end === span.end)
    const changed = !match || match.needs_review || JSON.stringify(match.targets) !== JSON.stringify(ref.targets)
      || (match.role_id ?? null) !== (ref.role_id ?? null) || (match.certainty ?? '已确定') !== (ref.certainty ?? '已确定')
      || !!match.concealed !== !!ref.concealed || match.targets?.some(id => !people.has(id) || people.get(id)?.needs_review)
    return changed ? [{ start: ref.start, end: ref.end, before: describe(ref.targets), after: describe(match?.targets) }] : []
  }) ?? []
  const updates = draft.scenes.flatMap(scene => scene.items.flatMap(item => item.upstream ? [item.upstream] : []))
  if (original === raw && !changes.length && !updates.length) return null
  const affected = (link: ScriptLink) => changes.find(ref => ref.start < link.end && ref.end > link.start)
  const positions = new Map(draft.scenes.flatMap((scene, i) => [scene, ...scene.items].map(row => [row.id, i + 1] as const)))
  const impacted = new Set(proof?.links.filter(link => !relocate(link) || affected(link)).map(link => link.target))
  const related = [
    ...proof?.continuity?.map(row => [row.source, row.target]) ?? [],
    ...proof?.events?.map(row => row.targets) ?? [],
    ...proof?.relations?.map(row => row.targets) ?? [],
  ].filter(ids => ids.length > 1 && ids.some(id => impacted.has(id)))
  return <section aria-label={t('核对上游变化')} className="chapter-source-card">
    <Button aria-expanded={open} onClick={() => show(!open)}>{t('核对上游变化')}</Button>
    {open && <div style={{ maxHeight: '32vh', overflow: 'auto' }}>
      <p>{t('保留采用时的剧本和出处。同文不能证明原义未变，大范围改稿的间接影响需人工核对。')}</p>
      {updates.map(update => update.links.map((link, index) => <p key={link.target + index}>
        {t('本项采用的新出处')} · [{link.start},{link.end}) {link.excerpt} · {
          update.source_version === version ? t('最新原文') : t('版本变化，请重新核对')}
      </p>))}
      {proof?.links.map((link, i) => {
        const current = relocate(link)
        const scene = positions.get(link.target)
        const reference = affected(link)
        if (current?.start === link.start && !reference) return null
        return <p key={i}>
          {scene && t('第 {{count}} 场', { count: scene })} · [{link.start},{link.end}) {link.excerpt} · {
            reference ? t('指代变化或待核对') + ' · ' + reference.before + ' → ' + reference.after : !current ? t('原处已删除、改写或无法唯一定位') : t('位置变化')}
          {current && <Button type="link" onClick={() => locate(current)}>{t('最新原文')} [{current.start},{current.end})</Button>}
        </p>
      })}
      {related.map((ids, index) => <p key={index}>{t('关联承接需核对')} · {draft.scenes.flatMap(scene =>
        scene.items.filter(item => ids.includes(item.id)).map(item => item.text)).join(' → ')}</p>)}
      {additions.map(row => <p key={row.start}>{t('新增、改写或重复 · 尚未转换或待核对')} · {row.excerpt}
        <Button type="link" onClick={() => locate(row)}>{t('最新原文')} [{row.start},{row.end})</Button>
      </p>)}
    </div>}
  </section>
}
