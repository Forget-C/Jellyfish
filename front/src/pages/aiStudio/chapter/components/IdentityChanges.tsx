import { MergeImpact } from './MergeImpact'
import { useState } from 'react'
import { Alert, Button, Checkbox, Input, Modal, Popconfirm, Select, Space } from 'antd'
import type { IdentityChange, IdentityImpact, ReferenceEvidence, SourceIdentity } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import type { AutomaticReading } from './ReferenceReader'

export type IdentityDraft = { change: IdentityChange; impact: IdentityImpact }
export type IdentityActions = {
  changed: boolean
  restored: boolean
  draft?: IdentityDraft
  preview: (change: IdentityChange, expected?: string | null) => Promise<IdentityImpact>
  stage: (draft?: IdentityDraft) => void
  disabled: boolean
}

/** 预览保留原稿。只有确认后才把本次调整放入待保存的章节草稿。 */
export function IdentityChanges({ identities, reading, actions, locate }: {
  locate: (row: ReferenceEvidence) => void
  identities: SourceIdentity[]
  reading?: AutomaticReading | null
  actions: IdentityActions
}) {
  const uiText = useUiText()
  const [mode, setMode] = useState<'merge' | 'split'>()
  const [source, setSource] = useState('')
  const [target, setTarget] = useState('')
  const [reason, setReason] = useState('')
  const [selected, setSelected] = useState<ReferenceEvidence[]>([])
  const [result, setResult] = useState<IdentityDraft>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const people = new Map(identities.map(item => [item.id, { ...item, origins: [...(item.aliases ?? [])] }]))
  for (const row of reading?.mentions ?? []) {
    if (row.needs_review) continue
    const item = people.get(row.identity_id)
    if (!item) people.set(row.identity_id, { ...row, id: row.identity_id, source: 'manual', mentioned_only: true, origins: [] })
    else item.origins.push(row)
  }
  const manual = [...people.values()].filter(item => !item.needs_review).map(item => ({
    start: item.start, end: item.end, value: item.id, label: item.name + ' · ' + item.excerpt + ' #' + (item.start + 1),
    origins: item.origins.filter((origin, index, all) => !origin.needs_review
      && (origin.start !== item.start || origin.end !== item.end)
      && all.findIndex(other => origin.start === other.start && origin.end === other.end) === index),
  }))
  const automatic = (reading?.identity_reading?.identities ?? []).filter(item => !item.needs_review).map(item => ({
    start: item.start, end: item.end, value: item.id, label: item.name + ' · ' + item.excerpt + ' #' + (item.start + 1), origins: item.aliases ?? [],
  }))
  const candidates = [...(manual.length > 1 ? manual : []), ...(automatic.length > 1 ? automatic : [])]
  const targets = (id: string) => (automatic.some(item => item.value === id) ? automatic : manual)
    .filter(item => item.value !== id)
  const split = [...manual, ...automatic].map(item => {
    const mentions = reading?.source_mentions?.filter(row => row.candidates.some(c => c.target === item.value)) ?? []
    const origins = [...item.origins, ...mentions].filter((row, i, all) => !row.needs_review
      && (item.start !== row.start || item.end !== row.end)
      && all.findIndex(other => row.start === other.start && row.end === other.end) === i)
    return { ...item, origins }
  }).filter(item => item.origins.length)
  const merging = mode === 'merge'
  function choose(id: string) {
    setSource(id)
    setSelected([])
    setTarget(targets(id)[0]?.value ?? '')
  }
  function open(next: 'merge' | 'split') {
    setMode(next)
    choose((next === 'merge' ? candidates : split)[0].value)
    setReason('')
    setResult(undefined)
    setError('')
  }
  async function preview() {
    const change = { source, target: merging ? target : crypto.randomUUID(), reason: reason.trim(),
      move: merging ? undefined : selected.map(({ start, end, excerpt }) => ({ start, end, excerpt })) }
    setBusy(true)
    setError('')
    try { setResult({ change, impact: await actions.preview(change) }) }
    catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  async function confirm(draft: IdentityDraft) {
    setBusy(true)
    setError('')
    try {
      const confirmation = draft.impact.confirmation
      await actions.preview(draft.change, confirmation)
      actions.stage({ ...draft, change: { ...draft.change, confirmation } })
      setMode(undefined)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const impact = result?.impact

  if (actions.draft) return <Space wrap>
    {uiText("身份调整待保存")} · {actions.draft.change.reason}
    {actions.restored ? <Popconfirm title={uiText('放弃暂存的身份调整')}
      description={uiText('仅放弃本次合并或拆分，保留正文和分类修改。')}
      okText={uiText('放弃调整')} cancelText={uiText('取消')} disabled={actions.disabled} onConfirm={() => actions.stage()}>
      <Button disabled={actions.disabled}>{uiText('放弃暂存的身份调整')}</Button>
    </Popconfirm> : actions.changed ? <Popconfirm title={uiText('正文或理解已修改')}
      description={uiText('撤销将还原原有归属和引用，保留后续手改。请重新核对变动处的出处。')}
      okText={uiText('仅撤销调整')} cancelText={uiText('保留调整')} disabled={actions.disabled} onConfirm={() => actions.stage()}>
      <Button disabled={actions.disabled}>{uiText('撤销调整')}</Button>
    </Popconfirm> : <Button disabled={actions.disabled} onClick={() => actions.stage()}>{uiText("撤销调整")}</Button>}
  </Space>
  if (candidates.length < 2 && !split.length) return null
  return <>
    <Space wrap>
      {candidates.length > 1 && <Button disabled={actions.disabled} onClick={() => open('merge')}>{uiText("合并身份")}</Button>}
      {!!split.length && <Button disabled={actions.disabled} onClick={() => open('split')}>{uiText("拆分身份")}</Button>}
    </Space>
    <Modal width={760} styles={{ body: { maxHeight: '60dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }} open={!!mode} title={merging ? uiText("合并身份") : uiText("拆分身份")} onCancel={() => setMode(undefined)}
      closable={!busy} maskClosable={!busy} keyboard={!busy} footer={<Space wrap>
        <Button disabled={busy} onClick={() => setMode(undefined)}>{uiText("取消预览")}</Button>
        {result ? <Button key="confirm" type="primary" disabled={actions.disabled || !impact?.confirmation}
          loading={busy} onClick={() => void confirm(result)}>
          {uiText("确认到草稿")}</Button> :
          <Button key="preview" type="primary" loading={busy} disabled={actions.disabled || !reason.trim() || (!merging && !selected.length)}
            onClick={() => void preview()}>{uiText("预览影响")}</Button>}
      </Space>}>
      {error && <Alert type="error" message={error} />}
      {impact ? <>
        <p>{impact.reason}</p>
        {impact.conflicts.map((row, index) => <Alert key={index} type="error" message={row.reason} description={row.reference?.excerpt} />)}
        <MergeImpact impact={impact} reading={reading} splitTarget={merging ? undefined : result?.change.target}
          locate={row => { setMode(undefined); locate(row) }} />
        {impact.understanding.references?.filter((ref: { needs_review?: boolean }) => ref.needs_review)
          .map((ref: ReferenceEvidence) => <p key={ref.start}>{uiText("待核对")} · {ref.excerpt}</p>)}
        <p>{uiText("保存章节后生效，已有方案保持不变。")}</p>
      </> : <Space direction="vertical" style={{ width: '100%' }}>
        {uiText("故事身份")}
        <Select style={{ width: '100%' }} disabled={busy} value={source} options={merging ? candidates : split} onChange={choose} />
        {merging ? <>
          {uiText("选择保留身份")}
          <Select style={{ width: '100%' }} disabled={busy} value={target} options={targets(source)} onChange={setTarget} />
        </> : split.find(item => item.value === source)?.origins.map(row =>
          <Checkbox key={row.start + '-' + row.end} disabled={busy} checked={selected.some(item => item.start === row.start && item.end === row.end)}
            onChange={event => setSelected(event.target.checked ? [...selected, row] : selected.filter(item => item.start !== row.start || item.end !== row.end))}>
            {row.excerpt} · {uiText("第 {{start}}–{{end}} 字", { start: row.start + 1, end: row.end })}</Checkbox>)}
        <Input disabled={busy} maxLength={1000} aria-label={uiText("调整理由")} placeholder={uiText("调整理由")}
          value={reason} onChange={event => setReason(event.target.value)} />
      </Space>}
    </Modal>
  </>
}
