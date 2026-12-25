import { includesIdentity } from './scriptCuts'
import { Button, Modal, Space } from 'antd'
import { useState } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import type { ScriptDraft, ScriptFact, ScriptItem_Input as ScriptItem } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { AutomaticReading } from './ReferenceReader'

type Event = NonNullable<AutomaticReading['events']>[number]
type Props = {
  draft: ScriptDraft
  row: ScriptFact
  disabled: boolean
  edit: (patch: Partial<ScriptDraft>) => void
}

// 只替换原处逐字核实的指代，不能按姓名全局替换。
function revisedText(draft: ScriptDraft, item: ScriptItem, identity: string, name: string) {
  const proof = draft.conversion
  const link = proof?.links.find(l => l.target === item.id && l.field === item.kind)
  if (!link || !proof) return
  const refs = proof.references.filter(ref => ref.targets?.length === 1 && ref.targets[0] === identity &&
    link.start <= ref.start && ref.end <= link.end).sort((a, b) => b.start - a.start)
  if (!refs.length) return
  const text = Array.from(link.excerpt)
  for (const ref of refs) text.splice(ref.start - link.start, ref.end - ref.start, name)
  return text.join('')
}

/** 只对照该次交接及明确从它承接同一物件的动作。 */
export function ScriptRecipient({ draft, row, disabled, edit }: Props) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [choice, select] = useState('')
  const event = row.fact as Event
  const transfer = event.transfer
  if (!transfer) return null
  const old = event.participants.find(p => p.identity_id === transfer.started)
  const object = event.participants.find(p => p.identity_id === transfer.item)
  if (!old || !object) return null
  const options = new Map<string, string>()
  const related = draft.conversion?.continuity?.filter(edge => edge.kind === '持有' &&
    row.targets.includes(edge.source) && edge.subject === object.name).map(edge => edge.target) ?? []
  const entries = draft.scenes.flatMap((scene, i) => {
    for (const member of scene.participants ?? []) {
      if (member.identity_id && ![transfer.started, transfer.item, transfer.ended].includes(member.identity_id)) {
        options.set(member.identity_id, member.name)
      }
    }
    return scene.items.filter(item => (row.targets.includes(item.id) || related.includes(item.id)) && draft.conversion &&
      includesIdentity(draft.conversion.links, draft.conversion.references, item.id, transfer.started))
      .map(item => ({ item, scene, n: i + 1 }))
  })
  const event_index = draft.conversion?.events?.indexOf(row) ?? -1
  const decision = draft.recipient_edits?.find(d => d.event_index === event_index)
  const next = options.get(choice)
  const updates = entries.map(({ item, scene, n }) => {
    const after = next && revisedText(draft, item, transfer.started, next)
    const person = scene.participants?.find(m => m.identity_id === transfer.started && item.participant_ids?.includes(m.id))
    const original = draft.conversion?.links.find(l => l.target === item.id && l.field === item.kind)?.excerpt
    return { item, scene, n, after, person, original }
  })
  const direct = updates.filter(u => row.targets.includes(u.item.id))
  const textChanged = direct.some(u => u.original && u.item.text !== u.original)
  const referenceChanged = direct.some(u => u.original?.includes(old.name) && !u.person)
  const valid = (u: typeof updates[number]) => u.after && (u.item.text === u.original || u.item.text === u.after) &&
    (u.person || u.scene.participants?.some(p => p.identity_id === choice && u.item.participant_ids?.includes(p.id)))
  const canSync = !!next && direct.length > 0 && updates.every(valid)
  const canDefer = !!next && related.length > 0 && (!decision || !!decision.pending.length) && direct.length > 0 && direct.every(valid)
  function sync(defer: boolean) {
    if (!next || (defer ? !canDefer : !canSync)) return
    const scenes = draft.scenes.map(scene => {
      if (!updates.some(u => u.scene === scene && (!defer || !related.includes(u.item.id)))) return scene
      const participants = [...scene.participants ?? []]
      const replaced = new Set<string>()
      const items = scene.items.map(item => {
        const patch = updates.find(u => u.item === item)
        if (!patch?.after || (defer && related.includes(item.id))) return item
        if (!patch.person) return { ...item, text: patch.after }
        const id = crypto.randomUUID()
        replaced.add(patch.person.id)
        participants.push({ id, name: next, identity_id: choice })
        const participation = { ...item.participation }
        delete participation[patch.person.id]
        return { ...item, text: patch.after, participation,
          participant_ids: item.participant_ids?.map(value => value === patch.person?.id ? id : value) }
      })
      return { ...scene, items, participants: participants.filter(person =>
        !replaced.has(person.id) || items.some(item => item.participant_ids?.includes(person.id))) }
    })
    const others = draft.recipient_edits?.filter(d => d !== decision) ?? []
    edit({ scenes, recipient_edits: [...others, { event_index, started: choice, pending: defer ? [...new Set(related)] : [] }] })
    setOpen(false)
  }
  return <div className="chapter-source-card">
    <strong>{decision && t('人工调整') + ' · '}{object.name} · {decision ? options.get(decision.started) : old.name}{t('开始持有')}</strong>
    {!decision && (textChanged || referenceChanged) && <p role="alert">{textChanged && referenceChanged
      ? t('正文和引用已改，请核对持有变化及后场') : textChanged
        ? t('仅改正文，接收人引用仍需核对') : t('仅改引用，接收人正文仍需核对')}</p>}
    {decision && <p>{t('原判仅作出处')} · [{event.start},{event.end}) · {event.excerpt}</p>}
    {entries.map(({ item, n }) => decision?.pending.includes(item.id) && <p key={item.id}>
      {t('第 {{count}} 场', { count: n })} · {t('交接未决，仅暂停依赖该持有变化的操作')} · {item.text}
    </p>)}
    <Button disabled={disabled} onClick={() => { select(decision?.started ?? ''); setOpen(true) }}>{t('核对接收人')}</Button>
    <Modal open={open} title={t('接收人及关联差异')} onCancel={() => setOpen(false)}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}
      footer={<Space wrap>
        <Button onClick={() => setOpen(false)}>{t('取消修改')}</Button>
        <Button disabled={disabled || !canSync} onClick={() => sync(false)}>{t('同步接收人与后场')}</Button>
        {!!related.length && <Button disabled={disabled || !canDefer} onClick={() => sync(true)}>{t('保留后场交接未决')}</Button>}
      </Space>}>
      <p>{t('原文')} [{event.start},{event.end}) · {event.excerpt}</p>
      <label>{t('新接收人')}
        <select value={choice} onChange={e => select(e.target.value)}>
          <option value="">{t('请选择')}</option>
          {[...options].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      {next && <p>{object.name} · {old.name}{t('开始持有')} → {next}{t('开始持有')}</p>}
      {next && !canSync && <p>{t('存在无法逐处对应的正文或引用，请先手动核对。')}</p>}
      {updates.map(({ item, scene, n, after }) => <article key={item.id}>
        <strong>{t('第 {{count}} 场', { count: n })} · {t('持有')} · {object.name}</strong>
        <p>{scene.participants?.filter(p => item.participant_ids?.includes(p.id)).map(p => p.name).join(' / ')}</p>
        <TextComparison compact title={t('正文')} beforeLabel={t('当前剧本')} afterLabel={t('同步后')}
          state={{ before: item.text, after: after || item.text }} />
      </article>)}
    </Modal>
  </div>
}
