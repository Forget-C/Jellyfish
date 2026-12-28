import { useEffect, useRef, useState } from 'react'
import { Alert, Input, Pagination, Radio, Space, Spin } from 'antd'
import { useUiText } from '../../../../uiText'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { readResourceImages, type ResourcePicture } from '../resourceImages'

export type AppendTarget = { id: string; name: string; photos: ResourcePicture[] }

/** 只读选取实际演员及当前默认项，不能把姓名或现任选角作为提交目标。 */
export function CandidateActorPicker({ projectId, disabled, value, onChange, selectOnly }: {
  projectId?: string
  selectOnly?: boolean
  disabled: boolean
  value?: AppendTarget
  onChange: (target?: AppendTarget) => void
}) {
  const t = useUiText()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [actors, setActors] = useState<{ id: string; name: string }[]>([])
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [reading, setReading] = useState(false)
  const selection = useRef(0)
  // 离开核对步骤后，迟到的相册响应不能把旧目标填回下一次选择。
  useEffect(() => () => { selection.current++ }, [])
  useEffect(() => {
    setLoading(true)
    setError('')
    const request = StudioEntitiesApi.list('actor', { projectId, q: query, page, pageSize: 5 })
    request.then(({ data }) => {
      if (request.isCancelled) return
      setActors(data?.items as typeof actors ?? [])
      setTotal(data?.pagination.total ?? 0)
    }).catch(reason => {
      if (!request.isCancelled) {
        setActors([])
        setError(apiErrorMessage(reason))
      }
    }).finally(() => { if (!request.isCancelled) setLoading(false) })
    return () => request.cancel()
  }, [projectId, query, page])
  const choose = async (actor: { id: string; name: string }) => {
    const current = ++selection.current
    onChange()
    setError('')
    setReading(true)
    try {
      const photos = await readResourceImages('actor', actor.id)
      if (current === selection.current) onChange({ id: actor.id, name: actor.name, photos })
    } catch (reason) {
      if (current === selection.current) setError(apiErrorMessage(reason))
    } finally {
      if (current === selection.current) setReading(false)
    }
  }
  const locked = disabled || reading
  return <Space direction="vertical" className="w-full">
    <Input aria-label={t('搜索演员')} placeholder={t('搜索演员')} value={query} disabled={locked}
      onChange={event => { onChange(); setPage(1); setQuery(event.target.value) }} />
    {error && <Alert type="error" message={error} />}
    {loading || reading ? <Spin size="small" /> : actors.length ?
      <Radio.Group disabled={locked} value={value?.id} className="w-full">
        <Space direction="vertical">
          {actors.map(actor => <Radio key={actor.id} value={actor.id} onChange={() => void choose(actor)}>
            <span className="break-all">{actor.name} · {actor.id}</span>
          </Radio>)}
        </Space>
      </Radio.Group> : !error && <p>{t('没有可选演员')}</p>}
    {total > 5 && <Pagination size="small" current={page} pageSize={5} total={total} showSizeChanger={false}
      disabled={locked || loading} onChange={next => { onChange(); setPage(next) }} />}
    {value && !selectOnly && <p className="break-all">{value.id} · {t('补入演员「{{name}}」，仅补空缺，保留已有主图和视角默认图。', { name: value.name })}</p>}
  </Space>
}
