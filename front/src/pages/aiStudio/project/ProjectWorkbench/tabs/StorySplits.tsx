import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'
import { rejected } from './storyReceipt'
import { relationDetails } from './storyRelationDetails'
import { useEffect, useState } from 'react'
import { Alert, Button, Input, Modal } from 'antd'
import { uiText as t, useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import {
  StudioStorySplitsService as api, type SplitCommand, type SplitPreview,
  type SplitReceipt, type StoryIdentity, type EvidenceFact,
} from '../../../../../services/generated'
import { statements, type Definitions } from './StoryAttributes'

export function rows(plan: SplitPreview, definitions: Definitions) {
  const name = plan.original.attributes.display_name
  return [
    ...(plan.chapters ?? []).map(link => ({
      id: link.id, facts: [], paused: false,
      title: [t('第') + ' ' + link.index + ' ' + t('章'), t('章节关联'), link.target, ...link.roles].join(' · '),
    })),
    ...plan.facts.filter(f => !['identity', 'kind', 'display_name', 'category'].includes(f.field)).map(f => ({
      id: f.id, facts: [f], paused: f.blocked || f.pending,
      title: [t(definitions[f.field]?.label ?? f.field), f.value, ...Object.values(f.condition ?? {}),
        t(statements[f.statement ?? 'affirmed'])].filter(Boolean).join(' · '),
    })),
    ...(plan.original.roles ?? []).map(r => ({
      id: r.id, facts: [], paused: false,
      title: [t('故事角色'), r.name, r.stage, r.identification, r.plot_scope, ...r.traits ?? [], r.evidence,
        t(r.confirmation === 'pending' ? '待确认' : '已确认'), r.decision_id].filter(Boolean).join(' · '),
    })),
    ...plan.links.map(({ before: e, facts, peer, paused, reading }) => ({
      id: e.id, facts, paused: paused || facts.some(f => f.blocked || f.pending),
      title: [e.source_id === plan.original.id ? name : peer, '→', e.target_id === plan.original.id ? name : peer,
        t(reading), e.scope, e.term, e.position, ...relationDetails(e), e.condition, e.start_year, e.end_year, e.evidence,
        e.source_id, e.target_id].filter(value => value !== null && value !== undefined).join(' · '),
    })),
  ]
}

export function Sources({ facts }: { facts: EvidenceFact[] }) {
  return <>{facts.map(f => <div key={f.id}>
    {f.groups.map((group, i) => <small key={i} style={{ display: 'block' }}>
      {f.value} · {t(group.stance === 'support' ? '支持' : '反驳')} · {group.sources.map(source =>
        source.request_id + (f.withdrawn?.some(w => w.request_id === source.request_id && w.kind === source.kind) ? t('已撤回') : '')).join(' + ')}
    </small>)}
    {f.reviews?.map(r => <small key={r.request_id}>{r.scope} · {r.reason}</small>)}
  </div>)}</>
}

export function StorySplits({ identity, definitions, dirty, refresh }: {
  identity: StoryIdentity; definitions: Definitions; dirty: boolean; refresh: (item: StoryIdentity) => void
}) {
  const t = useUiText()
  const projectId = identity.project_id
  const [history, setHistory] = useState<SplitReceipt[]>([])
  const [plan, setPlan] = useState<SplitPreview>()
  const [names, setNames] = useState<string[]>([])
  const [retain, setRetain] = useState(0)
  const [choices, setChoices] = useState<Record<string, string>>({})
  const [command, setCommand] = useState<SplitCommand>()
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState('')
  useWorkspaceDraft({
    name: t('拆分身份'), dirty: !!plan, busy: busy || uncertain,
    saveBlockedReason: t('请先完成或取消当前操作'),
    discard: () => { setPlan(undefined); setError('') },
  })
  const items = plan ? rows(plan, definitions) : []
  const valid = names.every(name => name.trim()) && items.every(item =>
    choices[item.id] && (!item.paused || choices[item.id] === String(retain)))
  useEffect(() => {
    const request = api.storySplitHistory({ projectId, identityId: identity.id })
    void request.then(({ data }) => setHistory(data ?? [])).catch(reason => {
      if (!request.isCancelled) setError(apiErrorMessage(reason))
    })
    return () => request.cancel()
  }, [projectId, identity.id, identity.revision])

  async function load(previous?: SplitPreview) {
    setBusy(true)
    setError('')
    try {
      const { data } = await api.previewStorySplit({ projectId, requestBody: { identity_id: identity.id } })
      if (!data) throw new Error(t('未收到预览'))
      if (previous) {
        const current = rows(data, definitions)
        const unchanged = items.filter(item => current.some(next => JSON.stringify(next) === JSON.stringify(item)))
        setChoices(Object.fromEntries(unchanged.map(item => [item.id, choices[item.id]])))
        setError(t('身份、关系或依据已变化，请重新核对'))
      } else {
        setNames([String(data.original.attributes.display_name), ''])
        setRetain(0)
        setChoices({})
      }
      setPlan(data)
      setCommand(undefined)
    } catch (reason) { setError(apiErrorMessage(reason)) }
    finally { setBusy(false) }
  }

  async function confirm() {
    if (!plan) return
    setError('')
    if (!command) {
      setCommand({ identity_id: identity.id, request_id: crypto.randomUUID(), basis: plan.basis, names, retain,
        assignments: Object.fromEntries(items.map(({ id }) => [id, choices[id] === 'pending' ? null : Number(choices[id])])) })
      return
    }
    setBusy(true)
    try {
      const { data } = await api.commitStorySplit({ projectId, requestBody: command })
      if (!data || data.project_id !== projectId || data.request_id !== command.request_id)
        throw new Error(t('未收到保存回执'))
      setPlan(undefined)
      setUncertain(false)
      setHistory([data, ...history])
      refresh(data.results[retain])
    } catch (reason) {
      if (rejected(reason)) {
        setUncertain(false)
        setCommand(undefined)
        if (reason.status === 409 && apiErrorMessage(reason).includes('已变化')) await load(plan)
        else setError(apiErrorMessage(reason))
      } else {
        setUncertain(true)
        setError(t('结果不明，请用原请求重试'))
      }
    } finally { setBusy(false) }
  }

  const option = (name: string, index: number) => <option key={index} value={index}>{index + 1} · {name}</option>
  const alert = error && <Alert type="error" message={error} />
  const actionLabel = t(uncertain ? '原请求重试' : command ? '确认提交' : '预览拆分')
  return <>
    <Button aria-label={t('拆分身份')} disabled={dirty} loading={!plan && busy} onClick={() => load()}>{t('拆分身份')}</Button>
    {!plan && alert}
    {history.some(entry => Object.values(entry.assignments).includes(null)) &&
      <Alert type="warning" message={t('拆分后仍有资料归属待核对，请展开拆分记录')} />}
    {history.map(entry => <details key={entry.request_id}>
      <summary>{t('拆分记录')}</summary>
      <p>{entry.plan.original.attributes.display_name} · {entry.request_id}</p>
      {entry.results.map(result => <p key={result.id}>{result.attributes.display_name} · {result.id}</p>)}
      {rows(entry.plan, definitions).map(row => <div key={row.id} className="story-property">
        <p>{row.title} → {entry.assignments[row.id] ?? t('待核对')}</p>
        <Sources facts={row.facts} />
      </div>)}
    </details>)}
    <Modal open={!!plan} title={t('拆分身份')} closable={!busy && !uncertain} keyboard={!busy && !uncertain}
      maskClosable={false} onCancel={() => { setPlan(undefined); setError('') }} footer={<>
        <Button disabled={busy || uncertain} onClick={() => { setPlan(undefined); setError('') }}>{t('取消变更')}</Button>
        {command && !uncertain && <Button disabled={busy} onClick={() => setCommand(undefined)}>{t('返回修改')}</Button>}
        <Button type="primary" aria-label={actionLabel} aria-busy={busy} loading={busy} disabled={!valid} onClick={confirm}>
          {actionLabel}
        </Button>
      </>}>
      {plan && <div className="story-preview story-search">
        {alert}
        <small>{plan.original.attributes.display_name} · {identity.id}</small>
        <small>{t('各身份沿用原类型。待核对项仅保留在拆分记录中，不参与正式查询。')}</small>
        {plan.redirects.length > 0 && <small>{t('合并旧编号仍指向原编号')} · {plan.redirects.join(' · ')}</small>}
        {plan.facts.filter(f => ['kind', 'category', 'display_name'].includes(f.field)).map(f =>
          <Sources key={f.id} facts={[f]} />)}
        {names.map((name, i) => command
          ? <b key={i}>{i + 1} · {name} · {i === retain ? t('沿用原编号') : t('新编号')}</b>
          : <label key={i}>{t('身份名称')} {i + 1}<Input value={name} maxLength={255} disabled={busy}
            onChange={e => setNames(names.map((v, j) => j === i ? e.target.value : v))} /></label>)}
        {!command && <>
          <Button disabled={busy} onClick={() => setNames([...names, ''])}>{t('增加身份')}</Button>
          {names.length > 2 && <Button disabled={busy} onClick={() => {
            setNames(names.slice(0, -1))
            if (retain === names.length - 1) setRetain(0)
            setChoices(Object.fromEntries(Object.entries(choices).filter(([, i]) => i !== String(names.length - 1))))
          }}>{t('移除末项')}</Button>}
          <label>{t('沿用原编号')}<select disabled={busy} value={retain} onChange={e => setRetain(Number(e.target.value))}>
            {names.map(option)}
          </select></label>
        </>}
        {items.map(row => <div key={row.id} className="story-property">
          <b>{row.title}</b>
          <small>{row.id}</small>
          <Sources facts={row.facts} />
          {row.paused && <small>{t('请先核对依据，当前只能保留在原编号')}</small>}
          {command ? <strong>→ {choices[row.id] === 'pending' ? t('待核对') :
            Number(choices[row.id]) + 1 + ' · ' + names[Number(choices[row.id])]}</strong> :
            <select aria-label={t('归属') + ' ' + row.title} value={choices[row.id] ?? ''} disabled={busy}
              style={{ maxWidth: '100%', minWidth: 0 }}
              onChange={e => setChoices({ ...choices, [row.id]: e.target.value })}>
              <option value="">{t('请选择归属')}</option>
              {names.map(option)}
              <option value="pending">{t('待核对')}</option>
            </select>}
        </div>)}
      </div>}
    </Modal>
  </>
}
