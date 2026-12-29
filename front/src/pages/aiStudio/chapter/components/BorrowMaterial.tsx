import { Alert, Button, Space } from 'antd'
import { useState } from 'react'
import { StudioChaptersService as Chapters, StudioGenerationCanvasesService as Canvases, type PlanDiscussion } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

type Borrow = NonNullable<PlanDiscussion['borrow']>
type Choice = { label: string, ref: Borrow }
type Option = { id: string, name: string }

/** 按需展开一个来源。只把所选位置交给助手，正文由服务端再次核对。 */
export function BorrowMaterial({ chapterId, busy, choose }: {
  chapterId: string, busy: boolean, choose: (value?: Borrow | null) => void
}) {
  const t = useUiText()
  const [kind, setKind] = useState('')
  const [projectId, setProject] = useState('')
  const [chapters, setChapters] = useState<Option[]>([])
  const [chapter, setChapter] = useState('')
  const [sources, setSources] = useState<Option[]>([])
  const [source, setSource] = useState('')
  const [choices, setChoices] = useState<Choice[]>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const load = async (work: () => Promise<void>) => {
    setPending(true)
    setError('')
    choose(null)
    setChoices(undefined)
    try { await work() }
    catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setPending(false) }
  }
  const open = (value: string) => load(async () => {
    setKind(value)
    setChapter('')
    setSource('')
    if (!value) return choose()
    if (chapters.length) return
    const projectId = (await Chapters.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })).data!.project_id
    setProject(projectId)
    const rows: Option[] = []
    for (let page = 1; ; page++) {
      const { data } = await Chapters.listChaptersApiV1StudioChaptersGet({ projectId, page, pageSize: 50 })
      rows.push(...data!.items.map(row => ({ id: row.id, name: row.title })))
      if (page >= data!.pagination.max_page) break
    }
    setChapters(rows)
  })
  const list = (chapterId: string) => load(async () => {
    setChapter(chapterId)
    setSource('')
    setSources([])
    if (!chapterId) return
    if (kind !== 'card') {
      setSources((await Chapters.listShootingPlans({ chapterId })).data ?? [])
      return
    }
    const rows: Option[] = []
    for (let page = 1; ; page++) {
      const { data } = await Chapters.chapterCanvasList({ projectId, chapterId, page })
      rows.push(...data!.items)
      if (page >= data!.pagination.max_page) break
    }
    setSources(rows)
  })
  const inspect = (id: string) => load(async () => {
    setSource(id)
    if (!id) return
    const scope = { chapterId: chapter, planId: id }
    if (kind === 'card') {
      const { data } = await Canvases.canvasGet({ projectId, canvasId: id })
      setChoices(data?.document.fixed_source?.shooting_plan_id ? [] : (data?.document.cards ?? []).flatMap(card =>
        card.type === 'content.text' && 'text' in card && card.text?.trim() ? [{
          label: card.id + ' · ' + card.text.slice(0, 32),
          ref: { kind, chapter_id: chapter, canvas_id: id, revision: data!.revision, card_id: card.id },
        }] : []))
    } else if (kind === 'scene') {
      const { data } = await Chapters.getShootingPlan(scope)
      setChoices(data!.structured_script.scenes.flatMap((scene, index) => data!.shooting_order.includes(scene.id) ? [{
        label: t('第 {{count}} 场', { count: index + 1 }) + ' · ' + (scene.location || scene.id),
        ref: { kind, chapter_id: chapter, plan_id: id, revision: data!.revision, scene_id: scene.id },
      }] : []))
    } else {
      const { data } = await Chapters.planAssistantHistory(scope)
      setChoices((data ?? []).filter(row => row.reply && !row.command.borrow && !row.command.role_reference && !row.command.upstream_version).map(row => ({
        label: row.label + ' · ' + row.command.text.slice(0, 32) + ' · ' + row.command.request_id,
        ref: { kind, chapter_id: chapter, plan_id: id, request_id: row.command.request_id },
      })))
    }
  })
  const disabled = pending || busy
  const select = (label: string, options: Option[], value: string, change: (id: string) => void) =>
    <select aria-label={t(label)} style={{ maxWidth: '100%' }} disabled={disabled} value={value}
      onChange={event => change(event.target.value)}>
      <option value="">{t(label)}</option>
      {options.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select>
  return <Space direction="vertical" style={{ width: '100%' }}>
    <label>{t('仅本轮借用')} <select aria-label={t('借用资料')} value={kind} disabled={disabled}
      onChange={event => void open(event.target.value)}>
      <option value="">{t('不借用')}</option>
      <option value="card">{t('试拍文字卡')}</option>
      <option value="scene">{t('方案单场剧本')}</option>
      <option value="exchange">{t('本人的一轮普通问答')}</option>
    </select></label>
    {kind && <>
      {select('来源章节', chapters, chapter, list)}
      {chapter && select(kind === 'card' ? '来源画布' : '来源方案', sources, source, inspect)}
      {choices && (choices.length ? <select aria-label={t('所选资料')} style={{ maxWidth: '100%' }} disabled={disabled}
        defaultValue="" onChange={event => choose(choices[Number(event.target.value)]?.ref)}>
        <option disabled value="">{t('选择一份资料')}</option>
        {choices.map((row, index) => <option key={index} value={index}>{row.label}</option>)}
      </select> : <span>{t('没有可借用的资料')}</span>)}
      <span>{t('只发送本场依据和所选文字，不发送图片或其他对话。')}</span>
      <Button disabled={disabled} onClick={() => void open('')}>{t('移除引用，继续讨论本场')}</Button>
    </>}
    {error && <Alert type="error" message={error} />}
  </Space>
}
