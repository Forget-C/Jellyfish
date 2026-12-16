import { useState } from 'react'
import { Button, Checkbox, Input, Space } from 'antd'
import type { SourceIdentity, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { sourceSlice } from '../../directing/sourceSelection'

const pronouns = new Set('我 你 您 他 她 它 他们 她们 它们 我们 你们 咱 咱们 自己 我自己 你自己 他自己 她自己 它自己 自身 本人 对方 彼此 大家 谁 人家'.split(' '))

export function SourceIdentities({ identities, raw, span, onChange, locate, disabled }: {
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
  const visible = identities.filter(item => [item.name, item.excerpt].some(text => text.toLowerCase().includes(query)))
  const excerpt = span ? sourceSlice(raw, span) : ''
  const allowed = excerpt.trim() && !pronouns.has(excerpt.trim())
  const characters = Array.from(raw)
  const searchLabel = uiText("搜索名称或原文提及")
  return <>
    <Button disabled={disabled || !allowed} onClick={() => {
      if (!span || !allowed) return
      setSearch('')
      onChange([{ id: crypto.randomUUID(), ...span, excerpt, name: excerpt.trim(), mentioned_only: false, source: 'manual' }, ...identities])
    }}>{uiText("以选段建立身份")}</Button>
    {!allowed && <p className="chapter-editor-meta">{uiText("请选择姓名、称谓或可辨认的描述")}</p>}
    <Input allowClear aria-label={searchLabel} placeholder={searchLabel} value={search}
      onChange={event => setSearch(event.target.value)} />
    {query && !visible.length && <p>{uiText("没有匹配的故事身份")}</p>}
    {visible.map(item => {
      const patch = (change: Partial<SourceIdentity>) =>
        onChange(identities.map(row => row.id === item.id ? { ...row, ...change } : row))
      const located = item.end <= characters.length && characters.slice(item.start, item.end).join('') === item.excerpt
      return <section className="chapter-classification" key={item.id}>
        <label>{uiText("故事身份名称")}
          <Input aria-label={uiText("故事身份名称")} value={item.name} disabled={disabled}
            status={item.name.trim() ? undefined : 'error'}
            onChange={event => { setSearch(''); patch({ name: event.target.value }) }} />
        </label>
        <Checkbox checked={item.mentioned_only} disabled={disabled}
          onChange={event => patch({ mentioned_only: event.target.checked })}>{uiText("仅被谈及")}</Checkbox>
        <blockquote>{item.excerpt}</blockquote>
        <Space wrap>
          {uiText("人工决定")}
          <Button type="link" disabled={!located} onClick={() => locate(item)}>
            {uiText("第 {{start}}–{{end}} 字", { start: item.start + 1, end: item.end })}
          </Button>
          {!located && uiText("原文已变，请核对出处")}
          <Button type="text" danger disabled={disabled} onClick={() => onChange(identities.filter(row => row.id !== item.id))}>
            {uiText("移除身份")}
          </Button>
        </Space>
      </section>
    })}
  </>
}
