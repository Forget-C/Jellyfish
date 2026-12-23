import type { AutomaticReading } from './ReferenceReader'
import { Button, Input, Modal } from 'antd'
import { useRef, useState } from 'react'
import { useUiText } from '../../../../uiText'
import type { SourceSpan } from '../../../../services/generated'
import catalog from '../../storyFields.json'

const dimensions = { speaker: '说话人', relationship: '关系', time: '时间', place: '地点', stage: '剧情阶段' }
type Alias = {
  excerpt: string
  start: number
  end: number
  conditions: Partial<Record<keyof typeof dimensions, string>>
  needs_review?: boolean
}
type Basis = SourceSpan & { needs_review?: boolean; unit: number; excerpt: string; reason: string }
type StoryRole = Basis & { id: string; name: string; scope: string; traits: string[] }
export type IdentityReading = {
  complete: boolean
  identities: (Basis & { id: string; roles?: StoryRole[]; role_questions?: Basis[]
    evidence?: Basis[]; aliases?: Alias[]; name: string; attributes: { kind: keyof typeof catalog.kinds | null } })[]
  withdrawn?: (Basis & { name: string })[]
  empty?: Basis[]
  questions?: Basis[]
}

type Quote = SourceSpan & { excerpt: string; needs_review?: boolean }
export type MentionReading = {
  source_mentions?: (Quote & { kind: string; question?: {
    kind: string; impact: string; suggestion: string; counterevidence: Quote[]
  }; candidates: {
    target: string; evidence: Quote; reason: string; uncertainty: string
  }[] })[]
  mention_issues?: { unit: number; excerpt: string; issue: string }[]
}

type Person = { id: string; name: string; needs_review?: boolean }
type Locate = (span: SourceSpan, reopen?: () => void) => void
type MentionProps = { data: MentionReading; people: Person[]; locate: Locate }

function MentionList({ data, people, locate, person }: MentionProps & { person?: string }) {
  const t = useUiText()
  const link = (item: Quote) => <Button type="link" disabled={item.needs_review}
    onClick={() => locate(item)}>{item.excerpt}</Button>
  return <>{data.source_mentions?.map(item => {
    const candidates = item.candidates.filter(c => !person || person === c.target)
    if (person && !candidates.length) return null
    return <section key={item.start + '-' + item.end}>
      {t(item.kind)} {link(item)} {item.needs_review ? t('待更新') :
        t('第 {{start}}–{{end}} 字', { start: item.start + 1, end: item.end })} · {t('待核对')}
      {item.question && <>
        <p>{t(item.question.kind)} · {item.question.impact}</p>
        <p>{t('反证')} {item.question.counterevidence.map((quote, i) =>
          <span key={i}>{link(quote)} {quote.needs_review && t('待更新')}</span>)}</p>
        <p>{t('处理建议')} · {item.question.suggestion}</p>
      </>}
      {candidates.map((c, i) => <p key={i}>
        {people.find(p => !p.needs_review && p.id === c.target)?.name ?? t('待更新')}
        {link(c.evidence)} {c.evidence.needs_review && t('待更新')} · {c.reason} · {c.uncertainty}
      </p>)}
    </section>
  })}</>
}

