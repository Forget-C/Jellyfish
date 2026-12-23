import { Input, Modal } from 'antd'
import { useState } from 'react'
import type { SourceIdentity } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import catalog from '../../storyFields.json'

type Profile = NonNullable<SourceIdentity['attributes']>
const kinds: Record<string, string> = { '': '待定', ...catalog.kinds }
const primary = new Set(['identification', 'category', 'origin', 'species'])
const fields = Object.entries(catalog.fields)
const applicable = (scope: string[], kind: string) => !scope.length || scope.includes(kind)

/** Keep draft editing independent of the project graph. The V1 contract checks the shared field catalog. */
export function ChapterIdentityProfile({ item, disabled, update, dependents }: {
  item: SourceIdentity
  dependents: NonNullable<SourceIdentity['references']>
  disabled: boolean
  update: (attributes: Profile) => void
}) {
  const t = useUiText()
  const [target, setTarget] = useState<string>()
  const values = item.attributes ?? {}
  const kind = String(values.kind ?? '')
  const incompatible = (next: string) => fields.filter(([key, field]) =>
    key in values && !applicable(field.kinds, next))
  const apply = (next: string) => {
    const attributes: Profile = { ...values, kind: next || null }
    for (const [key] of incompatible(next)) delete attributes[key]
    update(attributes)
    setTarget(undefined)
  }
  const edit = (key: string, value: string | string[]) => {
    const attributes: Profile = { kind: null, ...values }
    if (value.length) attributes[key] = value
    else delete attributes[key]
    update(attributes)
  }
  const controls = fields.filter(([, field]) => applicable(field.kinds, kind)).map(([key, spec]) => {
    const value = values[key]
    const label = t(spec.label)
    return <label key={key}>{label}
      {spec.multiple
        ? <Input.TextArea disabled={disabled} aria-label={label} placeholder={t('每行一项')}
            value={Array.isArray(value) ? value.join('\n') : ''}
            onChange={event => edit(key, event.target.value ? event.target.value.split('\n') : [])} />
        : <Input disabled={disabled} aria-label={label} maxLength={255} value={String(value ?? '')}
            required={key === 'category'} status={key === 'category' && !value ? 'error' : undefined}
            onChange={event => edit(key, event.target.value)} />}
    </label>
  })
  return <>
    <label>{t('主类型')}
      <select aria-label={t('主类型')} disabled={disabled} value={item.attributes ? kind : 'legacy'}
        onChange={event => {
          const next = event.target.value
          if (dependents.length || incompatible(next).length) setTarget(next)
          else apply(next)
        }}>
        {!item.attributes && <option disabled value="legacy">{t('未记录类型')}</option>}
        {Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
      </select>
    </label>
    {controls.filter(control => primary.has(String(control.key)))}
    <details>
      <summary>{t('其他属性')}</summary>
      {controls.filter(control => !primary.has(String(control.key)))}
    </details>
    {target !== undefined && <Modal open title={t('改类预览')} okText={t('确认改类')} cancelText={t('取消改类')}
      okButtonProps={{ disabled }} onCancel={() => setTarget(undefined)} onOk={() => apply(target)}>
      <p>{item.name} · {t(kinds[kind])} → {t(kinds[target])}</p>
      {incompatible(target).length > 0 && <p>{t('确认移除以下不适用属性')}</p>}
      {dependents.map((ref, index) => <p key={index}>
        {t('相关指代与排除')} · {ref.excerpt} · {t('第 {{start}}–{{end}} 字', { start: ref.start + 1, end: ref.end })}
      </p>)}
      {incompatible(target).map(([key, spec]) => <p key={key}>{t(spec.label)} · {String(values[key])}</p>)}
      <p>{t('原文、称谓、指向与排除决定保持不变')}</p>
    </Modal>}
  </>
}
