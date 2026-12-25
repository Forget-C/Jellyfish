import { Alert, Button, Modal } from 'antd'
import { useState } from 'react'
import { useUiText } from '../../../../uiText'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { StudioChaptersService, type BatchChapter, type ProjectDifference } from '../../../../services/generated'
import { ProjectDifferenceReview } from './ChapterProjectDifferences'

/** 同一目标的相同项目依据只汇总一次，章内原句和所指仍分别核对。 */
export function ChapterBatchReview({ rows, readOnly }: { rows: BatchChapter[]; readOnly: boolean }) {
  const t = useUiText()
  const [items, setItems] = useState<ProjectDifference[]>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const groups = new Map<string, { basis: string; chapters: Map<string, string> }>()
  for (const q of rows.flatMap(row => row.questions)) {
    const key = JSON.stringify([q.target, q.current])
    const group = groups.get(key) ?? { basis: q.current, chapters: new Map() }
    group.chapters.set(q.chapter_id, q.title)
    groups.set(key, group)
  }
  const saved = rows.filter(row => row.saved)
  async function review() {
    setLoading(true)
    setError('')
    try {
      const suggestions: ProjectDifference[] = []
      for (const row of saved) {
        const chapterId = row.questions[0].chapter_id
        const { data } = await StudioChaptersService.chapterProjectDifferences({ chapterId })
        suggestions.push(...(data ?? []).filter(item => row.questions.some(q => q.owner === item.owner || q.owner === item.role?.local_id)))
      }
      setItems(suggestions)
    } catch (reason) {
      setItems(undefined)
      setError(apiErrorMessage(reason))
    } finally {
      setLoading(false)
    }
  }
  return <>
    {[...groups].map(([key, group]) => group.chapters.size > 1 && <p key={key}>
      {t('共同依据')} · {group.basis} · {group.chapters.size} {t('章')} · {[...group.chapters.values()].join('、')}
    </p>)}
    {!!saved.length && <>
      <p>{t('项目更新需另行确认。若影响其他章，请重开旧章影响并重新选章。')}</p>
      <Button disabled={readOnly} loading={loading} onClick={() => void review()}>{t('核对已保存章的项目更新')}</Button>
    </>}
    {error && <Alert type="warning" message={error} />}
    {items && !readOnly && <Modal title={t('批次项目更新')} open width={760} footer={null} onCancel={() => setItems(undefined)}>
      <Button loading={loading} onClick={() => void review()}>{t('重新核对当前建议')}</Button>
      {items.length ? <ProjectDifferenceReview items={items} refresh={review} onUnavailable={() => { setItems([]); void review() }} /> : t('暂无章节建议')}
    </Modal>}
  </>
}
