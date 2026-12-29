import { localChoice } from '../../../../components/localChoice'
import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Grid, Modal, Space, Spin } from 'antd'
import { hasFileDraft } from '../fileDraft'
import { FileBatchHistory, FileReviewLink } from './FileBatchHistory'
import { FileDeletionProgress, FileRequestProgress } from './FileDeletionProgress'
import { ApiError, StudioFilesService, type FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { FileHistoryImpacts } from './FileHistoryImpacts'
import { FileUsageLabel } from './FileFilters'
import { FileCanvasLocations } from './FileCanvasLocations'
import { FileAssetLocations } from './FileAssetLocations'
import { FileFixedLocations } from './FileFixedLocations'
import { FilePlanLocations } from './FilePlanLocations'
import { FileTaskLocations } from './FileTaskLocations'

const groups = ['可删除', '需额外确认', '受保护'] as const
type Item = { id: string; detail?: FileDetailRead; group: typeof groups[number] }

function originalSize(detail?: FileDetailRead) {
  const size = detail?.size_bytes
  return typeof size === 'number' && Number.isSafeInteger(size) && size >= 0 ? size : undefined
}

function ReviewSummary({ items, included }: { items: Item[]; included: Set<string> }) {
  const uiText = useUiText()
  const { md } = Grid.useBreakpoint()
  let bytes = 0n
  let unknown = 0
  for (const item of items) {
    if (!included.has(item.id)) continue
    const size = originalSize(item.detail)
    if (size === undefined) unknown++
    else bytes += BigInt(size)
  }
  if (!md) return <div role="status">
    <div>{uiText('实际纳入')} {included.size} / {items.length}</div>
    <div>{uiText('预计释放')} {bytes.toString()} B · {uiText('大小未知')} {unknown}</div>
  </div>
  return <div role="status" style={{ overflowWrap: 'anywhere' }}>
    {uiText('所选原件')} {items.length}
    {groups.map(group => <span key={group}> · {uiText(group)} {items.filter(item => item.group === group).length}</span>)}
    {' · '}{uiText('实际纳入')} {included.size}
    <div>{uiText('预计释放')} {bytes.toString()} B · {uiText('文件大小未知')} {unknown}</div>
  </div>
}

function classify(detail: FileDetailRead, projectId?: string): Item['group'] {
  if (!detail.batch_revision || detail.deleted || detail.deletion_status || detail.usage_count !== 0 ||
    !(projectId ? detail.deletion_project_id === projectId : detail.can_request_deletion)) return '受保护'
  if (detail.usage_status === 'unused') return '可删除'
  if (detail.usage_status !== 'history' || !detail.deletion_revision) return '受保护'
  if (detail.history_eligibility === 'extra_confirmation') return '需额外确认'
  return detail.history_eligibility === 'eligible' ? '可删除' : '受保护'
}

type Receipt = { id: string; result: '已受理' | '未受理' | '待核实'; draft?: boolean }

async function acceptItem(detail: FileDetailRead, batchId: string, projectId?: string): Promise<Receipt> {
  const id = detail.id
  if (!detail.batch_revision) return { id, result: '未受理' }
  try {
    if (await hasFileDraft(id)) {
      try {
        await StudioFilesService.skipFileBatchItem({ batchId, fileId: id })
        return { id, result: '未受理', draft: true }
      } catch {
        return { id, result: '待核实', draft: true }
      }
    }
    const projects = Object.keys(detail.projects ?? {})
    await StudioFilesService.deleteFileApiApiV1StudioFilesFileIdDelete({
      fileId: id, batchId, batchRevision: detail.batch_revision,
      projectId: projectId ?? detail.deletion_project_id ?? undefined,
      confirmedProjectIds: projects.length > 1 ? projects : undefined,
      confirmedRevision: detail.deletion_revision ?? undefined,
      confirmedHistory: detail.history_eligibility === 'extra_confirmation' ? 'include' : undefined,
    })
    return { id, result: '已受理' }
  } catch (error) {
    const rejected = error instanceof ApiError && [400, 401, 403, 404, 409, 422].includes(error.status)
    return { id, result: rejected ? '未受理' : '待核实' }
  }
}

export function FileBatchReview({ ids, projectId, disabled, onCancel, refresh, fromAssistant = false }: {
  fromAssistant?: boolean
  refresh: () => void
  ids: Set<string>; projectId?: string; disabled: boolean; onCancel: () => void
}) {
  const uiText = useUiText()
  const [open, setOpen] = useState(fromAssistant)
  const [items, setItems] = useState<Item[]>()
  const [submittedId, setSubmittedId] = useState<string>()
  const [receipts, setReceipts] = useState<Receipt[]>()
  const [mode, setMode] = useState<'overview' | 'list' | number>('overview')
  const [registration, setRegistration] = useState<string>()
  const [previous, setPrevious] = useState<Item[]>()
  const entry = useRef<HTMLButtonElement>(null)
  const card = useRef<HTMLElement>(null)
  const single = typeof mode === 'number'
  useEffect(() => {
    if (typeof mode === 'number') card.current?.focus()
  }, [mode])
  const [saving, setSaving] = useState(false)
  const [choices, setChoices] = useState(new Map<string, boolean>())
  const included = new Set(items?.filter(({ id, group }) => localChoice({
    blocked: group === '受保护', separate: group === '需额外确认', initial: !fromAssistant,
  }, choices.get(id))).map(row => row.id))
  useEffect(() => {
    if (!open) return
    let active = true
    const entries = Array.from(ids)
    async function load() {
      const rows: Item[] = []
      // 跨页名单只读固定身份，限制并发。单件失权或读取失败不影响其余原件。
      for (let i = 0; active && i < entries.length; i += 4) {
        rows.push(...await Promise.all(entries.slice(i, i + 4).map(async (id): Promise<Item> => {
          const { data } = await StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId: id })
            .catch(() => ({ data: null }))
          if (data?.id !== id || (projectId && !data.projects?.[projectId])) return { id, group: '受保护' }
          return { id, detail: data, group: classify(data, projectId) }
        })))
      }
      if (!active) return
      if (previous) {
        const before = new Map(previous.map(row => [row.id, row.detail?.batch_revision]))
        // 仅保留核对版本未变的选择。新获准或影响已变的文件须重新勾选。
        setChoices(prior => {
          const next = new Map(prior)
          for (const row of rows) {
            if (!row.detail?.batch_revision || before.get(row.id) !== row.detail.batch_revision) next.set(row.id, false)
          }
          return next
        })
      }
      setItems(rows)
    }
    void load()
    return () => { active = false }
  }, [open, ids, projectId, previous])
  async function submit() {
    if (!items || saving || receipts || disabled || !included.size) return
    setSaving(true)
    const results: Receipt[] = []
    const batchId = crypto.randomUUID()
    setSubmittedId(batchId)
    const revisions = Object.fromEntries(items.flatMap(({ id, detail }) =>
      included.has(id) && detail?.batch_revision ? [[id, detail.batch_revision]] : []))
    try {
      await StudioFilesService.registerFileBatch({ batchId, requestBody: { project_id: projectId, revisions } })
    } catch {
      setRegistration('登记未确认，尚未发送删除请求。')
      setSaving(false)
      return
    }
    for (const { id, detail } of items) {
      if (detail && included.has(id)) results.push(await acceptItem(detail, batchId, projectId))
    }
    setReceipts(results)
    setSaving(false)
  }
  async function checkRegistration() {
    if (!submittedId || saving) return
    setSaving(true)
    try {
      const { data } = await StudioFilesService.readFileBatch({ batchId: submittedId, projectId })
      setRegistration(data ? '已登记，尚未发送删除请求。' : '暂无删除申请')
    } catch {
      setRegistration('无法读取删除申请')
    } finally {
      setSaving(false)
    }
  }
  const cancel = () => {
    if (saving) return
    if (receipts) refresh()
    setMode('overview')
    setRegistration(undefined)
    setPrevious(undefined)
    setSubmittedId(undefined)
    setReceipts(undefined)
    setOpen(false)
    setItems(undefined)
    setChoices(new Map())
    onCancel()
  }
  return <>
    {!fromAssistant && <FileBatchHistory key={projectId} projectId={projectId} />}
    {!fromAssistant && <Button danger disabled={disabled || !ids.size} onClick={() => setOpen(true)}>{uiText('删除文件')}</Button>}
    <Modal open={open} title={uiText('删除文件')} onCancel={cancel} width={760}
      closable={!saving}
      footer={<>
        <Button disabled={saving} onClick={cancel}>{receipts ? uiText('关闭') : uiText('取消整单')}</Button>
        {!receipts && !registration && !single && <Button danger type="primary" loading={saving} disabled={disabled || !included.size}
          onClick={submit}>{uiText('确认永久删除')}</Button>}
      </>}>
      {receipts ? <div style={{ maxHeight: '55vh', overflowY: 'auto', overflowWrap: 'anywhere' }}>
        <p>#{submittedId}</p>
        <p>{uiText('受理后由后台清理，未受理项请重新核对。')}</p>
        {receipts.map(({ id, result, draft }) => <article key={id}>
          <div>{uiText(result)} · #{id}</div>
          {draft && <p>{uiText('请先保存或放弃其他标签页中未保存的选图，再重新核对删除。')}</p>}
          {result === '未受理' && !draft && <FileReviewLink id={id} />}
          {result === '已受理' && <FileDeletionProgress fileId={id} />}
          {result === '待核实' && submittedId &&
            <FileRequestProgress fileId={id} batchId={submittedId} projectId={projectId} />}
        </article>)}
      </div> : <>
      <p>{uiText('将解除所列归属并永久删除纳入的原件。记录保留，原件不可恢复，无法再复看。')}</p>
      {items && <ReviewSummary items={items} included={included} />}
      {registration && <div role="alert" style={{ overflowWrap: 'anywhere' }}>
        <p>{uiText(registration)}</p>
        <div>#{submittedId}</div>
        <Space wrap>
          <Button loading={saving} onClick={checkRegistration}>{uiText('核对原申请')}</Button>
          <Button disabled={saving} onClick={() => {
            setPrevious(items)
            setItems(undefined)
            setRegistration(undefined)
            setSubmittedId(undefined)
            setMode('list')
          }}>{uiText('重新核对清单')}</Button>
        </Space>
      </div>}
      {items && items.length > 1 && (single ? <Space wrap>
        <Button disabled={mode === 0} onClick={() => setMode(mode - 1)}>{uiText('上一项')}</Button>
        <Button disabled={mode === items.length - 1} onClick={() => setMode(mode + 1)}>{uiText('下一项')}</Button>
        <Button onClick={() => {
          setMode('overview')
          requestAnimationFrame(() => entry.current?.focus())
        }}>{uiText('返回总览')}</Button>
      </Space> : <Space wrap>
        <Button aria-expanded={mode === 'list'} onClick={() => setMode(mode === 'list' ? 'overview' : 'list')}>
          {uiText(mode === 'list' ? '收起明细' : '查看明细')}
        </Button>
        <Button ref={entry} disabled={saving} onClick={() => setMode(0)}>{uiText('逐项核对')}</Button>
      </Space>)}
      {!items ? <Spin /> : (mode !== 'overview' || items.length === 1) && <div style={{ maxHeight: '55vh', overflowY: 'auto', overflowWrap: 'anywhere' }}>
        <p>{uiText('仅统计纳入且大小已知的原件，实际可用空间变化以存储结果为准。')}</p>
        {groups.filter(group => !single || items[mode]?.group === group).map(group => <section key={group}>
          <h3>{uiText(group)} · {items.filter(row => row.group === group).length}</h3>
          {items.filter((item, index) => item.group === group && (!single || mode === index)).map(({ id, detail }) =>
            <article key={id} data-review-id={id} data-group={group} tabIndex={-1} ref={single ? card : undefined}>
              {single && <h4>{mode + 1} / {items.length} · {detail?.name ?? id}</h4>}
              <Checkbox checked={included.has(id)} disabled={saving || group === '受保护'} onChange={event => {
                if (group === '受保护') return
                setChoices(new Map(choices).set(id, event.target.checked))
              }}>{detail?.name} · #{id}</Checkbox>
              {!detail ? <p>{uiText('无法读取文件详情')}</p> : detail.deleted || detail.deletion_status
                ? <p>{uiText('文件不可用')}</p> : <>
                  <div>{originalSize(detail) === undefined ? uiText('文件大小未知') : originalSize(detail) + ' B'}</div>
                  <div><FileUsageLabel status={detail.usage_status} /></div>
                  {Object.entries(detail.projects ?? {}).map(([key, name]) => <div key={key}>{name} · #{key}</div>)}
                  <FileHistoryImpacts detail={detail} />
                  <details>
                    <summary>{uiText('当前可见范围')}</summary>
                    <FileCanvasLocations detail={detail} />
                    <FileAssetLocations detail={detail} />
                    <FileFixedLocations detail={detail} />
                    <FilePlanLocations detail={detail} />
                    <FileTaskLocations detail={detail} />
                  </details>
                </>}
            </article>)}
        </section>)}
      </div>}
      </>}
    </Modal>
  </>
}
