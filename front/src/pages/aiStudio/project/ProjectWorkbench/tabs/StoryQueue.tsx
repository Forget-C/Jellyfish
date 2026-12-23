import { useEffect, useState } from 'react'
import { Alert, Button, Empty, Modal } from 'antd'
import { useUiText } from '../../../../../uiText'
import {
  StudioStoryEvidenceService as api, type StoryConcern, type StoryIdentity, type CandidateResults,
} from '../../../../../services/generated'
import { useWorkspaceDraftStatus } from '../../../directing/WorkspaceDrafts'
import { StoryEvidence } from './StoryEvidence'
import { rows, Sources } from './StorySplits'
import type { Definitions } from './StoryAttributes'

const labels = {
  identity: '待确认身份', duplicate: '疑似重复', dispute: '事实争议', unsupported: '依据待复核',
  stage: '阶段待核对', ownership: '归属待核对', split: '拆分归属待核对', defer: '暂缓核对',
}

function name(item: StoryIdentity) {
  return [item.attributes.display_name, item.attributes.identification || item.id].join(' · ')
}

/** Keep the underlying search and list mounted while inspecting a particular fact. */
export function StoryQueue({ projectId, results, review, definitions, choose, refresh, denied }: {
  projectId: string; results?: CandidateResults; review: number; definitions: Definitions
  choose: (item: StoryIdentity) => void; refresh: () => void; denied: () => void
}) {
  const t = useUiText()
  const { transition } = useWorkspaceDraftStatus()
  const [items, setItems] = useState<StoryConcern[]>()
  const [error, setError] = useState(false)
  const [open, setOpen] = useState(false)
  const [selected, select] = useState<StoryConcern>()
  useEffect(() => {
    if (!results) return
    const request = api.storyReviewQueue({ projectId })
    void request.then(({ data }) => {
      if (!data) throw new Error()
      setItems(data)
      setError(false)
    }).catch(reason => {
      if (request.isCancelled) return
      if (reason.status === 403) denied()
      else setError(true)
    })
    return () => request.cancel()
  }, [projectId, results, review, open, denied])

  const title = t('待核对') + ' · ' + (error || !items ? '—' : items.length)
  const current = items?.find(item => item.id === selected?.id)
  const item = current ?? selected
  const role = item?.identity.roles?.find(r => r.id === item.role_id)
  const note = item?.note_index !== null && item?.note_index !== undefined && role?.notes?.[item.note_index]
  function heading(row: StoryConcern) {
    return [row.reasons.map(key => t(labels[key])).join(' / '), name(row.identity),
      row.peer && name(row.peer), row.relation?.scope,
      row.identity.facts.find(f => f.id === row.fact_id && f.field !== 'identity')?.value,
      row.identity.roles?.find(r => r.id === row.role_id)?.name].filter(Boolean).join(' · ')
  }
  return <>
    <Button onClick={() => transition(() => setOpen(true))}>{title}</Button>
    <Modal open={open} footer={null} title={title} width={640}
      onCancel={() => transition(() => { setOpen(false); select(undefined) })}>
      {error && <Alert type="error" message={t('读取故事资料失败')} action={<Button onClick={refresh}>{t('重试')}</Button>} />}
      <div hidden={!!item}>
        <div className="story-queue story-search">
          {items?.map(row => <button key={row.id} className="story-source" onClick={() => select(row)}>
            {heading(row)}
          </button>)}
          {!error && items?.length === 0 && <Empty description={t('暂无待核对事项')} />}
        </div>
      </div>
      {item && <div className="story-queue story-preview story-search">
        <Button onClick={() => transition(() => select(undefined))}>{t('返回待核对列表')}</Button>
        <strong>{heading(item)}</strong>
        <small>{item.id}</small>
        {!current && !error && <Alert type="success" message={t('本项已移出待核对列表')} />}
        {item.relation && <span>{[item.relation.term, item.relation.condition, item.relation.position,
          item.relation.start_year, item.relation.end_year, item.relation.evidence].filter(v => v !== null && v !== undefined).join(' · ')}</span>}
        {role && <div>{role.stage} · {role.plot_scope} · {role.evidence} · {role.decision_id}</div>}
        {note && <div>{t(note.label)} · {note.value} · {note.evidence} · {note.decision}</div>}
        {item.split && <>
          <small>{t('未分配资料不参与正式判断，可从撤销记录核对原拆分。')}</small>
          {rows(item.split, definitions).filter(row => item.unassigned?.includes(row.id)).map(row =>
            <article key={row.id}>{row.title}<Sources facts={row.facts} /></article>)}
        </>}
        {item.fact_id && <StoryEvidence key={item.id} initialFact={item.fact_id} definitions={definitions}
          subject={item.relation ?? item.identity} peers={item.peer ? [item.peer] : []} reviewed={refresh} />}
        {!item.split && <Button onClick={() => transition(() => {
          setOpen(false); select(undefined); choose(item.identity)
        })}>{t('定位身份资料')}</Button>}
      </div>}
    </Modal>
  </>
}
