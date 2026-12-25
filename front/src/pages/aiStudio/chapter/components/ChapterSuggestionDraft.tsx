import { Alert, Button, Checkbox, Input, Modal, Space } from 'antd'
import { flushSync } from 'react-dom'
import { useState } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import { ApiError, StudioChaptersService, type UpdateReceipt, type ChapterUpdate, type ChapterRead, type ProjectDifference, type SourceIdentity } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { StoryReviewItems } from '../../project/ProjectWorkbench/tabs/StoryReviewItems'
import { publishUpdates } from './chapterProjectUpdates'
import type { IdentityReading } from './IdentityReading'

export type DraftChoice = {
  owner: string
  field: string
  start: number
  value: string
  excerpt: string
  basis: string
  selected: boolean
  doubt: string
  pending?: { requestId: string; index: number }
}

type Props = {
  draft: ChapterUpdate
  chapterId?: string
  raw: string
  identities: SourceIdentity[]
  automatic?: IdentityReading['identities']
  choices: DraftChoice[]
  change: (choices: DraftChoice[]) => void
  disabled: boolean
  impact?: string
  saved?: ChapterRead
  canWrite: () => boolean
  save?: () => Promise<ChapterRead | undefined>
}

const key = (row: DraftChoice) => JSON.stringify([row.owner, row.field, row.start])

