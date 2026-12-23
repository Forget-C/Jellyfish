import { Button, Input, Modal } from 'antd'
import { useState } from 'react'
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
  empty?: Basis[]
  questions?: Basis[]
}

/** 自动判断单独查阅，不能当成人工确认。 */
export function IdentityRoster({ reading, locate }: { reading: IdentityReading; locate: (span: SourceSpan) => void }) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [conditions, setConditions] = useState('')
  const t = useUiText()
  const [target, setTarget] = useState<Basis>()
  const citation = (row: Basis) => <>
    #{row.unit}「{row.excerpt}」 · {row.reason}
    <Button type="link" disabled={!!row.needs_review}
      onClick={() => { setTarget(row); setOpen(false) }}>{t('定位原文')}</Button>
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
    <Modal afterClose={() => {
      if (target) locate(target)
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
        <p>{row.name} · {t(row.attributes.kind ? catalog.kinds[row.attributes.kind] : '待定')} · {citation(row)}</p>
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
      </article>)}
      {reading.questions?.map((row, index) => <p key={index}>{t('待核对')} · {citation(row)}</p>)}
      {reading.empty?.map(row => <p key={row.unit}>{citation(row)}</p>)}
    </Modal>
  </>
}
