import { ChapterIdentityProfile } from './ChapterIdentityProfile'
import { IdentityEvidence, type EvidenceReading } from './IdentityEvidence'
import { ReferenceDecision, propagateUncertainty, referenceLabel } from './ReferenceDecision'
import { useState } from 'react'
import { Button, Checkbox, Input, Space } from 'antd'
import type { SourceIdentity, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { sameSpan, sourceSlice } from '../../directing/sourceSelection'

const pronouns = new Set('我 你 您 他 她 它 他们 她们 它们 我们 你们 咱 咱们 自己 我自己 你自己 他自己 她自己 它自己 自身 本人 对方 彼此 大家 谁 人家'.split(' '))

export function SourceIdentities({ reading, identities, raw, span, onChange, locate, disabled, background }: {
  reading?: EvidenceReading | null
  background: (text: string) => void
  identities: SourceIdentity[]
  raw: string
  span?: SourceSpan
  onChange: (items: SourceIdentity[]) => void
  locate: (span: SourceSpan) => void
  disabled: boolean
}) {
  const uiText = useUiText()
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const [conditions, setConditions] = useState('')
  const filter = conditions.trim().toLowerCase()
  const matches = (text: string) => text.toLowerCase().includes(query)
  const visible = identities.filter(item => {
    const direct = matches(item.name) || matches(item.excerpt)
    return (!filter && direct) || item.aliases?.some(alias =>
      (matches(item.name) || matches(alias.excerpt)) && (alias.conditions ?? '').toLowerCase().includes(filter))
  })
  const excerpt = span ? sourceSlice(raw, span) : ''
  const binding = { ...span, excerpt, needs_review: undefined }
  const allowed = excerpt.trim() && !pronouns.has(excerpt.trim())
  const characters = Array.from(raw)
  const dependents = new Map<string, NonNullable<SourceIdentity["references"]>>()
  for (const owner of identities) {
    for (const ref of owner.references ?? []) {
      for (const id of [...(ref.targets ?? [owner.id]), ...(ref.excluded ?? [])]) {
        const list = dependents.get(id) ?? []
        list.push(ref)
        dependents.set(id, list)
      }
    }
  }
  const searchLabel = uiText("搜索名称或原文提及")
  return <>
    <Button disabled={disabled || !allowed} onClick={() => {
      if (!span || !allowed) return
      setSearch('')
      setConditions('')
      onChange([{ id: crypto.randomUUID(), ...span, excerpt, name: Array.from(excerpt.trim()).slice(0, 255).join(''), attributes: { kind: null }, mentioned_only: false, source: 'manual' }, ...identities])
    }}>{uiText("以选段建立身份")}</Button>
    {!allowed && <p className="chapter-editor-meta">{uiText("请选择姓名、称谓或可辨认的描述")}</p>}
    <Input allowClear aria-label={searchLabel} placeholder={searchLabel} value={search}
      onChange={event => setSearch(event.target.value)} />
    <Input allowClear aria-label={uiText("筛选称谓条件")} placeholder={uiText("筛选称谓条件")}
      value={conditions} onChange={event => setConditions(event.target.value)} />
    {reading && !filter && <IdentityEvidence reading={reading} raw={raw} locate={locate} query={query} />}
    {(query || filter) && !visible.length && (filter || !Object.values(reading?.summaries ?? {}).some(entry => entry.names.some(matches))) && <p>{uiText("没有匹配的故事身份")}</p>}
    {visible.map(item => {
      const patch = (change: Partial<SourceIdentity>) =>
        onChange(propagateUncertainty(identities.map(row => row.id === item.id ? { ...row, ...change } : row)))
      const references = item.references ?? []
      const aliases = item.aliases ?? []
      const located = !item.needs_review && item.end <= characters.length && characters.slice(item.start, item.end).join('') === item.excerpt
      return <section className="chapter-classification" key={item.id}>
        <label>{uiText("故事身份名称")}
          <Input aria-label={uiText("故事身份名称")} value={item.name} disabled={disabled}
            status={item.name.trim() ? undefined : 'error'}
            onChange={event => { setSearch(''); patch({ name: event.target.value }) }} />
        </label>
        <ChapterIdentityProfile item={item} dependents={dependents.get(item.id) ?? []} disabled={disabled} update={attributes => patch({ attributes })} />
        <Checkbox checked={item.mentioned_only} disabled={disabled}
          onChange={event => patch({ mentioned_only: event.target.checked })}>{uiText("仅被谈及")}</Checkbox>
        <blockquote>{item.excerpt}</blockquote>
        <Space wrap>
          {located ? uiText("人工决定") : uiText("缺少原文依据，待核对")}
          <Button type="link" disabled={!located} onClick={() => locate(item)}>
            {uiText("第 {{start}}–{{end}} 字", { start: item.start + 1, end: item.end })}
          </Button>
          {!located && <Button disabled={disabled || !allowed} onClick={() => patch(binding)}>
            {uiText("原文已变，重新绑定选段")}</Button>}
          <Button type="text" danger disabled={disabled || identities.some(other => other !== item &&
            other.references?.some(ref => ref.targets?.includes(item.id) || ref.excluded?.includes(item.id)))}
            onClick={() => onChange(identities.filter(row => row.id !== item.id))}>
            {uiText("移除身份")}
          </Button>
        </Space>
        <Button disabled={disabled || !span || references.some(ref => sameSpan(ref, span) && ref.excerpt === excerpt)}
          onClick={() => span && patch({ references: [{ ...span, excerpt }, ...references] })}>
          {uiText("选段指向此身份")}
        </Button>
        {references.map((ref, index) => {
          const evidence = ref.evidence ?? []
          const update = (change: Partial<typeof ref>) =>
            patch({ references: references.map(row => row === ref ? { ...row, ...change } : row) })
          const valid = !ref.needs_review && ref.end <= characters.length && sourceSlice(raw, ref) === ref.excerpt
          return <div key={index}>
            <Space wrap>
              <Button type="link" disabled={!valid} onClick={() => locate(ref)}>
                {ref.excerpt} · {uiText("第 {{start}}–{{end}} 字", { start: ref.start + 1, end: ref.end })}
              </Button>
              {!valid && <>
                {uiText("原文已变，请核对出处")}
                <Button disabled={disabled || !span} onClick={() => update(binding)}>{uiText("重新绑定指代")}</Button>
                <Button disabled={disabled} onClick={() => {
                  background([ref.excerpt, referenceLabel({ identity: item, reference: ref, identities }), ref.reason,
                    ...evidence.map(row => row.excerpt)].filter(Boolean).join(' · '))
                  patch({ references: references.filter(row => row !== ref) })
                }}>{uiText("指代转为全章背景")}</Button>
              </>}
              <Button type="text" danger disabled={disabled}
                onClick={() => patch({ references: references.filter(row => row !== ref) })}>{uiText("移除指代")}</Button>
            </Space>
            <ReferenceDecision identity={item} reference={ref} identities={identities} disabled={disabled} update={update} />
            <Input aria-label={uiText("指代理由")} placeholder={uiText("指代理由")} disabled={disabled}
              value={ref.reason ?? ''} maxLength={1000} onChange={event => update({ reason: event.target.value })} />
            <Button size="small" disabled={disabled || !span || evidence.some(row => sameSpan(row, span) && row.excerpt === excerpt)}
              onClick={() => span && update({ evidence: [...evidence, { ...span, excerpt }] })}>{uiText("选段加入依据")}</Button>
            {evidence.map((row, i) => {
              const current = !row.needs_review && row.end <= characters.length && sourceSlice(raw, row) === row.excerpt
              return <Space wrap key={i}>
                <Button type="link" disabled={!current} onClick={() => locate(row)}>{row.excerpt}</Button>
                {!current && <Button disabled={disabled || !span} onClick={() =>
                  update({ evidence: evidence.map(entry => entry === row ? { ...entry, ...binding } : entry) })}>
                  {uiText("原文已变，重新绑定选段")}</Button>}
                <Button type="text" danger disabled={disabled}
                  onClick={() => update({ evidence: evidence.filter(entry => entry !== row) })}>{uiText("移除此依据")}</Button>
              </Space>
            })}
          </div>
        })}
        <Button size="small" disabled={disabled || !allowed || aliases.some(alias =>
          alias.start === span?.start && alias.end === span.end && alias.excerpt === excerpt)}
          onClick={() => span && patch({ aliases: [...aliases, { ...span, excerpt }] })}>
          {uiText("选段加入称谓")}
        </Button>
        {aliases.map((alias, index) => {
          const valid = !alias.needs_review && alias.end <= characters.length && sourceSlice(raw, alias) === alias.excerpt
          return <div key={index}>
            <Space wrap>
              <strong>{alias.excerpt}</strong>
              <Button type="link" disabled={!valid} onClick={() => locate(alias)}>
                {uiText("第 {{start}}–{{end}} 字", { start: alias.start + 1, end: alias.end })}
              </Button>
              {!valid && <Button disabled={disabled || !allowed} onClick={() =>
                patch({ aliases: aliases.map(row => row === alias ? { ...row, ...binding } : row) })}>
                {uiText("原文已变，重新绑定选段")}</Button>}
              <Button type="text" danger disabled={disabled}
                onClick={() => patch({ aliases: aliases.filter(row => row !== alias) })}>{uiText("移除称谓")}</Button>
            </Space>
            <Input aria-label={uiText("称谓适用条件")} placeholder={uiText("说话人、关系、时间、地点或剧情阶段")}
              value={alias.conditions ?? ''} disabled={disabled}
              onChange={event => {
                setConditions('')
                patch({ aliases: aliases.map(row => row === alias ? { ...row, conditions: event.target.value } : row) })
              }} />
          </div>
        })}
      </section>
    })}
  </>
}
