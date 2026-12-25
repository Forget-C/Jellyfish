import { Button } from 'antd'
import { ListComparison } from '../../../../components/ListComparison'
import type { IdentityImpact, ReferenceEvidence, RoleEdit, SourceReference } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { AutomaticReading } from './ReferenceReader'

type Person = ReferenceEvidence & {
  id: string; name: string; roles?: RoleEdit[]; references?: SourceReference[]
  aliases?: (ReferenceEvidence & { conditions?: string | Record<string, string> })[]
  evidence?: (ReferenceEvidence & { reason: string })[]
}
type Detail = ReferenceEvidence & { owner: string; kind: string; detail: string }
type Reading = AutomaticReading & {
  split_questions?: ReferenceEvidence[]
  project_matches?: (ReferenceEvidence & { owner: string; project_identity_id: string })[]
  confirmations?: (ReferenceEvidence & { owner: string; name: string })[]
  identity_reading?: { comparisons?: (ReferenceEvidence & { basis: string; reason: string })[] }
}

/** 逐项对照原归属与保留身份。只以章节接口返回的编号关联，不按姓名推测项目对应。 */
export function MergeImpact({ impact, reading: original, splitTarget, locate }: {
  splitTarget?: string; impact: IdentityImpact; reading?: Reading | null; locate: (row: ReferenceEvidence) => void
}) {
  const t = useUiText()
  const reading: Reading = splitTarget ? impact.understanding : original ?? {}
  const first = impact.evidence[0] as Person
  const people: Person[] = splitTarget
    ? [...impact.understanding.identities ?? [], ...reading.identity_reading?.identities ?? []]
      .filter(row => row.id === first.id || row.id === splitTarget)
    : impact.evidence
  const target = people[1] ?? first
  const rows: Detail[] = []
  for (const person of people) {
    const owner = splitTarget ? person.name + ' #' + (person.start + 1) : person.name
    const add = (row: ReferenceEvidence, kind: string, detail = '', pending = false) =>
      rows.push({ ...row, owner: pending ? t('待核对') : owner, kind, detail })
    add(person, t('故事身份'))
    for (const item of person.aliases ?? []) {
      const conditions = item.conditions
      add(item, t('称谓'), typeof conditions === 'string' ? conditions : Object.values(conditions ?? {}).join('、'))
    }
    for (const item of person.evidence ?? []) add(item, t('原文依据'), item.reason)
    for (const role of reading?.story_roles?.[person.id]?.roles ?? person.roles ?? []) {
      add(role, t('故事角色'), [role.name, role.scope, ...role.traits ?? []].join(' · '))
    }
    for (const item of reading?.mentions ?? []) if (item.identity_id === person.id) add(item, t('原文提及'))
    for (const item of reading?.source_mentions ?? []) {
      for (const candidate of item.candidates.filter(c => c.target === person.id)) {
        add(item, t('原文提及'), [candidate.reason, item.question?.impact].filter(Boolean).join(' · '), !!item.question)
        add(candidate.evidence, t('原文依据'), candidate.uncertainty)
      }
    }
    for (const ref of [...person.references ?? [], ...reading?.references ?? []]) {
      if (splitTarget && ref.needs_review && person.references?.includes(ref as SourceReference)) {
        add(ref, t('逐处指代'), ref.reason, true)
      } else if ((ref.targets ?? [person.id]).includes(person.id) || ref.excluded?.includes(person.id)
        || ('candidates' in ref && Array.isArray(ref.candidates) && ref.candidates.includes(person.id))) {
        add(ref, t('逐处指代'), [ref.certainty, ref.reason].filter(Boolean).join(' · '))
      }
    }
    for (const item of reading?.confirmations ?? []) if (item.owner === person.id) add(item, t('人工确认'), item.name)
    for (const item of reading?.project_matches ?? []) {
      if (item.owner === person.id) add(item, t('项目对应'), item.project_identity_id)
    }
    const summary = reading?.summaries?.[person.id]
    // 自动身份可能没有摘要。已定位的参与者按身份编号展示，避免把同名者的行动并入预览。
    reading?.events?.forEach((event, index) => {
      const participants = event.participants.filter(row => row.identity_id === person.id)
      if (participants.length) {
        add(event, t('剧情事件'), event.action, event.needs_review || participants.some(row => row.identity_id && row.needs_review))
      } else if (summary?.events?.includes(index) && event.participants.every(row => !row.identity_id)) {
        add(event, t('剧情事件'), event.action)
      }
    })
    for (const i of Object.values(summary?.features ?? {}).flat()) {
      const feature = reading?.features?.[i]
      if (feature) add(feature, t('特征'), feature.detail)
    }
  }
  if (splitTarget) {
    for (const row of [...reading.references?.filter(r => r.needs_review && original?.references?.some(
      ref => ref.start === r.start && ref.end === r.end && ref.targets?.includes(first.id))) ?? [],
      ...reading.identity_reading?.questions?.slice(original?.identity_reading?.questions?.length ?? 0) ?? [],
      ...impact.understanding.split_questions?.slice(original?.split_questions?.length ?? 0) ?? []]) {
      rows.push({ ...row, owner: t('待核对'), kind: t('待核对'), detail: row.reason })
    }
  }
  const entries = (after: boolean) => rows.map(row => ({
    location: [row.kind, splitTarget ? (after ? row.owner : first.name) : (after ? target.name : row.owner), '#' + (row.start + 1)].join(' · '),
    content: [row.excerpt, row.detail].filter(Boolean).join(' · '),
  }))
  return <>
    <ListComparison scope={t(splitTarget ? '拆分身份' : '合并身份')} beforeLabel={t('调整前')} afterLabel={t('调整后')}
      groups={[{ id: target.id, subject: people.map(p => p.name).join(' → '), change: impact.reason,
        before: entries(false), after: entries(true) }]} />
    <p>{t('仅调整本章归属，项目身份、制作对象与已有方案保持不变。')}</p>
    {rows.map((row, i) => <p key={i}>{row.owner} · {row.kind} · {row.detail}
      <Button type="link" disabled={row.needs_review && !splitTarget} onClick={() => locate(row)}>#{row.start + 1}「{row.excerpt}」</Button>
    </p>)}
    {reading?.identity_reading?.comparisons?.map((row, i) => <p key={i}>{row.basis} · {row.reason}
      <Button type="link" disabled={row.needs_review && !splitTarget} onClick={() => locate(row)}>#{row.start + 1}「{row.excerpt}」</Button>
    </p>)}
  </>
}
