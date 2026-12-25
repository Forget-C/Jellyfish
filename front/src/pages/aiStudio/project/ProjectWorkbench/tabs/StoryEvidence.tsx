import { ChapterSourceLink } from '../../../chapter/components/ChapterSourceLink'
import { actions, StoryReview } from './StoryReview'
import { useEffect, useState } from 'react'
import { Alert, Button, Input } from 'antd'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import {
  StudioStoryEvidenceService as api, type EvidenceReport, type EvidenceWrite, type DecisionRef,
  type StoryIdentity, type StoryRelation, type StoryFact,
} from '../../../../../services/generated'
import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'
import { AliasContext } from './StoryAliases'
import { statements, type Definitions } from './StoryAttributes'

export const fields: Record<string, string> = {
  aliases: '称谓', share: '已知份额', name: '联系名称', role: '双方作用', source_role: '起点作用', target_role: '终点作用',
  position: '职务', start_year: '剧情开始年', end_year: '剧情结束年', condition: '叙事条件',
  identity: '身份成立', display_name: '显示名称', kind: '类型', semantic: '关系', term: '原始称呼', kinship_type: '亲属细节', scope: '适用范围',
}
const blank = (): DecisionRef => ({ kind: 'identity', request_id: '' })
const draft = (fact_id: string): EvidenceWrite => ({
  fact_id, request_id: crypto.randomUUID(), stance: 'support', sources: [blank()],
})

