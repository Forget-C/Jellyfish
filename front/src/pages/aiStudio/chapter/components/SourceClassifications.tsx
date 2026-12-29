import type { RelationActions } from './RelationDecision'
import { ChapterRelations } from './ChapterRelations'
import { ChapterStoryFacts, type FactReceipt } from './ChapterStoryFacts'
import { ReviewNavigation, touchesSelection, type Judgment, type reviewIndex } from './ReviewNavigation'
import { ClassificationProgress, type ClassificationReceipt } from './ClassificationProgress'
import { TextComparison } from '../../../../components/TextComparison'
import { identityLabel } from './ReferenceDecision'
import { ReviewReferences } from './ReviewReferences'
import { IdentityChanges, type IdentityActions } from './IdentityChanges'
import { ReferenceReader, type AutomaticReading } from './ReferenceReader'
import { useState } from 'react'
import { Button, Checkbox, Input, Select, Space } from 'antd'
import { SourceIdentities } from './SourceIdentities'
import type { ReferenceEvidence, SourceIdentity, SourceClassification, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { sameSpan, sourceSlice } from '../../directing/sourceSelection'

const categories: SourceClassification['category'][] = [
  '剧情正文', '剧本结构', '背景设定', '拍摄要求', '连续性说明', '跨集说明', '待定事项', '文档信息',
]
const uses: NonNullable<SourceClassification['keep']> = ['故事身份', '场次划分', '对象提取', '分镜设计', '连续性', '剧情事实']

type Purpose = typeof uses[number]
type Batch = { items: SourceClassification[]; raw: string } & (
  { category: SourceClassification['category'] } | { key: 'keep' | 'exclude'; purpose: Purpose }
)

export function SourceClassifications({ initialIdentities, returnIssue, editSource, readOnly, relationActions, factReceipt, checks, classificationReceipt, identityActions, reading, previousFacts, items, raw, span, onChange, locate, disabled, identities, onIdentities, background }: {
  initialIdentities?: boolean
  returnIssue?: Judgment
  editSource: (issue: Judgment, explain: boolean) => void
  readOnly: boolean
  relationActions: RelationActions
  checks: ReturnType<typeof reviewIndex>
  factReceipt?: FactReceipt
  classificationReceipt?: ClassificationReceipt
  identityActions: IdentityActions
  reading?: AutomaticReading | null
  previousFacts?: AutomaticReading | null
  background: (text: string) => void
  identities: SourceIdentity[]
  onIdentities: (items: SourceIdentity[], batch?: boolean) => void
  items: SourceClassification[]
  raw: string
  span?: SourceSpan
  onChange: (items: SourceClassification[], batch?: boolean) => void
  locate: (span: SourceSpan, reopen?: () => void) => void
  disabled: boolean
}) {
  const uiText = useUiText()
  const [tab, setTab] = useState(returnIssue ? '待核对' : initialIdentities ? '故事身份' : '内容分类')
  const [target, setTarget] = useState<Judgment | undefined>(returnIssue)
  const [reference, setReference] = useState<SourceSpan>()
  // 只重开原专项同一条待核对记录，指向变更不代表原疑问已解决。
  const current = target?.referenceAnchor && checks.filter(row => row.referenceAnchor
    && sameSpan(row.referenceAnchor, target.referenceAnchor) && row.label === target.label && JSON.stringify(row.subject) === JSON.stringify(target.subject))
  const openIssue = (issue?: typeof checks[number]) => {
    setTarget(issue)
    setTab('待核对')
  }
  const review = (subject: ReferenceEvidence, anchor?: ReferenceEvidence) =>
    openIssue(checks.find(check => check.subject === subject && (!anchor || check.identityAnchor === anchor)))
  const pending = checks.some(row => row.pending || row.subject.needs_review)
  const resultTab = reading?.events?.length || reading?.relations?.length || reading?.fact_waits?.length
    ? '剧情事实' : reading?.identity_reading || identities.length ? '故事身份' : '内容分类'
  const [checked, setChecked] = useState<string[]>([])
  const [preview, setPreview] = useState<Batch>()
  const characters = Array.from(raw)
  const people = [...identities, ...reading?.identity_reading?.identities ?? []]
  const matches = (item: ReferenceEvidence) =>
    !item.needs_review && item.end <= characters.length && characters.slice(item.start, item.end).join('') === item.excerpt
  const visible = items.filter(item => tab === '内容分类' || (tab === '待核对'
    ? item.question?.trim() || !matches(item)
    : item.keep?.includes('故事身份'))).sort((a, b) => a.start - b.start || a.end - b.end)

  // 分类单独变化时，旧判断仅用于定位影响，不恢复为当前判断。
  const basis = reading ?? previousFacts
  const relevant = items.filter(matches)
  const affected = new Map<string, SourceSpan & { excerpt: string }>()
  if (tab === '剧情事实' && basis) {
    const check = (quote: SourceSpan & { excerpt: string }, categories: string[]) => {
      if (sourceSlice(raw, quote) !== quote.excerpt) return
      const available = relevant.some(row => row.start <= quote.start && row.end >= quote.end
        && !row.question && categories.includes(row.category))
      if (!available || relevant.some(row => row.exclude?.includes('剧情事实')
        && row.start < quote.end && quote.start < row.end)) affected.set(quote.start + ':' + quote.end, quote)
    }
    for (const event of basis.events ?? []) {
      check(event, ['剧情正文'])
      for (const account of event.accounts ?? []) check(account, ['剧情正文', '连续性说明'])
    }
    for (const quote of [...basis.relations ?? [], ...basis.fact_waits ?? []]) check(quote, ['剧情正文', '背景设定'])
  }
  const selectable = tab === '内容分类' && !identityActions.draft && items.length > 1
  const selected = items.filter(item => checked.includes(item.id))
  const active = preview?.items === items && preview.raw === raw && !disabled ? preview : undefined
  const changes = new Map<SourceClassification, SourceClassification>()
  const conflicts = new Set<SourceClassification>()
  if (active) for (const item of selected) {
    if (!matches(item)) continue
    if ('category' in active) {
      if (item.category !== active.category) changes.set(item, { ...item, category: active.category, marker: undefined })
    } else {
      const { key, purpose } = active
      const current = item[key] ?? []
      if (item[key === 'keep' ? 'exclude' : 'keep']?.includes(purpose)) conflicts.add(item)
      else if (!current.includes(purpose)) changes.set(item, { ...item, [key]: [...current, purpose] })
    }
  }
  const describe = (item: SourceClassification) => active && 'key' in active
    ? [uiText(active.key === 'keep' ? '保留用途' : '排除用途'), ...(item[active.key] ?? []).map(use => uiText(use))].join(' · ')
    : [uiText(item.category), item.marker && uiText(item.marker)].filter(Boolean).join(' · ')
  return <aside className="chapter-editor-explanations chapter-classifications" aria-label={uiText("理解结果")}>
    {!!checks.length && <Button type="primary" onClick={() => {
      setTarget(undefined)
      setTab(pending ? '待核对' : resultTab)
    }}>{uiText(pending ? '核对疑问' : '查看结果')}</Button>}
    <Space wrap size={4}>
      {['待核对', '故事身份', '内容分类', '剧情事实'].map(name => <Button key={name} size="small"
        aria-pressed={tab === name} type={tab === name ? 'primary' : 'text'}
        onClick={() => { setTarget(undefined); setTab(name) }}>{uiText(name)}</Button>)}
    </Space>
    {tab === '内容分类' && <ClassificationProgress text={characters} rows={visible.filter(matches)}
      locate={locate} receipt={classificationReceipt} />}
    {tab === '内容分类' && <Button disabled={disabled || !span} onClick={() => {
      if (!span) return
      onChange([...items, { id: crypto.randomUUID(), ...span, excerpt: sourceSlice(raw, span),
        category: '待定事项', keep: [], exclude: [] }])
    }}>{uiText("分类所选原文")}</Button>}
    {selectable && !!selected.length && <Select<SourceClassification['category']> aria-label={uiText('批量更改类别')}
      placeholder={uiText('批量更改类别')} value={undefined} disabled={disabled}
      options={categories.map(value => ({ value, label: uiText(value) }))}
      onSelect={(category: SourceClassification['category']) => {
        setPreview({ items, raw, category })
      }} />}
    {selectable && !!selected.length && (['keep', 'exclude'] as const).map(key => {
      const label = uiText(key === 'keep' ? '批量保留用途' : '批量排除用途')
      return <Select<Purpose> key={key} aria-label={label} placeholder={label} value={undefined} disabled={disabled}
        options={uses.map(value => ({ value, label: uiText(value) }))}
        onSelect={(purpose: Purpose) => setPreview({ items, raw, key, purpose })} />
    })}
    {selectable && active && <div aria-label={uiText('批量核对')} role="group">
      <p>{uiText('将调整 {{count}} 项', { count: changes.size })}</p>
      {'key' in active && <p>{uiText(active.key === 'keep' ? '保留用途' : '排除用途')} · {uiText(active.purpose)}
        {active.key === 'exclude' && uiText('（仅限该用途，不禁止本次读取）')}</p>}
      {selected.map(item => {
        const next = changes.get(item)
        const position = uiText("第 {{start}}–{{end}} 字", { start: item.start + 1, end: item.end })
        return <div key={item.id}>
          <blockquote>{item.excerpt}</blockquote>
          {next ? <TextComparison compact title={position} subject={position}
            beforeLabel={uiText('调整前内容')} afterLabel={uiText('调整后内容')}
            state={{ before: describe(item), after: describe(next) }} />
            : <p>{position} · {uiText(conflicts.has(item) ? '已有相反用途，保留原决定'
              : matches(item) ? '无需调整' : '原文已变，无法调整')}</p>}
        </div>
      })}
      <Space wrap>
        <Button disabled={!changes.size} onClick={() => {
          onChange(items.map(item => changes.get(item) ?? item), true)
          setChecked([])
          setPreview(undefined)
        }}>{uiText('提交批量调整')}</Button>
        <Button onClick={() => setPreview(undefined)}>{uiText('取消预览')}</Button>
      </Space>
    </div>}
    {tab !== '待核对' && span && checks.filter(row =>
      row.pending && matches(row.subject) && touchesSelection(row, span)).map(row =>
      <Button key={JSON.stringify(row)} size="small" onClick={() => openIssue(row)}>
        {[uiText('核对选段'), row.subject.start + 1, row.label, row.identityAnchor && row.identityAnchor.start + 1]
          .filter(Boolean).join(' · ')}
      </Button>)}
    {tab === '故事身份' && checks.filter(row => row.pending && row.people && matches(row.subject)).flatMap(row =>
      row.people?.map(id => {
        const person = people.find(item => item.id === id && matches(item))
        if (!person) return null
        return <Button key={JSON.stringify([id, row])} size="small" onClick={() => openIssue(row)}>
          {[uiText('核对身份'), identityLabel(person, people), row.label, row.subject.start + 1].join(' · ')}
        </Button>
      }) ?? [])}
    <ReviewNavigation editSource={editSource} actions={readOnly ? undefined : relationActions} target={current?.length === 1 ? current[0] : target} clearTarget={() => setTarget(undefined)} visible={tab === '待核对'} rows={checks} span={span} locate={locate}
      reviewSource={(anchor, issue, destination) => {
        setTab(destination)
        setReference(destination === '逐处指代' ? anchor : undefined)
        locate(anchor, () => openIssue(issue))
      }} />
    <ReviewReferences focus={tab === '逐处指代' ? reference : undefined}
      readOnly={readOnly} visible={tab === '待核对' || tab === '逐处指代'} key={JSON.stringify([raw, readOnly, !!identityActions.draft])} empty={!pending} {...{ span, raw, identities, reading, locate, onIdentities }}
      disabled={disabled || identityActions.disabled || !!identityActions.draft} />
    {tab === '故事身份' && <IdentityChanges locate={locate} identities={identities} reading={reading} actions={identityActions} />}
    {(tab === '故事身份' || tab === '剧情事实') && <ChapterRelations actions={relationActions} review={review} {...{ identities, reading, raw, locate }} />}
    {tab === '故事身份' && <ReferenceReader identities={identities} raw={raw} reading={reading} />}
    {tab === '故事身份' && <SourceIdentities reading={reading} background={background} identities={identities} onChange={onIdentities}
      raw={raw} span={span} locate={locate} disabled={disabled || !!identityActions.draft} />}
    {tab === '故事身份' && !!visible.length && <p>{uiText("这里列出明确保留作故事身份依据的选段。")}</p>}
    {tab === '内容分类' && !visible.length && <p className="chapter-editor-meta">
      {uiText("选中原文中的词句后添加分类，同一处可多次选择。")}</p>}
    {!!affected.size && <div>
      {uiText('分类变化影响以下剧情依据')}
      {[...affected].map(([key, quote]) => <Button key={key} type="link" onClick={() => locate(quote)}
        style={{ whiteSpace: 'normal', height: 'auto', maxWidth: '100%' }}>{uiText('待核对')} · {quote.excerpt}</Button>)}
    </div>}
    {tab === '剧情事实' && <ChapterStoryFacts
      participants={checks.filter(row => row.pending && row.identityAnchor && row.comparison)}
      notes={new Map(checks.flatMap(check => check.notes?.length ? [[check.subject, check.notes] as const] : []))}
      factActions={relationActions} receipt={factReceipt} review={review} {...{ identities, reading, raw, span, locate }} />}
    {tab !== '剧情事实' && visible.map(item => {
      const patch = (change: Partial<SourceClassification>) =>
        onChange(items.map(row => row.id === item.id ? { ...row, ...change } : row))
      const located = matches(item)
      return <section key={item.id} className="chapter-classification">
        <Space wrap>
          {selectable && <Checkbox disabled={disabled} checked={checked.includes(item.id)}
            onChange={event => {
              setPreview(undefined)
              setChecked(event.target.checked ? [...checked, item.id] : checked.filter(id => id !== item.id))
            }}>
            {uiText('选择分类')}
          </Checkbox>}
          <Button type="link" disabled={!located} onClick={() => locate(item)}>
            {uiText("第 {{start}}–{{end}} 字", { start: item.start + 1, end: item.end })}
          </Button>
          <Button type="text" danger disabled={disabled} onClick={() => onChange(items.filter(row => row.id !== item.id))}>
            {uiText("移除分类")}
          </Button>
        </Space>
        {item.marker && <strong>{item.marker}</strong>}
        <blockquote>{item.excerpt}</blockquote>
        {!located && <Button disabled={!span || disabled} onClick={() => span && patch({ ...span, needs_review: undefined, excerpt: sourceSlice(raw, span) })}>
          {uiText("原文已变，重新绑定选段")}
        </Button>}
        <Select aria-label={uiText("内容类别")} value={item.category} disabled={disabled || !located}
          options={categories.map(value => ({ value, label: uiText(value) }))} onChange={category => patch({ category, marker: undefined })} />
        <label>{uiText("适用范围")}
          <Input maxLength={1000} disabled={disabled || !located} value={item.scope ?? ''}
            onChange={event => patch({ scope: event.target.value || undefined })} />
        </label>
        {(['keep', 'exclude'] as const).map(key => {
          const label = key === 'keep' ? uiText("保留用途") : uiText("排除用途")
          return <label key={key}>{label}<Select mode="multiple" aria-label={label} placeholder={label}
            value={item[key]} disabled={disabled || !located} onChange={values => patch({ [key]: values })}
            options={uses.map(value => ({ value, label: uiText(value),
              disabled: item[key === 'keep' ? 'exclude' : 'keep']?.includes(value) }))} /></label>
        })}
        <Input aria-label={uiText("分类疑问")} placeholder={uiText("分类疑问")} maxLength={1000}
          disabled={disabled || !located} value={item.question ?? ''} onChange={event => patch({ question: event.target.value || undefined })} />
      </section>
    })}
  </aside>
}

/** 只在标记层合并交叠范围，编辑器仍保留每条独立决定。 */
export function ClassificationMarks({ raw, items }: { raw: string; items: SourceClassification[] }) {
  const text = Array.from(raw)
  const pieces = []
  let cursor = 0
  for (const item of [...items].sort((a, b) => a.start - b.start)) {
    if (item.needs_review || item.end <= cursor || item.end > text.length || text.slice(item.start, item.end).join('') !== item.excerpt) continue
    if (item.start > cursor) pieces.push(text.slice(cursor, item.start).join(''))
    pieces.push(<mark key={item.id}>{text.slice(Math.max(cursor, item.start), item.end).join('')}</mark>)
    cursor = item.end
  }
  return <>{pieces}{text.slice(cursor).join('')}{'\u200b'}</>
}
