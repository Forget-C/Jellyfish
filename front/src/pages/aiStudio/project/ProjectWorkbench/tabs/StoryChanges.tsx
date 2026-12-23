import { StoryReviewItems } from './StoryReviewItems'
import { rejected } from './storyReceipt'
import { relationDetails } from './storyRelationDetails'
import { useState } from 'react'
import { Alert, Button, Checkbox, Input, Modal } from 'antd'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import {
  StudioStoryChangesService as api, type DirectRelations, type RelationEdit,
  type StoryCommit, type StoryPreview, type StoryChangeReceipt,
} from '../../../../../services/generated'

type Plan = { preview: StoryPreview; command: StoryCommit }

export function StoryChanges({ projectId, relations, refresh }: {
  projectId: string; relations: DirectRelations; refresh: () => void
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<RelationEdit[]>([])
  const [plan, setPlan] = useState<Plan>()
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState<StoryChangeReceipt>()
  function select(next: RelationEdit[]) {
    setItems(next)
    setPlan(undefined)
    setError('')
  }
  function close() {
    select([])
    setOpen(false)
  }
  async function preview() {
    setBusy(true)
    setError('')
    try {
      const { data } = await api.previewStoryChanges({ projectId, requestBody: { items } })
      if (!data) throw new Error(t('未收到预览'))
      setPlan({ preview: data, command: { items, basis: data.basis, request_id: crypto.randomUUID() } })
    } catch (reason) {
      setError(apiErrorMessage(reason))
    } finally { setBusy(false) }
  }
  async function commit() {
    if (!plan) return
    setBusy(true)
    try {
      const { data } = await api.commitStoryChanges({ projectId, requestBody: plan.command })
      if (!data || data.project_id !== projectId || data.request_id !== plan.command.request_id)
        throw new Error(t('未收到保存回执'))
      setSaved(data)
      setUncertain(false)
      close()
      refresh()
    } catch (reason) {
      const unknown = !rejected(reason)
      setUncertain(unknown)
      if (!unknown) setPlan(undefined)
      setError(unknown ? t('结果不明，请用原请求重试') : apiErrorMessage(reason))
    } finally { setBusy(false) }
  }
  const valid = items.length > 0 && items.every(item => item.unlink || item.scope?.trim())
  const blocked = plan?.preview.items.some(item => item.facts.some(fact => fact.blocked))
  const actionLabel = t(uncertain ? '原请求重试' : plan ? '确认提交' : '预览变更')
  return <>
    <Button disabled={!relations.items.length} onClick={() => setOpen(true)}>{t('批量修订或解除')}</Button>
    {saved && <small role="status">{t('已提交 {{count}} 项', { count: saved.results.length })} · {saved.request_id}</small>}
    <Modal open={open} title={t('批量修订或解除')} onCancel={close} closable={!busy && !uncertain}
      keyboard={!busy && !uncertain} maskClosable={false} footer={<>
        <Button disabled={busy || uncertain} onClick={close}>{t('取消变更')}</Button>
        <Button type="primary" aria-label={actionLabel} aria-busy={busy} disabled={!valid || blocked} loading={busy} onClick={plan ? commit : preview}>
          {actionLabel}
        </Button>
      </>}>
      <div className="story-search" style={{ overflowWrap: 'anywhere' }}>
        <small>{t('从已载入的关系中选择，最多 30 条。每条关系和它的限定须一并处理。')}</small>
        <small>{t('解除关联用于纠正从未成立的误录。任职曾经成立时，请返回关系详情填写剧情结束年，保留历史时段。')}</small>
        {!plan && relations.items.map(row => {
          const chosen = items.find(item => item.relation_id === row.id)
          const title = [relations.names[row.source_id], t(relations.roles[row.semantic][0]),
            relations.names[row.target_id], row.scope, row.condition, row.position, ...relationDetails(row),
            row.start_year, row.end_year].filter(value => value !== null && value !== undefined).join(' · ')
          const replace = (value: RelationEdit) => select(items.map(item => item === chosen ? value : item))
          return <div className="story-property" role="group" aria-label={title} key={row.id}>
            <Checkbox checked={!!chosen} disabled={busy || uncertain || (!chosen && items.length >= 30)}
              onChange={e => select(e.target.checked ? [...items, { relation_id: row.id, scope: '' }]
                : items.filter(item => item !== chosen))}>{title}</Checkbox>
            {chosen && <>
              <select aria-label={t('处理方式')} disabled={busy || uncertain} value={chosen.unlink ? 'unlink' : 'edit'}
                onChange={e => replace(e.target.value === 'unlink' ? { relation_id: row.id, unlink: true }
                  : { relation_id: row.id, scope: '' })}>
                <option value="edit">{t('修订范围')}</option>
                <option value="unlink">{t('解除关联')}</option>
              </select>
              {!chosen.unlink && <Input disabled={busy || uncertain} aria-label={t('修订后的范围')}
                placeholder={t('修订后的范围')} maxLength={255} value={chosen.scope ?? ''}
                onChange={e => replace({ ...chosen, scope: e.target.value })} />}
            </>}
          </div>
        })}
        {error && <Alert type="error" message={error} />}
        {plan && <>
          <Alert type="warning" message={t('本批共同提交。两端关系与路径同步更新，原依据保留在原决定中，不自动转入新设定。')} />
          <Button disabled={busy || uncertain} onClick={() => setPlan(undefined)}>{t('返回修改')}</Button>
          <StoryReviewItems items={plan.preview.items}
            summary={t('修订 {{edit}} 项，解除关联 {{unlink}} 项', { edit: items.filter(i => !i.unlink).length, unlink: items.filter(i => i.unlink).length })}
            title={({ before, endpoints }) => [endpoints[before.source_id], endpoints[before.target_id], before.scope].join(' · ')}>
            {({ before, after, endpoints, facts }) =>
            <div key={before.id} className="story-property">
              <strong>{endpoints[before.source_id]} · {t(relations.roles[before.semantic][0])} · {endpoints[before.target_id]}</strong>
              <b>{before.scope} → {after.unlink ? t('解除关联') : after.scope}</b>
              <small>{t('一并处理')} · {facts.map(fact => fact.field === 'semantic'
                ? t(relations.roles[before.semantic][0]) : fact.value).join(' · ')}</small>
              {facts.some(fact => fact.blocked) && <Alert type="error" message={t('请先核对本条关系的反证或排除决定')} />}
              <small>{before.evidence} · {before.id}</small>
              <small>{t('出处')} · {before.request_id}</small>
              <details>
                <summary>{t('按事实核对依据和决定')}</summary>
                {facts.map(fact => <div key={fact.id} className="story-property">
                  <b>{fact.field === 'semantic' ? t(relations.roles[before.semantic][0]) : fact.value}</b>
                  {fact.groups.map((group, index) => <small key={index}>
                    {t(group.stance === 'support' ? '支持' : '反驳')} · {group.sources.map(s =>
                      (fact.withdrawn?.some(ref => ref.kind === s.kind && ref.request_id === s.request_id)
                        ? t('已撤回') + ' ' : '') + s.request_id).join(' + ')}
                  </small>)}
                  {fact.reviews?.map(review => <small key={review.request_id}>{review.scope} · {review.reason}</small>)}
                </div>)}
              </details>
            </div>}
          </StoryReviewItems>
        </>}
      </div>
    </Modal>
  </>
}
