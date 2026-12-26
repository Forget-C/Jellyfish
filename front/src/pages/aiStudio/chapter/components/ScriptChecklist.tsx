import { scriptRows, headerFields } from './scriptItems'
import { ScriptSemantic, type SemanticControl } from './ScriptSemantic'
import { Button, Space } from 'antd'
import { useRef, useState } from 'react'
import type { ScriptDraft, SourceClassification } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

type Span = { start: number; end: number }
type Entry = { reason: string; span?: Span; target?: string; wait?: number; text: string }
const groups = ['场界及结构', '表达顺序', '原文覆盖', '引用与定位', '逐字差异', '人工变化', '语义待查'] as const
type Group = typeof groups[number]
export type ChecklistSource = {
  semantic?: SemanticControl
  raw: string
  locateSource?: (span: Span) => void
  focus?: (id: string) => void
  waits?: (Span & { format_issue?: string; structural: boolean })[]
  classifications?: SourceClassification[] | null
}

// 依据转换时留下的字段位置核对，不能按文字相似度把手写项认回原文。
function check(draft: ScriptDraft, chars: string[], { waits = [], classifications }: ChecklistSource) {
  const rows = new Map<Group, Entry[]>(groups.map(key => [key, []]))
  const add = (group: Group, entry: Entry) => rows.get(group)!.push(entry)
  const conversion = draft.conversion!
  const byId = new Map<string, typeof conversion.links>()
  for (const link of conversion.links) {
    const list = byId.get(link.target) ?? []
    list.push(link)
    byId.set(link.target, list)
  }
  const places = new Map<string, string>()
  let last = -1
  for (const scene of draft.scenes) {
    const heading = byId.get(scene.id)?.find(link => link.field === 'heading')
    add('场界及结构', { reason: scene.items.some(item => item.text.trim()) ? '场头' : '空场',
      target: scene.id, text: scene.heading || scene.source_number || '—', span: heading })
    for (const row of scriptRows(scene)) {
      const target = row.id
      const fields: Record<string, string | undefined> = 'kind' in row
        ? { ...row.attributes, [row.kind]: row.text } : headerFields(row)
      const links = byId.get(target) ?? []
      byId.delete(target)
      if ('kind' in row) {
        const span = links.find(link => link.field === row.kind)
        const text = row.text
        add('表达顺序', { reason: !span ? '无原文映射' : span.start < last ? '表达顺序与原文不同' : '按原文顺序', target, text, span })
        if (span) last = span.start
        else add('人工变化', { reason: '无原文映射', target, text })
        const place = row.attributes?.location || scene.location
        if (place) for (const person of scene.participants ?? []) {
          if (!row.participant_ids?.includes(person.id)) continue
          const previous = places.get(person.name)
          if (previous && previous !== place) add('语义待查', { reason: '同名出现在不同地点，请核对时空',
            target, span, text: person.name + ' · ' + previous + ' / ' + place })
          places.set(person.name, place)
        }
        add('语义待查', { reason: '尚未核对语义', target, text, span })
      }
      for (const [field, value] of Object.entries(fields)) {
        if (value && !links.some(link => link.field === field) && !('kind' in row && (row.kind === field || field === 'scope'))) {
          add('人工变化', { reason: '新增字段', text: value, target })
        }
      }
      for (const span of links) {
        const text = fields[span.field] ?? ''
        const valid = (('kind' in row && row.insertion?.link === span) ||
          (span.start >= conversion.start && span.end <= conversion.end)) && span.start < span.end
          && chars.slice(span.start, span.end).join('') === span.excerpt
        const entry = { target, span, text }
        const merged = links.some(other => other.field === span.field && (other.start !== span.start || other.end !== span.end))
        add('原文覆盖', { ...entry, text: span.excerpt, reason: !valid ? '定位不符' : merged ? '已合并' : '已映射' })
        if (!valid) add('引用与定位', { ...entry, reason: '定位不符' })
        if (text !== span.excerpt) {
          add('逐字差异', { ...entry, reason: '与原文不同' })
          add('人工变化', { ...entry, reason: '已手改' })
        }
        if (!('kind' in row)) continue
        const role = span.field === 'speaker' || span.field === 'listener' || span.field === 'addressee'
          || span.field === 'source' ? span.field : undefined
        if (!role && (row.kind !== span.field || ['dialogue', 'screen_text', 'note'].includes(row.kind))) continue
        for (const ref of conversion.references) {
          if (ref.start < span.start || ref.end > span.end || !ref.targets?.length) continue
          const edit = draft.recipient_edits?.find(change => {
            const event = conversion.events?.[change.event_index]
            if (!event || ref.targets.length !== 1 || event.fact.transfer?.started !== ref.targets[0]) return false
            return event.targets.includes(target) || conversion.continuity?.some(edge => edge.target === target &&
              edge.kind === '持有' && event.targets.includes(edge.source))
          })
          if (edit?.pending.includes(target)) {
            add('人工变化', { ...entry, reason: '交接未决，仅暂停依赖该持有变化的操作' })
            continue
          }
          const expected = edit ? [edit.started] : ref.targets
          const matches = expected.every((id: string) => scene.participants?.some(person =>
            row.participant_ids?.includes(person.id) && person.identity_id === id
            && (edit || (person.role_id ?? null) === (ref.role_id ?? null))
            && (!role || row.participation?.[person.id]?.roles?.includes(role))))
          if (!matches) add('引用与定位', { reason: '参与者引用缺失或不符', target,
            text: ref.excerpt, span: { start: ref.start, end: ref.end } })
        }
      }
    }
  }
  for (const links of byId.values()) for (const span of links) {
    const removal = draft.removals?.find(({ scene }) => scene.id === span.target ||
      scene.items.some(item => item.id === span.target || item.joined?.some(header => header.id === span.target)))
    if (!removal?.intentional) add('引用与定位', { reason: '目标已移除', text: span.excerpt, span })
    add('原文覆盖', { reason: removal?.intentional ? '主动删减' : '唯一表达缺口', text: span.excerpt, span })
  }
  for (const [wait, span] of waits.entries()) {
    const entry = { span, wait, text: chars.slice(span.start, span.end).join(''),
      reason: span.format_issue ? '处理失败 · 格式待核对' : span.structural ? '未转换 · 场界待核对' : '未转换 · 指代待核对' }
    add('原文覆盖', entry)
    add(span.structural || span.format_issue ? '场界及结构' : '引用与定位', entry)
  }
  // 区间并集只计算一次。分隔符、字段标签也可能没有独立目标，不据此断言漏掉剧情。
  const marked: Span[] = [...conversion.links, ...waits]
  for (const row of classifications ?? []) {
    if (row.needs_review || chars.slice(row.start, row.end).join('') !== row.excerpt) continue
    const reason = row.exclude?.includes('场次划分') ? '有意排除'
      : row.category === '背景设定' && !row.keep?.includes('场次划分') ? '仅留故事层' : undefined
    if (reason) {
      add('原文覆盖', { reason, span: row, text: row.excerpt })
      marked.push(row)
    }
  }
  let cursor = 0
  for (const start of [conversion.start, conversion.end, chars.length]) marked.push({ start, end: start })
  for (const range of marked.sort((a, b) => a.start - b.start)) {
    let stop = Math.min(range.start, chars.length)
    while (cursor < stop && !chars[cursor]?.trim()) cursor++
    while (stop > cursor && !chars[stop - 1]?.trim()) stop--
    if (cursor < stop) add('原文覆盖', {
      reason: stop <= conversion.start || cursor >= conversion.end ? '未开始 · 范围外' : '无独立映射 · 可能含格式标记',
      span: { start: cursor, end: stop }, text: chars.slice(cursor, stop).join(''),
    })
    cursor = Math.max(cursor, range.end)
  }
  rows.get('原文覆盖')!.sort((a, b) => a.span!.start - b.span!.start)
  return rows
}

