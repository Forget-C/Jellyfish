import { Alert, Button, Space } from 'antd'
import { useEffect, useState } from 'react'
import { useUiText } from '../../../../uiText'
import { useIdentityStore } from '../../../../store/useCurrentUser'
import { workDraftPrefix } from '../../../../store/workDraft'
import { hasLegacyChapter } from './chapterDraft'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { StudioChaptersService, type ChapterImpact } from '../../../../services/generated'
import { useToolAdmission } from '../../directing/StoryboardToolAdmission'

type Props = {
  started: () => void
  projectId: string
  localChapter?: string
  selected: ChapterImpact[]
  change: (next: ChapterImpact[]) => void
  edit: (chapterId: string) => void
}

export function ChapterBatchScope({ selected, change, projectId, localChapter, edit, started }: Props) {
  const t = useUiText()
  const admission = useToolAdmission()
  const [confirmed, setConfirmed] = useState<{ rows: ChapterImpact[]; id: string }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function start() {
    if (!confirmed || busy) return
    setBusy(true)
    setError('')
    try {
      await StudioChaptersService.startChapterBatch({
        projectId, requestBody: { request_id: confirmed.id, questions: confirmed.rows },
      })
      started()
    } catch (reason) { setError(apiErrorMessage(reason)) }
    finally { setBusy(false) }
  }
  const user = useIdentityStore(state => state.user)
  const [formal, setFormal] = useState<string[]>([])
  // 只检查当前主体、项目、实例的暂存键，不取其他窗口的输入。
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key && !event.key.startsWith('jellyfish:chapter:')) return
      setConfirmed(undefined)
      setFormal([])
    }
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [])
  const chapters = [...new Map(selected.map(row => [row.chapter_id, row])).values()]
  const drafts = chapters.filter(({ chapter_id, scope }) => {
    if (!user || localChapter === chapter_id) return true
    try {
      const key = workDraftPrefix('chapter', user, projectId, scope.instance) + 'edit:' + chapter_id
      return key in localStorage || hasLegacyChapter(key, projectId, chapter_id)
    } catch { return true }
  }).map(row => row.chapter_id)
  const pending = drafts.some(id => !formal.includes(id))
  const { task, operation } = selected[0].scope.limits
  const limits = (values: Record<string, number>) => t(
    '{{requests}} 次请求、{{tools}} 次工具、{{corrections}} 次修正、{{seconds}} 秒，输入 {{input}}、输出 {{output}} Token', values)
  return <section>
    <h3>{t('已选 {{chapters}} 章 · {{questions}} 个问题', { chapters: chapters.length, questions: selected.length })}</h3>
    {chapters.map(({ chapter_id, title, history_id, scope }) => <article key={chapter_id} className="project-outline-chapter">
      <strong>{title} · {t('正式版本')} #{history_id} · {scope.characters} {t('字')}</strong>
      {selected.filter(row => row.chapter_id === chapter_id).map(row =>
        <p key={JSON.stringify([row.owner, row.target, row.question])}>{row.name} · {row.question} · {row.current}</p>)}
      <p>{t('复用已有身份线索 {{identities}} 项，保护人工决定 {{decisions}} 项和项目关联 {{links}} 项', {
        identities: scope.identities, decisions: scope.decisions, links: scope.links,
      })}</p>
      {drafts.includes(chapter_id) && (formal.includes(chapter_id)
        ? <p>{t('已选正式稿，本机稿保留')}</p>
        : <Alert type="warning" message={t('检测到本机稿或无法核实，请选择如何处理')} description={<Space wrap>
          <Button onClick={() => edit(chapter_id)}>{t('先去保存')}</Button>
          <Button onClick={() => setFormal([...formal, chapter_id])}>{t('使用正式稿')}</Button>
        </Space>} />)}
      <Button size="small" onClick={() => change(selected.filter(row => row.chapter_id !== chapter_id))}>{t('排除此章')}</Button>
    </article>)}
    <p>{t('身份和阶段可能有跨段指代，需要重读所选章的正式全文。只核对所选问题及获准依据，不使用本机稿，不自动保存或启动下一批。')}</p>
    <p>{t('预计 {{count}} 个任务，重读 {{characters}} 字，费用未知', {
      count: chapters.length, characters: chapters.reduce((sum, row) => sum + row.scope.characters, 0),
    })}</p>
    <p>{t('每章上限')} · {limits(task)}</p>
    <p>{t('整批上限')} · {limits(operation)}</p>
    {admission.reason && <Alert type="warning" message={t(admission.reason)} />}
    {error && <Alert type="error" message={error} />}
    <Space wrap>
      {confirmed?.rows === selected && !pending && admission.reason === '' ? <Button type="primary" loading={busy} onClick={start}>{t('开始核对')}</Button>
        : <Button type="primary" disabled={!user || pending || admission.reason !== ''} onClick={() => setConfirmed({ rows: selected, id: crypto.randomUUID() })}>{t('确认范围')}</Button>}
      <Button disabled={busy} onClick={() => change([])}>{t('取消选择')}</Button>
    </Space>
  </section>
}
