import { rejected } from './storyReceipt'
import { useState } from 'react'
import { Alert, Button, Modal } from 'antd'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import {
  StudioStoryIdentitiesService as api, type RemovalPreview, type RemovalReceipt, type StoryIdentity,
} from '../../../../../services/generated'

export function StoryRemoval({ current, disabled, saved }: {
  current: StoryIdentity; disabled: boolean; saved: (receipt: RemovalReceipt) => void
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [plan, setPlan] = useState<RemovalPreview>()
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState('')
  const [requestId, setRequestId] = useState('')
  const projectId = current.project_id
  const target = { identity_id: current.id }
  async function preview() {
    setOpen(true)
    setBusy(true)
    setError('')
    setPlan(undefined)
    try {
      const { data } = await api.previewIdentityRemoval({ projectId, requestBody: target })
      if (!data?.basis || data.identity.id !== current.id || data.identity.project_id !== projectId)
        throw new Error(t('未收到预览'))
      setPlan(data)
      setRequestId(crypto.randomUUID())
    } catch (reason) { setError(apiErrorMessage(reason)) }
    finally { setBusy(false) }
  }
  async function commit(unlink: boolean) {
    if (!plan?.basis) return
    setBusy(true)
    try {
      if (unlink) {
        const { data } = await api.unlinkIdentityChapters({
          projectId, requestBody: { ...target, request_id: requestId, basis: plan.basis },
        })
        if (data?.change_id !== requestId) throw new Error(t('未收到保存回执'))
        setOpen(false)
        return
      }
      const { data } = await api.commitIdentityRemoval({
        projectId, requestBody: { ...target, request_id: requestId, basis: plan.basis },
      })
      if (!data?.result.removed || data.result.id !== current.id || data.result.project_id !== projectId
        || data.request_id !== requestId) throw new Error(t('未收到保存回执'))
      setOpen(false)
      saved(data)
    } catch (reason) {
      const unknown = !rejected(reason)
      setUncertain(unknown)
      if (!unknown) setPlan(undefined)
      setError(unknown ? t('结果不明，请用原请求重试') : apiErrorMessage(reason))
    } finally { setBusy(false) }
  }
  const actionLabel = t(uncertain ? '原请求重试' : plan ? '确认移除' : '重新预览')
  return <>
    <Button danger disabled={disabled} onClick={preview}>{t('移除身份')}</Button>
    <Modal open={open} title={t('核对移除影响')} onCancel={() => setOpen(false)}
      maskClosable={false} keyboard={!busy && !uncertain} closable={!busy && !uncertain}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}
      footer={<>
        <Button disabled={busy || uncertain} onClick={() => setOpen(false)}>{t('取消移除')}</Button>
        {!!plan?.chapters?.length && <Button danger loading={busy} onClick={() => void commit(true)}>
          {t(uncertain ? '重试解除' : '解除全部章节关联')}
        </Button>}
        <Button type="primary" aria-label={actionLabel} aria-busy={busy} danger={!!plan} disabled={!!plan?.blockers.length} loading={busy}
          onClick={plan ? () => void commit(false) : preview}>{actionLabel}</Button>
      </>}>
      {error && <Alert type="error" message={error} />}
      {plan && <div className="story-search">
        <strong>{plan.identity.attributes.display_name} · {plan.identity.id}</strong>
        <Alert type="warning" message={t('移除身份不能撤销。此身份将退出候选，保留原编号、依据和人工决定。章节、文件、制作资产和拍摄成果不变。')} />
        {plan.blockers.map(reason => <Alert type="error" key={reason} message={t(reason)} />)}
        {!!plan.chapters?.length && <>
          <small>{t('解除后保留身份和章稿，撤回这些章节提供的相关依据。移除身份需另行确认。')}</small>
          {plan.chapters.map(link => <small key={link.id}>
            {t('第')} {link.index} {t('章')} · {link.target} · {link.roles.join('、')}
          </small>)}
        </>}
        {!plan.blockers.length && <small>{t('未发现需解除或改派的引用')}</small>}
        {plan.previous.map(item => <small key={item.id}>{t('合入身份')} · {item.attributes.display_name} · {item.id}</small>)}
        {plan.identity.roles?.map(role => <small key={role.id}>{role.name} · {role.stage} · {role.evidence}</small>)}
        {plan.relations.map(edge => <small key={edge.id}>
          {[plan.endpoints[edge.source_id], plan.endpoints[edge.target_id], edge.scope, edge.term, edge.kinship_type, edge.condition, edge.position,
            edge.start_year, edge.end_year, edge.evidence, edge.id].filter(value => value !== null && value !== undefined).join(' · ')}
        </small>)}
        <details>
          <summary>{t('核对保留的事实依据与决定')}</summary>
          {plan.evidence.items.map(item => <div key={item.id} className="story-property">
            <b>{item.value ?? t('身份成立')}</b>
            {item.groups.map((group, index) => <small key={index}>
              {t(group.stance === 'support' ? '支持' : '反驳')} · {group.sources.map(ref => ref.request_id).join(' + ')}
            </small>)}
            {item.reviews?.map(review => <small key={review.request_id}>{review.scope} · {review.reason}</small>)}
          </div>)}
          {plan.evidence.distinctions?.map(item => <small key={item.request_id}>{item.scope} · {item.reason}</small>)}
        </details>
      </div>}
    </Modal>
  </>
}