export function ScriptChecklist(props: ChecklistSource & { draft: ScriptDraft }) {
  const { draft, raw, focus } = props
  const t = useUiText()
  const [open, toggle] = useState(false)
  const [group, choose] = useState<Group>('场界及结构')
  const [at, select] = useState(-1)
  const [away, jump] = useState(false)
  const back = useRef<HTMLButtonElement>(null)
  const chars = open ? Array.from(raw) : []
  const rows = open ? check(draft, chars, props) : new Map<Group, Entry[]>()
  const entries = rows.get(group) ?? []
  const current = entries[at]
  const context = (span: Span) => {
    let start = Math.min(span.start, chars.length)
    let end = Math.min(span.end, chars.length)
    while (start > 0 && !/[\r\n]/.test(chars[start - 1])) start--
    while (end < chars.length && !/[\r\n]/.test(chars[end])) end++
    return chars.slice(start, end).join('')
  }
  const locate = () => {
    const id = current.target
    if (current.wait !== undefined) document.getElementById('wait-' + current.wait)?.focus()
    else if (id && focus) focus(id)
    else document.getElementById('candidate-' + id)?.focus()
    jump(true)
  }
  return <div>
    <Button id={focus ? 'script-checklist' : undefined} aria-expanded={open} onClick={() => { toggle(!open); jump(false) }}>
      {t('核对清单')} · {draft.scenes.length} {t('场')}
    </Button>
    {open && <section aria-label={t('剧本核对清单')}>
      <Space wrap>{groups.map(key => <Button key={key} size="small" aria-pressed={group === key}
        type={key === group ? 'primary' : 'default'} onClick={() => { choose(key); select(-1); jump(false) }}>
        {t(key)} · {rows.get(key)!.length}
      </Button>)}</Space>
      {group === '原文覆盖' && <p>{t('各项按出处列示。映射不代表语义正确。')}</p>}
      {group === '原文覆盖' && entries.some(entry => entry.reason === '已合并') &&
        <p>{t('同场等价描写合并为一项，保留各处原文。')}</p>}
      {group === '引用与定位' && !!entries.length && <p>{t('引用变更可能影响动作归属、对白和后续衔接。')}</p>}
      {group === '语义待查' && props.semantic && <ScriptSemantic draft={draft} raw={chars} control={props.semantic}
        risks={new Set([...rows.values()].flat().flatMap(row => row.target && !['场头', '按原文顺序', '已映射', '尚未核对语义'].includes(row.reason) ? [row.target] : []))}
        gaps={rows.get('原文覆盖')!.flatMap(row => row.span && !row.target &&
          (row.reason.startsWith('未转换') || (row.reason.startsWith('无独立映射') && !/^(第|场|动作|对白|说明|场头|声音|转场)?[\s\p{P}]*$/u.test(row.text))) ? [row.span] : [])}
        locate={id => focus ? focus(id) : document.getElementById('candidate-' + id)?.focus()} />}
      {!entries.length && <p>{t('暂无记录')}</p>}
      <div key={group} style={{ maxHeight: '22vh', overflowY: 'auto' }}>
        {entries.map(({ text, reason, span }, i) => <div key={i}>
          <Button type="link" style={{ maxWidth: '100%', whiteSpace: 'normal', height: 'auto' }} aria-pressed={i === at} onClick={() => { select(i); jump(false) }}>
            {t(reason)} {span && <>[{span.start},{span.end})</>} · <span>{text}</span>
          </Button>
        </div>)}
      </div>
      {current && <div>
        {current.span && <blockquote style={{ whiteSpace: 'pre-wrap', maxHeight: '18vh', overflowY: 'auto' }}>{context(current.span)}</blockquote>}
        {current.span && !current.target && current.wait === undefined && (props.locateSource
          ? <Button onClick={() => props.locateSource?.(current.span!)}>{t('回到原文核对用途')}</Button>
          : <details><summary>{t('核对原句')}</summary>
            <textarea readOnly aria-label={t('原文位置')} value={raw} onFocus={event => {
              const offset = (n: number) => chars.slice(0, n).join('').replace(/\r\n?/g, '\n').length
              event.target.setSelectionRange(offset(current.span!.start), offset(current.span!.end))
            }} />
          </details>)}
        {current.target && <Button ref={back} onClick={locate}>{t('定位剧本内容')}</Button>}
        {current.wait !== undefined && <>
          <p>{t('本段尚未完成，不能直接采用整个候选。')}</p>
          <Button ref={back} onClick={locate}>{t('定位待处理项')}</Button>
        </>}
        {away && <Button type="primary" style={{ position: 'fixed', right: 16, bottom: 76, zIndex: 2 }}
          onClick={() => { back.current?.focus(); jump(false) }}>{t('返回核对位置')}</Button>}
      </div>}
    </section>}
  </div>
}
