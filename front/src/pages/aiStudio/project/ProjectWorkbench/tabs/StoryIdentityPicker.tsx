import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Input, Space } from 'antd'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { StudioStoryIdentitiesService as api, type CandidatePage, type StoryIdentity } from '../../../../../services/generated'

/** Keep one page in memory. A known business ID can bypass the candidate scan limit. */
export function StoryIdentityPicker({ current, label, value, disabled, change }: {
  current: Pick<StoryIdentity, 'project_id'> & { id?: string }; label: string; value: string; disabled: boolean; change: (id: string) => void
}) {
  const t = useUiText()
  const projectId = current.project_id
  const [page, setPage] = useState<CandidatePage>()
  const [query, setQuery] = useState<{ cursor?: string; identityId?: string }>({})
  const [input, setInput] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const choose = useRef(change)
  choose.current = change
  useEffect(() => {
    const { identityId, cursor } = query
    const request = identityId ? api.getStoryIdentity({ projectId, identityId })
      : api.searchStoryIdentities({ projectId, requestBody: { queries: [{ cursor }], limit: 20 } })
    setBusy(true)
    setError('')
    void request.then(({ data }) => {
      if (request.isCancelled) return
      if (!data || data.project_id !== projectId) throw new Error(t('读取故事资料失败'))
      if ('pages' in data) {
        setPage(data.pages[0])
      } else {
        if (data.id !== identityId || data.id === current.id || data.removed || data.merged_into)
          throw new Error(t('请选择其他有效身份'))
        setPage({ items: [data] })
        choose.current(data.id)
      }
    }).catch(reason => {
      if (!request.isCancelled) setError(apiErrorMessage(reason))
    }).finally(() => { if (!request.isCancelled) setBusy(false) })
    return () => request.cancel()
  }, [projectId, current.id, query, t])

  function read(next: typeof query) {
    change('')
    setPage(undefined)
    setQuery(next)
  }
  const locked = busy || disabled
  const people = page?.items?.filter(person => person.id !== current.id)
  const describe = (person: StoryIdentity) =>
    [person.attributes.display_name, person.attributes.identification, person.id].filter(Boolean).join(' · ')
  return <>
    <label>{label}<select aria-label={label} value={value} disabled={locked} style={{ maxWidth: '100%' }}
      onChange={event => change(event.target.value)}>
      <option value="">{t('请选择')}</option>
      {people?.map(person => <option key={person.id} value={person.id}>{describe(person)}</option>)}
    </select></label>
    {query.identityId && people?.[0] && <small>{describe(people[0])}</small>}
    {page?.status === 'limited' && <Alert type="warning" message={t('已达读取上限，结果不完整')} />}
    {error && <Alert type="error" message={error} />}
    <Space wrap>
      {page?.previous_cursor && <Button disabled={locked} onClick={() => read({ cursor: page.previous_cursor! })}>{t('上一页')}</Button>}
      {page?.next_cursor && <Button disabled={locked} onClick={() => read({ cursor: page.next_cursor! })}>{t('下一页')}</Button>}
      {(query.identityId || error) && <Button disabled={locked} onClick={() => read({})}>{t('返回列表')}</Button>}
    </Space>
    <Input aria-label={t('按编号查找身份')} placeholder={t('按编号查找身份')} maxLength={36}
      disabled={locked} value={input} onChange={event => setInput(event.target.value)} />
    <Button disabled={locked || !input.trim()} onClick={() => read({ identityId: input.trim() })}>{t('读取身份')}</Button>
  </>
}
