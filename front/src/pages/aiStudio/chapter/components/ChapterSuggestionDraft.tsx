import { Alert, Button, Checkbox, Input, Modal, Space } from 'antd'
import { useState } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import { StudioChaptersService, type ProjectDifference, type SourceIdentity } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { StoryReviewItems } from '../../project/ProjectWorkbench/tabs/StoryReviewItems'
import type { IdentityReading } from './IdentityReading'

export type DraftChoice = {
  owner: string
  field: string
  start: number
  value: string
  excerpt: string
  basis: string
  selected: boolean
  doubt: string
}

type Props = {
  chapterId?: string
  raw: string
  identities: SourceIdentity[]
  automatic?: IdentityReading['identities']
  choices: DraftChoice[]
  change: (choices: DraftChoice[]) => void
  disabled: boolean
}

const key = (row: DraftChoice) => JSON.stringify([row.owner, row.field, row.start])

/** 只在本机比较当前称呼和正式关联。未关联的名字不按同名匹配项目。 */
export function ChapterSuggestionDraft({ chapterId, raw, identities, automatic, choices, change, disabled }: Props) {
  const t = useUiText()
  const [formal, setFormal] = useState<ProjectDifference[]>()
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const open = async () => {
    setLoading(true)
    setFailed(false)
    try {
      setFormal(chapterId ? (await StudioChaptersService.chapterProjectDifferences({ chapterId })).data ?? [] : [])
    } catch { setFailed(true) }
    finally { setLoading(false) }
  }
  const people = [...identities, ...(automatic ?? [])]
  if (!people.length && !choices.length) return null
  const text = formal && Array.from(raw)
  const items = text && people.flatMap(person => {
    if (person.needs_review || text.slice(person.start, person.end).join('') !== person.excerpt) return []
    const matches = formal.filter(row => row.owner === person.id)
    return [person, ...person.aliases ?? []].flatMap(anchor => {
      if (anchor.needs_review || text.slice(anchor.start, anchor.end).join('') !== anchor.excerpt) return []
      const value = ('name' in anchor ? anchor.name : anchor.excerpt).trim()
      if (!value) return []
      const field = 'name' in anchor ? 'identity' : 'aliases'
      const exact = matches.find(row => row.field === 'aliases' && row.start === anchor.start && row.value === value)
      const current = exact ?? matches.find(row => row.field === 'aliases' || row.field === 'identity')
      const conditions = 'conditions' in anchor ? anchor.conditions : undefined
      const basis = JSON.stringify([value, anchor.excerpt, conditions, current?.token])
      const row: DraftChoice = { owner: person.id, field, start: anchor.start, value, excerpt: anchor.excerpt, basis, selected: false, doubt: '' }
      const prior = choices.find(choice => key(choice) === key(row))
      const stale = !!prior && prior.basis !== basis
      const blocked = current?.kind === '关联' || !!exact && ['仅保留本章', '明确排除', '拒绝本次', '采用称谓'].includes(exact.decision ?? '')
        || matches.some(row => row.decision === '仅保留本章' && row.excerpt === anchor.excerpt)
      return [{ ...row, current, blocked, stale, conditions, selected: !blocked && !stale && !!prior?.selected, doubt: prior?.doubt ?? '' }]
    })
  })
  const title = (item: DraftChoice) => item.value + ' · #' + (item.start + 1)
  return <>
    <Button disabled={disabled} loading={loading} onClick={() => void open()}>{t('试算项目建议')}</Button>
    {failed && <Alert type="warning" message={t('重试核对项目资料')} />}
    <Modal open={!!items} destroyOnHidden title={t('试算项目建议')} onCancel={() => setFormal(undefined)}
      footer={<Space wrap>
        <Button disabled={disabled} onClick={() => change(choices.filter(row => row.doubt).map(row => ({ ...row, selected: false })))}>
          {t('取消本次项目更新')}
        </Button>
        <Button type="primary" onClick={() => setFormal(undefined)}>{t('继续编辑')}</Button>
      </Space>}>
      <p>{t('仅暂存本机，单独保存章节不会提交这些选择。')}</p>
      {items && <>
        {(!items.length || choices.some(choice => !items.some(row => key(choice) === key(row)))) &&
          <Alert type="warning" message={t('部分原文出处已变，请重新核对身份和称谓')} />}
        <StoryReviewItems items={items} title={title} summary={items.map(title).join('、')}>{item => {
          const { current, stale, blocked, conditions, ...choice } = item
          const update = (next: DraftChoice) => {
            const others = choices.filter(row => key(row) !== key(next))
            change(next.selected || next.doubt ? [...others, next] : others)
          }
          return <article key={key(item)}>
            <TextComparison title={title(item)} subject={current?.name ?? t('未关联项目身份')}
              beforeLabel={t('已有值')} afterLabel={t('本章发现')}
              state={{ before: current?.before.join('、') ?? '', after: item.value }} />
            <p>{t('本章出处')} · {item.excerpt}</p>
            {conditions && <p>{t('适用条件')} · {typeof conditions === 'string' ? conditions : Object.values(conditions).join('、')}</p>}
            {current?.kind === '冲突' && <Alert type="warning" message={t('冲突')} description={current.against?.join('、')} />}
            {stale && <Alert type="warning" message={t('依据已变，请重新核对此项')} />}
            {blocked && <p>{t(current?.decision || '请先核对项目关联')}</p>}
            <Checkbox checked={item.selected} disabled={disabled || blocked}
              onChange={event => update({ ...choice, selected: event.target.checked })}>
              {t('建议更新')} {item.value}
            </Checkbox>
            <Input aria-label={t('疑点') + ' ' + item.value} placeholder={t('疑点')} value={item.doubt}
              disabled={disabled} maxLength={255} onChange={event => update({ ...choice, doubt: event.target.value })} />
          </article>
        }}</StoryReviewItems>
      </>}
    </Modal>
  </>
}
