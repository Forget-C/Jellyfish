import { StoryIdentityPicker } from './StoryIdentityPicker'
import { rejected } from './storyReceipt'
import { relationDetails } from './storyRelationDetails'
import { useState } from 'react'
import { Alert, Button, Input, Modal } from 'antd'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import {
  StudioStoryIdentitiesService as api, type StoryIdentity, type MergePreview, type MergeCommand,
} from '../../../../../services/generated'
import { AliasContext } from './StoryAliases'
import { statements, type Definitions } from './StoryAttributes'

export function StoryMerge({ current, definitions, disabled, saved }: {
  current: StoryIdentity; definitions: Definitions; disabled: boolean; saved: (result: StoryIdentity) => void
}) {
  const t = useUiText()
  const projectId = current.project_id
  const [session, setSession] = useState<string>()
  const [other, setOther] = useState('')
  const [preview, setPreview] = useState<MergePreview>()
  const [stale, setStale] = useState(false)
  const [choices, choose] = useState<MergeCommand['choices']>({})
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState<MergeCommand>()
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState('')
  const label = (key: string) => t(definitions[key]?.label ?? (key === 'identity' ? '身份成立' : key))
  function reset(id = '') {
    setStale(false)
    setOther(id)
    choose({})
    setPreview(undefined)
    setError('')
  }
  function open() {
    reset()
    setReceipt('')
    setSession(crypto.randomUUID())
  }
  async function inspect() {
    setBusy(true)
    setError('')
    try {
      const { data } = await api.previewIdentityMerge({ projectId, requestBody: { keep: current.id, absorb: other } })
      if (!data?.basis) throw new Error(t('未收到预览'))
      choose(Object.fromEntries(Object.entries(choices).filter(([field]) =>
        data.conflicts.includes(field) && ['keep', 'absorb'].every(side => {
          const key = side === 'keep' ? 'keep' : 'absorb'
          return preview?.[key].attributes[field] === data[key].attributes[field]
        }))))
      setPreview(data)
      setStale(false)
    } catch (e) { setError(apiErrorMessage(e)) }
    finally { setBusy(false) }
  }
  async function commit() {
    if (!preview?.basis) return
    const requestBody = retry ?? { keep: current.id, absorb: other, request_id: crypto.randomUUID(), basis: preview.basis, choices }
    setBusy(true)
    try {
      const { data } = await api.commitIdentityMerge({ projectId, requestBody })
      if (!data || data.result.id !== current.id || data.request_id !== requestBody.request_id)
        throw new Error(t('未收到保存回执'))
      setReceipt(data.absorbed.attributes.display_name + ' ' + t('已合并至') + ' ' + data.result.attributes.display_name + ' · ' + data.request_id)
      setRetry(undefined)
      setSession(undefined)
      saved(data.result)
    } catch (e) {
      const unknown = !rejected(e)
      setRetry(unknown ? requestBody : undefined)
      setStale(!unknown)
      setError(unknown ? t('结果不明，请用原请求重试') : apiErrorMessage(e))
    } finally { setBusy(false) }
  }
  const locked = busy || !!retry
  const ready = !!preview && !stale
  const actionLabel = t(retry ? '原请求重试' : ready ? '确认合并' : '预览合并')
  return <>
    <Button disabled={disabled} onClick={open}>{t('合并身份')}</Button>
    {receipt && <small role="status">{receipt}</small>}
    <Modal title={t('合并身份')} open={!!session} destroyOnHidden closable={!locked} keyboard={!locked} maskClosable={false}
      onCancel={() => setSession(undefined)} footer={<>
        <Button disabled={locked} onClick={() => setSession(undefined)}>{t('取消合并')}</Button>
        <Button type="primary" aria-label={actionLabel} aria-busy={busy} loading={busy} onClick={ready ? commit : inspect}
          disabled={!other || (ready && (!!preview.blockers.length || preview.conflicts.some(key => !choices[key])))}>
          {actionLabel}
        </Button>
      </>}>
      <div className="story-search story-preview" style={{ overflowWrap: 'anywhere' }}>
        <strong>{t('保留主体')} · {current.attributes.display_name} · {current.id}</strong>
        {session && <StoryIdentityPicker key={session} current={current} label={t('被合入身份')} value={other}
          disabled={locked} change={reset} />}
        {error && <Alert type="error" message={error} />}
        {preview && <>
          <Alert type="warning" message={t('被合入编号将退出列表，保留原编号去向。制作资产和历史拍摄成果不变。')} />
          {preview.chapters?.map(link => <div key={link.id} className="story-property">
            <strong>{t('第')} {link.index} {t('章')} · {t('章节关联')}</strong>
            <small>{link.target} → {preview.keep.id}</small>
            {link.roles.map(role => <small key={role}>{t('故事角色')} · {role}</small>)}
          </div>)}
          {preview.blockers.map((item, i) => <Alert type="error" key={i} message={item} />)}
          {preview.conflicts.map(key => <label key={key}>{label(key)}
            <select aria-label={label(key)} disabled={locked} value={choices[key] ?? ''}
              onChange={e => choose({ ...choices, [key]: e.target.value as 'keep' | 'absorb' })}>
              <option value="">{t('选择保留值')}</option>
              {(['keep', 'absorb'] as const).map(side => <option key={side} value={side}>
                {t(side === 'keep' ? '主体' : '被合入者')} · {preview[side].attributes[key] ?? t('待定')}
              </option>)}
            </select>
          </label>)}
          {[preview.keep, preview.absorb, ...preview.previous].map((p, i) => <div key={p.id} className="story-property">
            <strong>{t(i === 0 ? '主体' : i === 1 ? '被合入者' : '历次合入')} · {p.attributes.display_name} · {p.id}</strong>
            {p.facts.map(f => <small key={f.id}>{label(f.field)} · {f.value ?? t('待定')}<AliasContext value={f.condition} />
              {f.statement && f.statement !== 'affirmed' && t(statements[f.statement])}
              {preview.same_facts[f.id] && ' · ' + t('同一事实，归并依据')}</small>)}
            {p.roles?.map(role => <small key={role.id}>{t('故事角色')} · {[role.name, role.stage, role.identification,
              role.plot_scope, ...role.traits ?? [], role.evidence, role.id].filter(Boolean).join(' · ')}</small>)}
          </div>)}
          {preview.relations.map(edge => <div key={edge.id} className="story-property">
            <strong>{preview.endpoints[edge.source_id]} → {preview.readings[edge.semantic]} → {preview.endpoints[edge.target_id]}</strong>
            <small>{[edge.scope, edge.position, edge.term, ...relationDetails(edge), edge.condition, edge.start_year, edge.end_year,
              edge.evidence, edge.id].filter(v => v !== null && v !== undefined).join(' · ')}</small>
            {preview.duplicates[edge.id] && <small>{t('关系归并至')} · {preview.duplicates[edge.id]}</small>}
          </div>)}
          {preview.evidence.map(entry => <div key={entry.subject_id}>
            {entry.distinctions?.map(r => <p key={r.request_id}>{t('明确区分')} · {r.subject_id} / {r.peer_id} · {r.reason}</p>)}
            <details><summary>{t('核对出处组')} · {entry.subject_id}</summary>
              {entry.items.map(f => <div key={f.id} className="story-property">
                <b>{label(f.field)} · {f.value}</b>
                {f.groups.map((g, index) => <small key={index}>{t(g.stance === 'support' ? '支持' : '反驳')} · {g.sources.map(s =>
                  (f.withdrawn?.some(w => w.request_id === s.request_id && w.kind === s.kind) ? t('已撤回') + ' ' : '') + s.request_id).join(' + ')}</small>)}
                {f.reviews?.map(r => <small key={r.request_id}>{r.scope} · {r.reason}</small>)}
              </div>)}
            </details>
          </div>)}
        </>}
      </div>
    </Modal>
  </>
}

