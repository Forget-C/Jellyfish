import { useState } from 'react'
import { Button, Checkbox, Input, Space } from 'antd'
import type { CandidateQuery } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

export function StorySearch({ fields, kinds, search, initial }: {
  initial: CandidateQuery
  fields: Record<string, string>
  kinds: Record<string, string>
  search: (query: CandidateQuery) => void
}) {
  const t = useUiText()
  const [form, set] = useState<CandidateQuery>(initial)
  const [field, select] = useState(Object.keys(initial.filters ?? {})[0] ?? 'identifying_traits')
  const [value, change] = useState(Object.values(initial.filters ?? {})[0] ?? '')
  return <form className="story-search" onSubmit={e => {
    e.preventDefault()
    search({ ...form, cursor: undefined, filters: value ? { [field]: value } : {} })
  }}>
    <Input aria-label={t('姓名或称谓')} placeholder={t('姓名或称谓')} value={form.name ?? ''} maxLength={255}
      onChange={e => set({ ...form, name: e.target.value || undefined })} />
    <Checkbox checked={!!form.exact} onChange={e => set({ ...form, exact: e.target.checked })}>{t('精确匹配')}</Checkbox>
    <Input aria-label={t('关键词')} placeholder={t('关键词')} value={form.keyword ?? ''} maxLength={255}
      onChange={e => set({ ...form, keyword: e.target.value || undefined })} />
    <select aria-label={t('筛选类型')} value={form.kind ?? ''} onChange={e => set({ ...form, kind: e.target.value || undefined })}>
      <option value="">{t('全部类型')}</option>
      {Object.entries(kinds).filter(([key]) => key).map(([key, name]) => <option value={key} key={key}>{t(name)}</option>)}
    </select>
    <select aria-label={t('筛选属性')} value={field} onChange={e => select(e.target.value)}>
      {Object.entries(fields).map(([key, name]) => <option value={key} key={key}>{t(name)}</option>)}
    </select>
    <Input aria-label={t('属性值')} value={value} maxLength={255} placeholder={t('属性值')} onChange={e => change(e.target.value)} />
    <Space wrap>
      <Button htmlType="submit" aria-label={t('查找')}>{t('查找')}</Button>
      <Button onClick={() => { set({}); change(''); select('identifying_traits'); search({}) }}>{t('清除筛选')}</Button>
    </Space>
  </form>
}
