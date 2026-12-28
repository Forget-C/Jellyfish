import { Alert, Input, Pagination, Radio, Space } from 'antd'
import { useEffect, useState } from 'react'
import { StudioEntitiesService } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

type Role = { id: string; name: string }

// 仅供动作替身选择制作角色，选择不会改写本场角色或项目关联。
export function LocalCastRole({ projectId, value, change, disabled }: {
  projectId: string; value: Role; change: (role: Role) => void; disabled: boolean
}) {
  const t = useUiText()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [choices, setChoices] = useState<Role[]>([])
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    setChoices([])
    setError('')
    const request = StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
      entityType: 'character', projectId, q: query, page, pageSize: 8,
    })
    request.then(({ data }) => {
      if (request.isCancelled) return
      setChoices(data?.items as Role[] ?? [])
      setTotal(data?.pagination.total ?? 0)
    }).catch(reason => { if (!request.isCancelled) setError(apiErrorMessage(reason)) })
    return () => request.cancel()
  }, [projectId, query, page])
  return <details>
    <summary>{t('动作制作角色')} · {value.name} · {value.id}</summary>
    <Input allowClear placeholder={t('搜索制作角色')} value={query} disabled={disabled}
      onChange={e => { setQuery(e.target.value); setPage(1) }} />
    {error && <Alert type="error" message={error} />}
    <Radio.Group value={value.id} disabled={disabled} onChange={e => change(choices.find(row => row.id === e.target.value)!)}>
      <Space direction="vertical">
        {choices.map(row => <Radio key={row.id} value={row.id}>{row.name} · {row.id}</Radio>)}
      </Space>
    </Radio.Group>
    <Pagination hideOnSinglePage size="small" current={page} pageSize={8} showSizeChanger={false} total={total}
      disabled={disabled} onChange={setPage} />
  </details>
}