/** Only saved values can receive evidence. Unsaved editor fields never change the target. */
export function StoryEvidence({ subject, definitions = {}, roles = {}, peers = [], initialFact, reviewed }: {
  initialFact?: string; subject: StoryIdentity | (Pick<StoryRelation, 'project_id' | 'id'> & { revision?: number }); definitions?: Definitions; roles?: Record<string, string[]>; peers?: StoryIdentity[]; reviewed?: () => void
}) {
  const t = useUiText()
  const kind = 'facts' in subject ? 'identity' : 'relation'
  const target = { kind, projectId: subject.project_id, subjectId: subject.id } as const
  const [reviewing, setReviewing] = useState(false)
  const [opened, setOpened] = useState(!!initialFact)
  const [report, setReport] = useState<EvidenceReport>()
  const [change, setChange] = useState(() => draft(initialFact ?? ''))
  const [unavailable, setUnavailable] = useState<string>()
  const [sourceReceipt, setSourceReceipt] = useState('')
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, reload] = useState(0)
  useEffect(() => {
    if (!opened) return
    const request = api.storyEvidence({ kind, projectId: subject.project_id, subjectId: subject.id })
    void request.then(({ data }) => {
      if (!data) throw new Error(t('读取故事资料失败'))
      setReport(data)
      setChange(prev => initialFact || data.items.some(item => item.id === prev.fact_id) || prev.sources.some(item => item.request_id)
        ? prev : draft(data.items[0].id))
      setError('')
    }).catch(reason => { if (!request.isCancelled) setError(
      t(reason.status === 403 ? '无权查证，出处状态未变' : '暂时无法查证，出处状态未变') + ' · ' + apiErrorMessage(reason),
    ) })
    return () => request.cancel()
  }, [opened, kind, subject.project_id, subject.id, subject.revision, refresh, initialFact, t])

  const fact = report?.items.find(item => item.id === change.fact_id)
  const dirty = change.sources.some(source => source.request_id)
  function edit(patch: Partial<EvidenceWrite>) {
    setChange({ ...change, ...patch, request_id: crypto.randomUUID() })
    setSaved('')
    setError('')
  }
  function source(index: number, patch: Partial<DecisionRef>) {
    edit({ sources: change.sources.map((item, i) => i === index ? { ...item, ...patch } : item) })
  }
  async function toggleSource(source: DecisionRef, withdrawn: boolean) {
    if (!fact || busy) return
    setBusy(true)
    setSourceReceipt('')
    try {
      const request_id = crypto.randomUUID()
      const { data } = await api.changeStorySource({ ...target, requestBody: {
        request_id, source, withdrawn, fact_id: fact.id, expected_count: fact.changes?.length ?? 0,
      } })
      if (data?.request_id !== request_id || data.fact_id !== fact.id) throw new Error(t('未收到保存回执'))
      setSourceReceipt(request_id)
      reload(n => n + 1)
      reviewed?.()
    } catch (reason) {
      setError(apiErrorMessage(reason))
    } finally { setBusy(false) }
  }
  async function save() {
    if (!fact || busy || change.sources.some(item => !item.request_id)) return false
    setBusy(true)
    try {
      const { data } = await api.addStoryEvidence({ ...target, requestBody: change })
      if (data?.request_id !== change.request_id || data.fact_id !== fact.id) throw new Error(t('未收到保存回执'))
      setChange(draft(fact.id))
      setSaved(data.request_id)
      reviewed?.()
      reload(value => value + 1)
      return true
    } catch (reason) {
      setError(apiErrorMessage(reason))
      return false
    } finally { setBusy(false) }
  }
  useWorkspaceDraft({ name: t('依据组'), dirty, busy, save, discard: () => setChange(draft(change.fact_id)) })
  const value = (item: StoryFact) => item.field === 'semantic' ? t(roles[item.value ?? '']?.[0] ?? item.value ?? '')
    : item.value ?? t('待定')
  const label = (item: StoryFact) => t(fields[item.field] ?? definitions[item.field]?.label ?? item.field)
  const status = (item: StoryFact & { pending?: boolean }) => [
    item.origin === 'chapter' ? t('章节发现') : t('人工设定'),
    item.confirmation === 'confirmed' ? t('已确认') : item.confirmation,
    item.pending ? t('依据待复核') : item.validity === 'valid' ? t('依据有效') : item.validity,
    t(statements[item.statement ?? 'affirmed']),
  ].join(' · ')
  const direction = (stance: string) => stance === 'support' ? t('支持') : t('反证')
  return <details open={opened} className="story-evidence" onToggle={e => { setOpened(e.currentTarget.open) }}>
    <summary>{t(kind === 'identity' ? '身份事实依据' : '关系事实依据')}</summary>
    <fieldset disabled={busy}>
      {report && <label>{t('核对事实')}<select aria-label={t('核对事实')} value={change.fact_id} disabled={dirty || reviewing}
        onChange={e => { setSaved(''); setSourceReceipt(''); setChange(draft(e.target.value)) }}>
        {!fact && <option value={change.fact_id}>{t('原事实已变化')}</option>}
        {report.items.map(item => <option key={item.id} value={item.id}>{label(item)} · {value(item)}{item.pending && ' · ' + t('依据待复核')}</option>)}
      </select></label>}
      {report?.distinctions?.map(item => <div key={item.request_id}>
        {t('已明确区分身份')} · {item.subject_id === subject.id ? item.peer_id : item.subject_id} · {item.reason}
      </div>)}
      {report?.history?.map(item => <div key={item.request_id}>
        {t('历史决定')} · {label(item.original)} · {value(item.original)} · {t(actions[item.action])} · {item.scope} · {item.reason}
      </div>)}
      {fact && <>
        <div>{value(fact)} · {kind === 'identity' ? t('项目设定') : fact.scope}<AliasContext value={fact.condition} /></div>
        <small>{status(fact)}</small>
        {sourceReceipt && <small role="status">{t('已更新出处')} · {sourceReceipt}</small>}
        {fact.pending && <Alert type="warning" message={t('本项缺少完整支持或存在反证，已暂停采用。原确认保留。')} />}
        {fact.groups.map(group => <div key={group.sources[0].kind + group.sources[0].request_id}>
          <strong>{direction(group.stance)} · {t(group.sources.length > 1 ? '须合读' : '独立成立')}</strong>
          {group.sources.map(ref => {
            const original = report?.decisions.find(item => item.request_id === ref.request_id &&
              ('facts' in item ? 'identity' : 'relation') === ref.kind)
            const citation = report?.citations?.[ref.request_id]
            const withdrawn = fact.withdrawn?.some(item => item.kind === ref.kind && item.request_id === ref.request_id)
            return <details key={ref.kind + ref.request_id}>
              <summary className="story-source">{ref.kind === 'setting' && t('独立项目设定') + ' · '}{ref.request_id}{withdrawn && ' · ' + t('已撤回')}</summary>
              {citation ? <p>{t('第')} {citation.chapter_index} {t('章')} · #{citation.start + 1}「{citation.sentence}」</p>
                : (ref.request_id === unavailable || ref.kind === 'chapter' || (fact.origin === 'chapter' && ref.request_id === fact.decision_id)) && <p>{t('原章出处暂不可读')}</p>}
              {citation && !withdrawn && <ChapterSourceLink chapterId={citation.chapter_id} projectId={subject.project_id}
                onUnavailable={() => {
                  setUnavailable(ref.request_id)
                  setReport(current => current && { ...current, citations: {} })
                  reload(n => n + 1)
                }}
                start={citation.start} excerpt={citation.excerpt} judgment={[label(fact), value(fact), fact.scope].filter(Boolean).join(' · ')}
                verify={async () => {
                  const { data } = await api.storyEvidence(target)
                  const current = data?.citations?.[ref.request_id]
                  return current?.chapter_id === citation.chapter_id && current.start === citation.start &&
                    current.excerpt === citation.excerpt && current.sentence === citation.sentence
                }} />}
              {ref.kind === 'chapter' && group.stance === 'against'
                ? <p>{t('原章反证随正式保存同步，请回原章核实。')}</p>
                : <Button disabled={dirty || reviewing} onClick={() => void toggleSource(ref, !withdrawn)}>
                  {t(withdrawn ? '补回此项出处' : '撤回此项出处')}
                </Button>}
              {original && ('facts' in original ? original.facts.map(item =>
                <div key={item.id}>{label(item)} · {value(item)}<AliasContext value={item.condition} /></div>)
                : <div>{original.evidence} · {original.scope} · {original.term} · {original.kinship_type}</div>)}
            </details>
          })}
        </div>)}
        <StoryReview key={fact.id} target={target} editing={setReviewing} fact={fact} peers={peers}
          done={() => { reload(n => n + 1); reviewed?.() }} />
      </>}
      {report && <>
        <label>{t('作用方向')}<select aria-label={t('作用方向')} value={change.stance}
          onChange={e => edit({ stance: e.target.value as EvidenceWrite['stance'] })}>
          <option value="support">{t('支持')}</option><option value="against">{t('反证')}</option>
        </select></label>
        <small>{t('从已保存的身份或关系复制原始决定编号。每次保存一组，组内材料须合读。')}</small>
        {change.sources.map((item, index) => <div key={index} className="story-evidence-row">
          <select aria-label={t('出处类型') + ' ' + (index + 1)} value={item.kind}
            onChange={e => source(index, { kind: e.target.value as DecisionRef['kind'] })}>
            <option value="identity">{t('身份')}</option><option value="relation">{t('关系')}</option>
          </select>
          <Input aria-label={t('决定编号') + ' ' + (index + 1)} placeholder={t('决定编号')} value={item.request_id}
            onChange={e => source(index, { request_id: e.target.value.trim() })} />
          {change.sources.length > 1 && <Button onClick={() => edit({ sources: change.sources.filter((_, i) => index !== i) })}>
            {t('移除')}</Button>}
        </div>)}
        <Button disabled={change.sources.length >= 32} onClick={() => edit({ sources: [...change.sources, blank()] })}>
          {t('添加合读材料')}</Button>
        <Button type="primary" loading={busy} disabled={!fact || change.sources.some(item => !item.request_id)}
          onClick={() => void save()}>{t('保存依据组')}</Button>
        {saved && <small role="status">{t('已保存依据组')} · {saved}</small>}
      </>}
      {error && <Alert type="error" message={error} action={<Button onClick={() => reload(n => n + 1)}>{t('重试读取')}</Button>} />}
    </fieldset>
  </details>
}
