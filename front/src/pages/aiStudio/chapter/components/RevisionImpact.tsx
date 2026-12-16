import { useEffect, useState } from 'react'
import { StudioChaptersService, type ChapterUpdate, type SourceIdentity, type SourceClassification } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { AutomaticReading } from './ReferenceReader'

/** 与保存共用同一只读预演。输入变化立即隐藏过期结果，不发起分析任务。 */
export function useRevisionPreview(chapterId: string | undefined, draft?: ChapterUpdate) {
  const basis = draft && JSON.stringify(draft)
  const [preview, setPreview] = useState<{ chapterId: string; basis: string; reading?: AutomaticReading }>()
  useEffect(() => {
    if (!chapterId || !basis) return
    let active = true
    const timer = setTimeout(async () => {
      try {
        const response = await StudioChaptersService.chapterIdentityPreview({ chapterId, requestBody: JSON.parse(basis) })
        if (active) setPreview({ chapterId, basis, reading: response.data?.understanding })
      } catch {
        if (active) setPreview({ chapterId, basis })
      }
    }, 300)
    return () => { active = false; clearTimeout(timer) }
  }, [chapterId, basis])
  return preview && preview.chapterId === chapterId && preview.basis === basis ? preview : undefined
}

type ImpactProps = {
  reading: AutomaticReading & { needs_update?: boolean; analyzed?: boolean }; identities: SourceIdentity[]; classifications: SourceClassification[]
}

export function reviewItems({ reading, identities, classifications }: ImpactProps) {
  const automatic = [...reading.events ?? [], ...reading.features ?? [], ...reading.references ?? [], ...reading.mentions ?? []]
  const manual = identities.flatMap(person => [person, ...person.aliases ?? [], ...person.references ?? []])
  const stale = [...automatic, ...manual, ...classifications].filter(row => row.needs_review)
  const questions = [...reading.mentions ?? [], ...classifications].filter(row => row.question && !row.needs_review)
  return { stale, questions }
}

export function RevisionImpact(props: ImpactProps) {
  const uiText = useUiText()
  const { reading } = props
  const { stale, questions } = reviewItems(props)
  return <details>
    <summary><strong>{uiText('改稿影响')}</strong> · {uiText(reading.needs_update ? '待更新' : reading.analyzed ? '已完成' : '未完成')} · {uiText('待核对')} {stale.length + questions.length}</summary>
    <div style={{ maxHeight: 140, overflowY: 'auto' }}>
      {stale.map((row, index) => <div key={index}>{row.start + 1} · {row.excerpt}</div>)}
      {questions.map(row => <div key={row.start}>{row.excerpt} · {row.question}</div>)}
    </div>
  </details>
}
