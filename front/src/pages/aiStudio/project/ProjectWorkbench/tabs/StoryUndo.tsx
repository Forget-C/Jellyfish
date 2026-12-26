import { StoryReviewItems } from './StoryReviewItems'
import { rejected } from './storyReceipt'
import { relationDetails } from './storyRelationDetails'
import { useState } from 'react'
import { Alert, Button, Checkbox, Modal, Spin } from 'antd'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import {
  StudioStoryChangesService as api, type StoryIdentity, type StoryRelation,
  type UndoCommand, type UndoEntry, type UndoPreview, type UndoReceipt,
} from '../../../../../services/generated'

function Owners({ people }: { people: StoryIdentity[] }) {
  const t = useUiText()
  return people.map(person => <div key={person.id} className="story-property">
    <b>{person.attributes.display_name} · {person.id}</b>
    {person.merged_into && <small>{t('合并至')} {person.merged_into}</small>}
    {person.facts.map(fact => <small key={fact.id}>{fact.value} · {t('出处')} {fact.decision_id}</small>)}
    {person.roles?.map(role => <small key={role.id}>{role.stage} · {role.name} · {role.evidence}</small>)}
  </div>)
}

function Links({ rows }: { rows: StoryRelation[] }) {
  const t = useUiText()
  return rows.map(row => <div key={row.id} className="story-property">
    <b>{row.confirmed_setting ? row.scope : t('已解除关联')} · {row.evidence}</b>
    <small>{row.source_id} → {row.target_id}</small>
    <small>{[row.term, ...relationDetails(row), row.position, row.condition, row.start_year, row.end_year]
      .filter(value => value !== null && value !== undefined).join(' · ')}</small>
    <small>{t('关系编号')} {row.id} · {t('决定')} {row.request_id}</small>
  </div>)
}

export function StoryUndo({ projectId, disabled, refresh }: {
  projectId: string; disabled: boolean; refresh: () => void
}) {
  const t = useUiText()
  const [entries, setEntries] = useState<UndoEntry[]>()
  const [plan, setPlan] = useState<UndoPreview>()
  const [command, setCommand] = useState<UndoCommand>()
  const [receipt, setReceipt] = useState<UndoReceipt>()
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState('')
  const selected = command?.selected ?? []
  function close() {
    if (receipt) refresh()
    setEntries(undefined)
    setReceipt(undefined)
    setPlan(undefined)
    setCommand(undefined)
    setError('')
  }
  async function read(changeId?: string) {
    setBusy(true)
    setError('')
    setPlan(undefined)
    setCommand(undefined)
    try {
      if (!changeId) {
        setEntries([])
        const { data } = await api.listStoryUndo({ projectId })
        if (!data) throw new Error(t('读取失败'))
        setEntries(data)
      } else {
        const { data } = await api.previewStoryUndo({ projectId, changeId })
        if (!data || data.change_id !== changeId) throw new Error(t('未收到预览'))
        setPlan(data)
        setCommand({ change_id: changeId, basis: data.basis, request_id: crypto.randomUUID(),
          selected: data.items.filter(item => item.status === 'ready').map(item => item.id) })
      }
    } catch (reason) {
      setError(apiErrorMessage(reason))
    } finally { setBusy(false) }
  }
  async function commit() {
    if (!command) return
    setBusy(true)
    setError('')
    try {
      const { data } = await api.commitStoryUndo({ projectId, requestBody: command })
      if (!data || data.project_id !== projectId || data.request_id !== command.request_id)
        throw new Error(t('未收到保存回执'))
      setUncertain(false)
      setReceipt(data)
    } catch (reason) {
      const unknown = !rejected(reason)
      setUncertain(unknown)
      setError(unknown ? t('结果不明，请原请求重试') : apiErrorMessage(reason))
      if (!unknown) setCommand(undefined)
    } finally { setBusy(false) }
  }
  const actionLabel = t(uncertain ? '原请求重试' : '确认撤销')
  return <>
    <Button disabled={disabled} onClick={() => void read()}>{t('撤销操作')}</Button>
    <Modal open={!!entries} title={t('撤销操作')} onCancel={close} closable={!busy && !uncertain}
      maskClosable={!busy && !uncertain} keyboard={!busy && !uncertain} footer={<>
        <Button disabled={busy || uncertain} onClick={close}>{t(receipt ? '完成' : '取消撤销')}</Button>
        {plan && !receipt && <Button type="primary" aria-label={actionLabel} aria-busy={busy} loading={busy} disabled={!selected.length}
          onClick={() => void commit()}>{actionLabel}</Button>}
      </>}>
      <div className="story-search" style={{ overflowWrap: 'anywhere' }}>
        {error && <Alert type="error" message={error} />}
        {busy && <Spin />}
        {receipt ? <Alert type="success" message={t('已撤销') + ' ' + receipt.selected.length + t(' 项，保留 ') + receipt.retained.length + t(' 项')}
          description={receipt.request_id} /> : plan ? <>
          <b>{plan.title}</b>
          <Alert type="warning" message={t('只恢复选中项。提交后未选项保留现状，本次操作不再提供撤销。关联变更会追加章史，原文和制作结果不变。')} />
          <StoryReviewItems items={plan.items}
            summary={t('恢复 {{restore}} 项，保留 {{keep}} 项', { restore: selected.length, keep: plan.items.length - selected.length })}
            title={item => String(item.identities[0]?.attributes.display_name ?? item.originals[0]?.scope ?? item.id)}>
            {item => <div className="story-property" key={item.id}>
            <Checkbox checked={selected.includes(item.id)} disabled={!command || busy || uncertain || item.status === 'blocked'}
              onChange={event => command && setCommand({ ...command, selected: event.target.checked
                ? [...selected, item.id] : selected.filter(id => id !== item.id) })}>
              {t({ ready: '可直接恢复', choice: '需取舍', blocked: '不可恢复' }[item.status])} · {item.reason}
            </Checkbox>
            <strong>{t('当前资料')}</strong>
            <Owners people={item.results} /><Links rows={item.current} />
            <strong>{t('原始资料')}</strong>
            <Owners people={item.identities} /><Links rows={item.originals} />
          </div>}
          </StoryReviewItems>
          <Button disabled={busy || uncertain} onClick={() => void read()}>{t('返回操作列表')}</Button>
        </> : <>
          {!busy && !entries?.length && !error && <p>{t('暂无可撤销操作')}</p>}
          {entries?.map(entry => <div key={entry.change_id} className="story-property">
            <b>{entry.title}</b><small>{entry.change_id}</small>
            <Button disabled={busy} onClick={() => void read(entry.change_id)}>{t('预览撤销')}</Button>
          </div>)}
        </>}
      </div>
    </Modal>
  </>
}
