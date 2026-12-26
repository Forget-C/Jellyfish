import { ChapterSourceLink } from '../../../chapter/components/ChapterSourceLink'
import { useTranslation } from 'react-i18next'
import { changes as changeLabels } from '../../../chapter/components/ChapterStoryFacts'
import { Alert, Spin } from 'antd'
import { useEffect, useState } from 'react'
import { StudioChaptersService } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { useUiText } from '../../../../../uiText'
import type { AutomaticReading } from '../../../chapter/components/ReferenceReader'

type Event = NonNullable<AutomaticReading['events']>[number]
type Relation = NonNullable<AutomaticReading['relations']>[number] & { source_name: string; target_name: string }
export type Sources = {
  events: (Event | null)[]
  relations: (Relation | null)[]
}
type Changes = Sources & { revision: number; items: (Sources & { kind: string; text?: string })[] }
type Location = { projectId: string; chapterId: string; onUnavailable: () => void }

export function OutlineChanges(props: Location) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('查看剧情变化')}</summary>
    {open && <ChangesReader key={props.chapterId} {...props} />}
  </details>
}

function ChangesReader({ projectId, chapterId, onUnavailable }: Location) {
  const t = useUiText()
  const [changes, setChanges] = useState<Changes>()
  const [error, setError] = useState('')
  useEffect(() => {
    const request = StudioChaptersService.chapterOutlineChanges({ projectId, chapterId })
    request.then(({ data }) => {
      if (data) setChanges(data as Changes)
      else setError(t('依据缺失或待复核'))
    }).catch(reason => { if (!request.isCancelled) setError(apiErrorMessage(reason)) })
    return () => request.cancel()
  }, [projectId, chapterId, t])
  if (error) return <Alert type="warning" message={error} />
  if (!changes) return <Spin />
  return <>
    <small>{t('正式记录')} #{changes.revision} · {t('大纲转述不增加依据。')}</small>
    <Evidence {...changes} projectId={projectId} chapterId={chapterId} onUnavailable={onUnavailable} />
    {changes.items.map((item, index) => <details key={index}>
      <summary>{t(item.kind)} · {item.text || t('依据缺失或待复核')}</summary>
      <Evidence {...item} revision={changes.revision} projectId={projectId} chapterId={chapterId} onUnavailable={onUnavailable} />
    </details>)}
  </>
}

type Origin = Location & { revision: number }
function Original({ origin, quote, judgment }: { origin: Origin; quote: { start: number; excerpt: string }; judgment: string }) {
  const { chapterId, projectId, revision } = origin
  return <ChapterSourceLink chapterId={chapterId} projectId={projectId} start={quote.start} excerpt={quote.excerpt}
    onUnavailable={origin.onUnavailable} judgment={judgment} verify={async () => {
      const { data } = await StudioChaptersService.chapterOutlineChanges({ chapterId, projectId })
      return data?.revision === revision
    }} />
}

export function Evidence({ events, relations, ...origin }: Sources & Origin) {
  const t = useUiText()
  const english = useTranslation().i18n.language.startsWith('en')
  const missing = t('依据缺失或待复核')
  return <>
    {!events.length && !relations.length && <p>{missing}</p>}
    {events.map((event, index) => event ? <EventEvidence key={index} event={event} origin={origin} />
      : <p key={index}>{t('事件')} {index + 1} · {missing}</p>)}
    {relations.map((row, index) => row ? <details key={index}>
      <summary>{[row.source_name, english ? row.forward_en : row.forward, row.target_name, row.scope,
        ...Object.values(row.qualifiers ?? {}), row.period && t(changeLabels[row.period.change]), row.period?.when, row.period?.until].filter(Boolean).join(' · ')}</summary>
      {row.restriction && <p>{row.restriction}</p>}
      {[row, ...row.joint_sources ?? [], ...row.event_links ?? []].map((quote, i) =>
        <blockquote key={i}>{quote.excerpt} [{quote.start}, {quote.start + Array.from(quote.excerpt).length})
          <Original origin={origin} quote={quote} judgment={[row.source_name, english ? row.forward_en : row.forward, row.target_name, row.scope].join(' · ')} />
        </blockquote>)}
      {row.conflicting_views?.map((quote, i) => <p key={i}>{t('反证')} · {quote.excerpt}</p>)}
    </details> : <p key={index}>{t('关系')} {index + 1} · {missing}</p>)}
  </>
}

function EventEvidence({ event, origin }: { event: Event; origin: Origin }) {
  const t = useUiText()
  const { cognition, statement, reception, transfer, outcome, participants } = event
  const name = (id: string) => participants.find(person => person.identity_id === id)?.name
  return <details>
    <summary>{event.action}</summary>
    <p>{t('发生时期')} · {event.story_time} · {event.layer} · {t(event.nature)} · {t(event.audience)}</p>
    {event.accounts?.map((account, i) => <p key={i}>
      {t('叙述视点')} · {account.viewpoint} · {account.told_at} · {account.excerpt}
    </p>)}
    {participants.map((person, index) => <div key={index}>
      {person.name} · {[person.role, ...person.additional_roles ?? []].map(role => t(role)).join('、')}
      {person.states?.map((state, i) => <p key={i}>{t(changeLabels[state.change])} · {state.value} · {state.excerpt}</p>)}
    </div>)}
    {cognition && <p>{t(cognition.stance)} · {cognition.scope} · {cognition.excerpt} · {cognition.basis.excerpt}</p>}
    {statement && <p>{t(statement.channel)} · {t(statement.stance)} · {statement.scope} · {statement.excerpt}</p>}
    {reception && <p>{t(reception.channel)} · {reception.excerpt} · {reception.basis.excerpt}</p>}
    {transfer && outcome && name(transfer.ended) && name(transfer.started) && name(transfer.item) &&
      <p>{name(transfer.item)} · {name(transfer.ended)}{t('结束持有')} · {name(transfer.started)}{t('开始持有')}</p>}
    {outcome && <p>{t('结果')} · {outcome.excerpt}</p>}
    {event.restriction && <p>{event.restriction}</p>}
    <Original origin={origin} quote={event} judgment={[...participants.map(person => person.name), event.action, event.story_time, event.layer].join(' · ')} />
    <blockquote>{event.excerpt} [{event.start}, {event.end})</blockquote>
  </details>
}