export function MentionReader({ data, people, locate }: MentionProps) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<SourceSpan>()
  if (!data.source_mentions?.length && !data.mention_issues?.length) return null
  return <>
    <Button onClick={() => setOpen(true)}>{t('原文提及')} {data.source_mentions?.length ?? 0}</Button>
    <Modal title={t('原文提及')} open={open} onCancel={() => setOpen(false)}
      footer={data.source_mentions?.some(item => item.question)
        ? <Button onClick={() => setOpen(false)}>{t('暂缓')}</Button> : null}
      afterClose={() => { if (target) locate(target, () => setOpen(true)); setTarget(undefined) }}>
      <p>{t('仅供候选，当前位置所指待核对')}</p>
      <MentionList data={data} people={people} locate={span => { setTarget(span); setOpen(false) }} />
      {data.mention_issues?.map((item, i) => <p key={i}>#{item.unit}「{item.excerpt}」 · {t(item.issue === 'unknown_identity' ? '身份失效' : '定位失败')}</p>)}
    </Modal>
  </>
}

/** 自动判断单独查阅，不能当成人工确认。 */
export function IdentityRoster({ reading, data, locate }: { reading: IdentityReading; data: AutomaticReading; locate: Locate }) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [conditions, setConditions] = useState('')
  const t = useUiText()
  const [target, setTarget] = useState<SourceSpan>()
  const origin = useRef<HTMLElement | null>(null)
  const jump = (row: SourceSpan) => {
    origin.current = document.activeElement as HTMLElement
    setTarget(row)
    setOpen(false)
  }
  const citation = (row: Basis) => <>
    #{row.unit}「{row.excerpt}」 · {row.reason}
    <Button type="link" disabled={!!row.needs_review}
      onClick={() => jump(row)}>{t('定位原文')}</Button>
  </>
  const matches = (text: string) => text.toLowerCase().includes(search.trim().toLowerCase())
  const describe = (alias: Alias) => (Object.keys(dimensions) as (keyof typeof dimensions)[])
    .filter(key => alias.conditions[key]).map(key => t(dimensions[key]) + ' ' + alias.conditions[key]).join(' · ')
  const visible = reading.identities.filter(row => {
    const named = matches(row.name)
    return (!conditions.trim() && named) || row.aliases?.some(alias =>
      !alias.needs_review && (named || matches(alias.excerpt))
      && describe(alias).toLowerCase().includes(conditions.trim().toLowerCase()))
  })
  return <>
    <Button onClick={() => setOpen(true)}>{t('自动身份')} {reading.identities.length}</Button>
    <Modal afterOpenChange={shown => {
      if (shown && origin.current) {
        origin.current.focus()
        origin.current = null
      }
    }} afterClose={() => {
      if (target) locate(target, () => setOpen(true))
      setTarget(undefined)
    }} open={open} title={t('全文身份初判')} onCancel={() => setOpen(false)}
      footer={<Button onClick={() => setOpen(false)}>{t('关闭清单')}</Button>}>
      <p>{t(reading.complete ? '自动判断，未经人工确认' : '待更新')}</p>
      {!!reading.identities.length && <>
        <Input allowClear aria-label={t('搜索姓名或称谓')} placeholder={t('搜索姓名或称谓')}
          value={search} onChange={event => setSearch(event.target.value)} />
        <Input allowClear aria-label={t('筛选适用条件')} placeholder={t('筛选适用条件')}
          value={conditions} onChange={event => setConditions(event.target.value)} />
        <p>{t(visible.length ? '仅供候选，当前位置所指待核对' : '没有匹配的故事身份')}</p>
      </>}
      {visible.map(row => <article key={row.id}>
        <p>{row.needs_review && t('待核对')} {row.name} · {t(row.attributes.kind ? catalog.kinds[row.attributes.kind] : '待定')} · {citation(row)}</p>
        {row.roles?.map(role => <section key={role.id}>
          <strong>{role.name}</strong> · {role.scope} · {role.traits.length > 0 && role.traits.join('、') + ' · '}
          {role.needs_review && t('待更新')} {citation(role)}
        </section>)}
        {row.role_questions?.map((item, index) => <p key={index}>{t('剧情阶段')} · {t('待核对')} · {citation(item)}</p>)}
        {row.evidence?.map((item, index) => <p key={index}>{citation(item)}</p>)}
        {row.aliases?.map((alias, index) => <p key={index}>
          「{alias.excerpt}」 · {alias.needs_review ? t('待更新') :
            t('第 {{start}}–{{end}} 字', { start: alias.start + 1, end: alias.end })} {describe(alias)}
        </p>)}
        <MentionList data={data} people={[row]} person={row.id} locate={jump} />
        {data.references?.some(ref => ref.targets?.includes(row.id)) && <details>
          <summary>{t('逐处指代')}</summary>
          {data.references.filter(ref => ref.targets?.includes(row.id)).map((ref, i) => <div key={i}>
            {t(ref.certainty ?? '已确定')} · {ref.reason}
            <Button type="link" disabled={ref.needs_review} onClick={() => jump(ref)}>
              {ref.start + 1} · {ref.excerpt}
            </Button>
            {ref.evidence?.map((quote: Quote & { purpose?: string; condition?: string }, j) =>
              <Button key={j} type="link" disabled={quote.needs_review} onClick={() => jump(quote)}>
                {t(quote.purpose ?? '依据')} · {quote.excerpt} {quote.condition}
              </Button>)}
          </div>)}
        </details>}
      </article>)}
      {reading.withdrawn?.map((row, index) => <p key={index}>{t('已撤回')} · {row.name} · {citation(row)}</p>)}
      {reading.questions?.map((row, index) => <p key={index}>{t('待核对')} · {citation(row)}</p>)}
      {reading.empty?.map(row => <p key={row.unit}>{citation(row)}</p>)}
    </Modal>
  </>
}
