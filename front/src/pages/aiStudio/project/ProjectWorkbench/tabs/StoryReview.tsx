import { useState } from 'react'
import { Alert, Button, Input } from 'antd'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import {
  StudioStoryEvidenceService as api, type EvidenceFact, type ReviewWrite, type StoryIdentity,
} from '../../../../../services/generated'
import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'

export const actions: Record<ReviewWrite['action'], string> = {
  doubt: '保留怀疑', dialogue: '记录对白', retelling: '记录转述', conflict: '同范围实质反证',
  keep: '保留原值', defer: '暂缓核对', exclude: '明确排除', revise: '修订原核对决定',
  phase: '分期成立', independent: '确认独立设定', revoke: '撤销阻断决定', distinct: '明确区分两个身份',
}

/** The draft keeps the reviewed version even when another editor changes the fact. */
export function StoryReview({ fact, target, peers, done, editing }: {
  fact: EvidenceFact
  target: { kind: 'identity' | 'relation'; projectId: string; subjectId: string }
  peers: StoryIdentity[]
  done: () => void
  editing: (value: boolean) => void
}) {
  const t = useUiText()
  const [draft, setDraft] = useState<ReviewWrite>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const current = draft ?? {
    fact_id: fact.id, expected_count: fact.reviews?.length ?? 0,
    action: 'doubt', scope: fact.scope, reason: '', peer_id: null,
  }
  function edit(patch: Partial<ReviewWrite>) {
    editing(true)
    setDraft({ ...current, ...patch, request_id: crypto.randomUUID() })
    setError('')
    setSaved('')
  }
  const valid = current.reason.trim() && current.scope.trim() && (current.action !== 'distinct' || current.peer_id)
  async function save() {
    if (!draft || busy || !valid) return false
    setBusy(true)
    try {
      const { data } = await api.reviewStoryFact({ ...target, requestBody: draft })
      if (data?.request_id !== draft.request_id || data.fact_id !== fact.id) throw new Error(t('未收到保存回执'))
      editing(false)
      setDraft(undefined)
      setSaved(data.request_id)
      done()
      return true
    } catch (reason) {
      setError(apiErrorMessage(reason))
      return false
    } finally { setBusy(false) }
  }
  useWorkspaceDraft({ name: t('核对决定'), dirty: !!draft, busy, save, discard: () => { editing(false); setDraft(undefined) } })
  const pairs = new Set<string>()
  for (const note of fact.reviews ?? []) {
    if (!note.peer_id) continue
    if (note.action === 'distinct') pairs.add(note.peer_id)
    else pairs.delete(note.peer_id)
  }
  const chapterConflict = fact.groups.some(group => group.stance === 'against' &&
    group.sources.some(ref => ref.kind === 'chapter') &&
    !group.sources.some(ref => fact.withdrawn?.some(item => item.request_id === ref.request_id && item.kind === ref.kind)))
  const resolving = !current.peer_id && ['phase', 'revise', 'independent', 'revoke'].includes(current.action)
  return <>
    {fact.blocked && <Alert type="warning" message={t('已暂停正式使用，保留原值不会消除冲突')} />}
    {fact.reviews?.map(item => <div key={item.request_id}>
      <strong>{t(actions[item.action])} · {item.scope}</strong>
      <div>{item.reason}</div>
    </div>)}
    <details>
      <summary>{t('核对反证与人工决定')}</summary>
      <fieldset disabled={busy}>
        <small>{t('对白、转述与怀疑只留作查证。请对照原值、依据与适用条件，明确同范围冲突后暂停正式使用。')}</small>
        <label>{t('处理方式')}<select value={current.action} onChange={e => edit({
          action: e.target.value as ReviewWrite['action'], peer_id: null, scope: fact.scope,
        })}>
          {Object.entries(actions).filter(([key]) => key !== 'distinct' || fact.field === 'identity')
            .map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
        </select></label>
        {current.action === 'distinct' && <label>{t('排除为同一身份')}<select value={current.peer_id ?? ''}
          onChange={e => edit({ peer_id: e.target.value || null })}>
          <option value="">{t('从当前候选选择另一位')}</option>
          {peers.filter(peer => peer.id !== target.subjectId).map(peer => <option key={peer.id} value={peer.id}>
            {peer.attributes.display_name} · {peer.attributes.identification || peer.id}
          </option>)}
        </select></label>}
        {current.action === 'revoke' && pairs.size > 0 && <label>{t('撤销对象')}<select value={current.peer_id ?? ''}
          onChange={e => edit({ peer_id: e.target.value || null })}>
          <option value="">{t('当前事实的阻断')}</option>
          {[...pairs].map(id => <option key={id} value={id}>{t('身份区分')} · {id}</option>)}
        </select></label>}
        <label>{t('判断适用条件')}<Input maxLength={255} value={current.scope} onChange={e => edit({ scope: e.target.value })} /></label>
        <label>{t('说法或决定依据')}<Input.TextArea maxLength={255} value={current.reason}
          onChange={e => edit({ reason: e.target.value })} /></label>
        {chapterConflict && <small>{t('分期、改判、暂缓或另立设定后，反证撤回仍须复核原关系。请分别保存不同时期的关系。')}</small>}
        {resolving && !chapterConflict && <small>{t('此操作解除本项阻断，保留原值。修改具体资料请再编辑原设定。')}</small>}
        {error && <Alert type="error" message={error} />}
        <Button disabled={!valid} loading={busy} onClick={() => void save()}>{t('保存核对决定')}</Button>
        {draft && <Button onClick={() => { editing(false); setDraft(undefined); setError('') }}>{t('取消核对')}</Button>}
        {saved && <small role="status">{t('已保存核对决定')} · {saved}</small>}
      </fieldset>
    </details>
  </>
}