/** 只在本机比较当前称呼和正式关联。未关联的名字不按同名匹配项目。 */
export function ChapterSuggestionDraft({ draft, chapterId, raw, identities, automatic, choices, change, disabled, impact, saved, canWrite, save }: Props) {
  const t = useUiText()
  const [formal, setFormal] = useState<ProjectDifference[]>()
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [preview, setPreview] = useState(false)
  const [reason, setReason] = useState('')
  const [outcomes, setOutcomes] = useState<string[]>([])
  const [result, setResult] = useState<'done' | 'review' | 'unsaved'>()
  const pending = choices.find(row => row.pending)?.pending?.requestId
  const open = async () => {
    if (pending) return
    setLoading(true)
    setFailed(false)
    setResult(undefined)
    setOutcomes([])
    setReason('')
    try {
      const response = chapterId && (save
        ? await StudioChaptersService.chapterDraftDifferences({ chapterId, requestBody: draft })
        : await StudioChaptersService.chapterProjectDifferences({ chapterId }))
      if (canWrite()) setFormal(response ? response.data ?? [] : [])
    } catch { setFailed(true) }
    finally { setLoading(false) }
  }
  const people = [...identities, ...(automatic ?? [])]
  if (!people.length && !choices.length) return null
  const text = formal && Array.from(raw)
  const items = text && people.flatMap(person => {
    if (person.needs_review || text.slice(person.start, person.end).join('') !== person.excerpt) return []
    const matches = formal.filter(row => row.owner === person.id)
    return [person, ...person.aliases ?? []].flatMap(anchor => {
      if (anchor.needs_review || text.slice(anchor.start, anchor.end).join('') !== anchor.excerpt) return []
      const value = ('name' in anchor ? anchor.name : anchor.excerpt).trim()
      if (!value) return []
      const field = 'name' in anchor ? 'identity' : 'aliases'
      const exact = matches.find(row => row.field === 'aliases' && row.start === anchor.start && row.value === value)
      const current = exact ?? matches.find(row => row.field === 'aliases' || row.field === 'identity')
      const conditions = 'conditions' in anchor ? anchor.conditions : undefined
      const basis = JSON.stringify([value, anchor.excerpt, conditions, current?.token])
      const row: DraftChoice = { owner: person.id, field, start: anchor.start, value, excerpt: anchor.excerpt, basis, selected: false, doubt: '' }
      const prior = choices.find(choice => key(choice) === key(row))
      const stale = !!prior && prior.basis !== basis
      const blocked = current?.kind === '关联' || !!exact && ['仅保留本章', '明确排除', '拒绝本次', '采用称谓'].includes(exact.decision ?? '')
        || matches.some(row => row.decision === '仅保留本章' && row.excerpt === anchor.excerpt)
      return [{ ...row, current, blocked, stale, conditions, selected: !blocked && !stale && !!prior?.selected, doubt: prior?.doubt ?? '' }]
    })
  })
  const title = (item: DraftChoice) => item.value + ' · #' + (item.start + 1)
  const selected = items?.filter(row => row.selected) ?? []
  const updates = selected.flatMap(({ current, owner, start, value, excerpt }) =>
    current?.kind === '补充' && current.field === 'aliases' && current.owner === owner &&
    current.start === start && current.value === value && current.excerpt === excerpt && value === excerpt
      ? [current] : [])
  // 以原提交顺序解释分项结果。旧回执只用于核实，不能覆盖当前章稿或项目值。
  const finish = (receipt: UpdateReceipt, snapshot: DraftChoice[]) => {
    if (!canWrite()) return
    const rows = snapshot.filter(row => row.pending?.requestId === receipt.request_id)
    if (rows.length !== receipt.results.length) throw new Error()
    setOutcomes(rows.map(item => {
      const row = receipt.results[item.pending!.index]
      return item.value + ' · ' + (row.applied ? t('已生效') : t('未生效') + ' · ' + t(row.reason ?? ''))
    }))
    change(snapshot.filter(row => !row.pending || !receipt.results[row.pending.index].applied)
      .map(row => ({ ...row, pending: undefined })))
    setResult(receipt.results.every(row => row.applied) ? 'done' : 'review')
  }
  const verify = async () => {
    if (!pending || !chapterId || !saved || !canWrite() || loading) return
    setLoading(true)
    setOutcomes([])
    try {
      const { data } = await StudioChaptersService.chapterUpdateReceipt({ chapterId, projectId: saved.project_id, requestId: pending })
      if (data) finish(data, choices)
    } catch (error) {
      if (!canWrite()) return
      if (error instanceof ApiError && error.status === 404) {
        change(choices.map(row => ({ ...row, pending: undefined })))
        setOutcomes([t('未查到项目更新回执，请重新核对')])
      } else setOutcomes([t('未能确认结果，请重新核对当前建议与权限')])
    } finally { setLoading(false) }
  }
  const submit = async () => {
    if (pending || disabled || loading || !canWrite() || !reason.trim() || !updates.length) return
    setLoading(true)
    try {
      const chapter = save ? await save() : saved
      if (!canWrite()) return
      setPreview(false)
      setFormal(undefined)
      if (!chapter) { setResult('unsaved'); return }
      // 保存与可选更新分别生效。章节版本及预览时核对的建议在项目锁内一并重验。
      const requestId = crypto.randomUUID()
      const snapshot = choices.map(choice => {
        const index = selected.findIndex(item => key(item) === key(choice))
        return index < 0 ? choice : { ...choice, pending: { requestId, index } }
      })
      flushSync(() => change(snapshot))
      try {
        const receipt = await publishUpdates(chapter.id, chapter.project_id, {
          request_id: requestId,
          groups: updates.map(item => ({
            token: item.token!, expected_basis_version: chapter.basis_version, action: '采用称谓' as const, reason,
          })),
        })
        finish(receipt, snapshot)
      } catch {
        // 原请求和首次查询都未能核实，保留本机编号与选择，等待用户恢复网络。
        if (canWrite()) setResult('review')
      }
    } finally { setLoading(false) }
  }
  return <>
    {result === 'done' && <Alert type="success" message={t('章节已保存，项目已更新')} />}
    {pending && <>
      <p>{t('请先核实原请求')} · {pending}</p>
      <Button loading={loading} disabled={disabled} onClick={() => void verify()}>{t('核实原请求')}</Button>
    </>}
    {!pending && result === 'review' && <Alert type="warning" message={t('章节已保存，部分项目更新需重新核对')} />}
    {outcomes.map((line, index) => <p key={index}>{line}</p>)}
    {result === 'unsaved' && <Alert type="warning" message={t('未确认章节保存，未提交项目更新')} />}
    <Button disabled={disabled || !!pending} loading={loading} onClick={() => void open()}>{t('试算项目建议')}</Button>
    {failed && <Alert type="warning" message={t('重试核对项目资料')} />}
    <Modal open={!!items && !preview} destroyOnHidden title={t('试算项目建议')} onCancel={() => setFormal(undefined)}
      footer={<Space wrap>
        <Button disabled={disabled} onClick={() => change(choices.filter(row => row.doubt).map(row => ({ ...row, selected: false })))}>
          {t('取消本次项目更新')}
        </Button>
        {!!updates.length && <Button disabled={disabled || updates.length !== selected.length}
          onClick={() => setPreview(true)}>{t('预览选中更新')}</Button>}
        <Button type="primary" onClick={() => setFormal(undefined)}>{t('继续编辑')}</Button>
      </Space>}>
      <p>{t('仅暂存本机，单独保存章节不会提交这些选择。')}</p>
      {selected.length > updates.length && <Alert type="info" message={t('仅已关联且与原文一致的新增称谓可直接更新，其余请先保存并核对。')} />}
      {items && <>
        {(!items.length || choices.some(choice => !items.some(row => key(choice) === key(row)))) &&
          <Alert type="warning" message={t('部分原文出处已变，请重新核对身份和称谓')} />}
        <StoryReviewItems items={items} title={title} summary={items.map(title).join('、')}>{item => {
          const { current, stale, blocked, conditions, ...choice } = item
          const update = (next: DraftChoice) => {
            const others = choices.filter(row => key(row) !== key(next))
            change(next.selected || next.doubt ? [...others, next] : others)
          }
          return <article key={key(item)}>
            <TextComparison title={title(item)} subject={current?.name ?? t('未关联项目身份')}
              beforeLabel={t('已有值')} afterLabel={t('本章发现')}
              state={{ before: current?.before.join('、') ?? '', after: item.value }} />
            <p>{t('本章出处')} · {item.excerpt}</p>
            {conditions && <p>{t('适用条件')} · {typeof conditions === 'string' ? conditions : Object.values(conditions).join('、')}</p>}
            {current?.kind === '冲突' && <Alert type="warning" message={t('冲突')} description={current.against?.join('、')} />}
            {stale && <Alert type="warning" message={t('依据已变，请重新核对此项')} />}
            {blocked && <p>{t(current?.decision || '请先核对项目关联')}</p>}
            <Checkbox checked={item.selected} disabled={disabled || blocked}
              onChange={event => update({ ...choice, selected: event.target.checked })}>
              {t('建议更新')} {item.value}
            </Checkbox>
            <Input aria-label={t('疑点') + ' ' + item.value} placeholder={t('疑点')} value={item.doubt}
              disabled={disabled} maxLength={255} onChange={event => update({ ...choice, doubt: event.target.value })} />
          </article>
        }}</StoryReviewItems>
      </>}
    </Modal>
    <Modal open={preview} title={t('本次项目更新')} onCancel={() => !loading && setPreview(false)}
      okText={t(save ? '保存并更新项目' : '仅更新项目')} onOk={() => void submit()} confirmLoading={loading}
      okButtonProps={{ disabled: disabled || !reason.trim() }}>
      {impact && <Alert type="warning" message={impact} />}
      {updates.map(item => <p key={item.token}>{item.name} · {t('采用称谓')}「{item.value}」 · #{item.start + 1} {Object.values(item.conditions ?? {}).join('、')}</p>)}
      <Input.TextArea aria-label={t('决定理由')} placeholder={t('决定理由')} value={reason} maxLength={255}
        disabled={loading} onChange={event => setReason(event.target.value)} />
    </Modal>
  </>
}