export function StoryLookup({ projectId, choose }: { projectId: string; choose: (person: StoryIdentity) => void }) {
  const t = useUiText()
  const [identityId, setId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [match, setMatch] = useState<{ original: StoryIdentity; current: StoryIdentity }>()
  async function lookup() {
    setBusy(true)
    setMatch(undefined)
    setError('')
    try {
      const { data: original } = await api.getStoryIdentity({ projectId, identityId: identityId.trim() })
      const current = original?.merged_into
        ? (await api.getStoryIdentity({ projectId, identityId: original.merged_into })).data : original
      if (!original || !current || current.merged_into) throw new Error(t('资料已变化，请重新查找'))
      setMatch({ original, current })
    } catch (e) { setError(apiErrorMessage(e)) }
    finally { setBusy(false) }
  }
  return <details>
    <summary>{t('追查合并去向')}</summary>
    <div className="story-property-row">
      <Input aria-label={t('原身份编号')} placeholder={t('原身份编号')} disabled={busy} value={identityId}
        onChange={e => { setId(e.target.value); setMatch(undefined); setError('') }} />
      <Button disabled={!identityId.trim()} loading={busy} onClick={lookup}>{t('追查编号')}</Button>
    </div>
    {error && <Alert type="error" message={error} />}
    {match && <>
      <p>{match.original.attributes.display_name} → {match.current.attributes.display_name} · {match.current.id}</p>
      {match.current.removed ? <small>{t('身份已移除，仅供追查')}</small> : <Button onClick={() => choose(match.current)}>{t('查看当前主体')}</Button>}
    </>}
  </details>
}
