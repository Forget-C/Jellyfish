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
  project_matches?: (ReferenceEvidence & { owner: string; project_identity_id: string })[]
  confirmations?: (ReferenceEvidence & { owner: string; name: string })[]
  identity_reading?: { comparisons?: (ReferenceEvidence & { basis: string; reason: string })[] }
}

/** 逐项对照原归属与保留身份。只以章节接口返回的编号关联，不按姓名推测项目对应。 */
export function MergeImpact({ impact, reading, locate }: {
  impact: IdentityImpact; reading?: Reading | null; locate: (row: ReferenceEvidence) => void
}) {
  const t = useUiText()
  const people = impact.evidence as Person[]
  const [, target] = people
  const rows: Detail[] = []
  for (const person of people) {
    const add = (row: ReferenceEvidence, kind: string, detail = '') =>
      rows.push({ ...row, owner: person.name, kind, detail })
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
        add(item, t('原文提及'), candidate.reason)
        add(candidate.evidence, t('原文依据'), candidate.uncertainty)
      }
    }
    for (const ref of [...person.references ?? [], ...reading?.references ?? []]) {
      if ((ref.targets ?? [person.id]).includes(person.id) || ref.excluded?.includes(person.id)
        || ('candidates' in ref && Array.isArray(ref.candidates) && ref.candidates.includes(person.id))) {
        add(ref, t('逐处指代'), [ref.certainty, ref.reason].filter(Boolean).join(' · '))
      }
    }
    for (const item of reading?.confirmations ?? []) if (item.owner === person.id) add(item, t('人工确认'), item.name)
    for (const item of reading?.project_matches ?? []) {
      if (item.owner === person.id) add(item, t('项目对应'), item.project_identity_id)
    }
    const summary = reading?.summaries?.[person.id]
    for (const i of summary?.events ?? []) {
      const event = reading?.events?.[i]
      if (event) add(event, t('剧情事件'), event.action)
    }
    for (const i of Object.values(summary?.features ?? {}).flat()) {
      const feature = reading?.features?.[i]
      if (feature) add(feature, t('特征'), feature.detail)
    }
  }
  const entries = (after: boolean) => rows.map(row => ({
    location: [row.kind, after ? target.name : row.owner, '#' + (row.start + 1)].join(' · '),
    content: [row.excerpt, row.detail].filter(Boolean).join(' · '),
  }))
  return <>
    <ListComparison scope={t('合并身份')} beforeLabel={t('调整前')} afterLabel={t('调整后')}
      groups={[{ id: target.id, subject: people.map(p => p.name).join(' → '), change: impact.reason,
        before: entries(false), after: entries(true) }]} />
    <p>{t('仅调整本章归属，项目身份、制作对象与已有方案保持不变。')}</p>
    {rows.map((row, i) => <p key={i}>{row.kind} · {row.detail}
      <Button type="link" disabled={row.needs_review} onClick={() => locate(row)}>#{row.start + 1}「{row.excerpt}」</Button>
    </p>)}
    {reading?.identity_reading?.comparisons?.map((row, i) => <p key={i}>{row.basis} · {row.reason}
      <Button type="link" disabled={row.needs_review} onClick={() => locate(row)}>#{row.start + 1}「{row.excerpt}」</Button>
    </p>)}
  </>
}
