import { Button, Modal, Space } from 'antd'
import { useEffect, useState } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import { StudioChaptersService, type ProjectDifference } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { StoryReviewItems } from '../../project/ProjectWorkbench/tabs/StoryReviewItems'
import catalog from '../../storyFields.json'

const changed = (item: ProjectDifference) => !['一致', '追加出处'].includes(item.kind)

/** 两处可复用同一批已保存的具体值。收起一致项，不把查看当作提交。 */
export function ProjectDifferenceReview({ items }: { items: ProjectDifference[] }) {
  const t = useUiText()
  const changes = items.filter(changed)
  const same = items.filter(item => !changed(item))
  const labels: Record<string, string> = { aliases: '称谓', kind: '主类型', identity: '身份', relation: '关系' }
  const title = (item: ProjectDifference) => [item.name, t(item.kind),
    t(catalog.fields[item.field as keyof typeof catalog.fields]?.label ?? labels[item.field] ?? item.field)].join(' · ')
  const render = (item: ProjectDifference) => <article key={JSON.stringify(item)} style={{ overflowWrap: 'anywhere' }}>
    <TextComparison title={title(item)} subject={t(item.reason)} beforeLabel={t('已有值')} afterLabel={t('本章发现')}
      state={{ before: item.before.join('、'), after: item.value }} />
    <p>{t('本章出处')} · #{item.start + 1}「{item.excerpt}」</p>
    <p>{t('适用条件')} · {Object.values(item.conditions ?? {}).join('、') || t('未注明')}</p>
    <p>{t('项目依据')} · {item.support?.join('、') || t('暂无')}</p>
    <p>{t('反证')} · {item.against?.join('、') || t('暂无')}</p>
    <p>{t('影响')} · {t(item.impact)}</p>
  </article>
  return <Space direction="vertical" style={{ width: '100%' }}>
    <p>{t('仅核对正式保存的章稿。需要新的语义判断时，请主动发起分析。')}</p>
    <StoryReviewItems items={changes} title={title} summary={changes.map(title).join('、')}>{render}</StoryReviewItems>
    {same.length > 0 && <details open={!changes.length}><summary>{t('一致项')}</summary>{same.map(render)}</details>}
  </Space>
}

export function ChapterProjectDifferences({ chapterId }: { chapterId: string }) {
  const t = useUiText()
  const [items, setItems] = useState<ProjectDifference[]>([])
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    const request = StudioChaptersService.chapterProjectDifferences({ chapterId })
    request.then(({ data }) => { if (active) setItems(data ?? []) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false; request.cancel() }
  }, [chapterId])
  const [busy, setBusy] = useState(false)
  const review = async () => {
    setBusy(true)
    try {
      const { data } = await StudioChaptersService.chapterProjectDifferences({ chapterId })
      setItems(data ?? [])
      setOpen(true)
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }
  if (failed) return <span>{t('暂时无法核对项目资料')}</span>
  if (!items.length) return null
  const count = items.filter(changed).length
  return <>
    <Button loading={busy} onClick={() => void review()}>{count ? t('查看差异') + ' · ' + count : t('查看一致项')}</Button>
    <Modal destroyOnHidden title={t('项目资料核对')} open={open} width={760} footer={null} onCancel={() => setOpen(false)}>
      {open && <ProjectDifferenceReview items={items} />}
    </Modal>
  </>
}
