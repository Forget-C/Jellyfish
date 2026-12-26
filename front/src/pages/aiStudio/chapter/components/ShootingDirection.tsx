import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import type { PlanDirection, PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 草稿与方案自动保存隔离，一次只采用一个范围的决定。 */
export function ShootingDirection({ scenes, order, value, busy, editing, edit, adopt }: {
  scenes: PlanRead['structured_script']['scenes']
  order: string[]
  value?: PlanDirection | null
  busy: boolean
  editing: boolean
  edit: (active: boolean) => void
  adopt: (direction: PlanDirection) => Promise<boolean>
}) {
  const t = useUiText()
  const [target, setTarget] = useState('')
  const [draft, setDraft] = useState('')
  const statement = value?.statement ?? ''
  const decisions = value?.decisions ?? {}
  const targets = scenes.flatMap((scene, index) => {
    const name = t('第 {{count}} 场', { count: index + 1 })
    const included = order.includes(scene.id)
    return [{ id: scene.id, label: [name, scene.heading || scene.title].filter(Boolean).join(' · '), included },
      ...scene.items.map((item, i) => ({ id: item.id, included,
        label: [name, i + 1, item.text.slice(0, 40)].join(' · ') }))]
  })
  const original = (id: string) => !id ? statement : Object.prototype.hasOwnProperty.call(decisions, id) ? decisions[id] : ''
  const choose = (id: string) => { setTarget(id); setDraft(original(id)) }
  const submit = async () => {
    const text = draft.trim()
    if (await adopt(target ? { statement, decisions: { ...decisions, [target]: text } } : { statement: text, decisions })) {
      edit(false)
    }
  }
  return <section aria-label={t('导演决定')} style={{ marginBlock: 16 }}>
    <Space wrap>
      <strong>{t('导演决定')}</strong>
      {!editing && <Button disabled={busy} onClick={() => { choose(''); edit(true) }}>{t('编辑导演决定')}</Button>}
    </Space>
    {statement && <div><strong>{t('已采用 · 导演阐述')}</strong><p>{statement}</p></div>}
    {targets.filter(({ id }) => original(id)).map(({ id, label, included }) =>
      <div key={id}><strong>{included ? t('已采用 · 局部决定') : t('范围外 · 局部决定')}</strong> · {label}
        <p>{original(id)}</p></div>)}
    {editing && <>
      <label style={{ display: 'block', marginBlock: 8 }}>{t('决定范围')}
        <select style={{ width: '100%', minHeight: 36 }} value={target}
          disabled={busy || draft !== original(target)} onChange={event => choose(event.target.value)}>
          <option value="">{t('整体导演阐述')}</option>
          {targets.filter(row => row.included || row.id === target).map(({ id, label }) =>
            <option value={id} key={id}>{label}</option>)}
        </select>
      </label>
      <Input.TextArea aria-label={t('决定内容')} value={draft} disabled={busy} autoSize={{ minRows: 3, maxRows: 10 }}
        placeholder={t('写下表达目标、必须遵守或避免的处理')} onChange={event => setDraft(event.target.value)} />
      <Space wrap style={{ marginTop: 8 }}>
        <Button disabled={busy} onClick={() => edit(false)}>{t('取消编辑')}</Button>
        <Button type="primary" disabled={busy || !draft.trim() || draft.trim() === original(target) ||
          (!!target && !targets.some(row => row.id === target && row.included))}
          onClick={() => void submit()}>{t('保存并采用')}</Button>
      </Space>
    </>}
  </section>
}
