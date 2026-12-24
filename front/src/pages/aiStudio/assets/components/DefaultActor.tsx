import { useEffect, useState } from 'react'
import { Alert, Button, Input, Modal, Pagination, Radio, Space, Spin } from 'antd'
import { useUiText } from '../../../../uiText'
import { StudioEntitiesService } from '../../../../services/generated'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'

type Actor = { id: string; name: string }

/** 新角色暂存人选至建档，已有角色单独保存选角。 */
export function DefaultActor({ projectId, characterId, actorId, disabled, onSaved }: {
  projectId: string; characterId?: string; actorId: string | null; disabled: boolean; onSaved: (id: string | null) => void
}) {
  const t = useUiText()
  const [current, setCurrent] = useState<Actor>()
  const [open, setOpen] = useState(false)
  const [choice, setChoice] = useState<Actor | null>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [actors, setActors] = useState<Actor[]>([])
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!actorId) return
    const request = StudioEntitiesApi.get('actor', actorId)
    request.then(({ data }) => setCurrent(data as Actor)).catch(() => {
      if (!request.isCancelled) setCurrent({ id: actorId, name: t('加载失败') })
    })
    return () => request.cancel()
  }, [actorId, t])
  useEffect(() => {
    if (!open) return
    setLoading(true)
    setError('')
    const request = StudioEntitiesApi.list('actor', { projectId, q: query, page, pageSize: 8, order: 'created_at', isDesc: true })
    request.then(({ data }) => {
      setActors(data?.items as Actor[] ?? [])
      setTotal(data?.pagination.total ?? 0)
    }).catch(reason => {
      if (!request.isCancelled) {
        setActors([])
        setError(apiErrorMessage(reason))
      }
    }).finally(() => { if (!request.isCancelled) setLoading(false) })
    return () => request.cancel()
  }, [projectId, open, query, page])
  const save = async () => {
    setSaving(true)
    try {
      const id = choice?.id ?? null
      if (characterId) await StudioEntitiesService.setCharacterDefaultActor({ entityId: characterId, requestBody: { actor_id: id } })
      onSaved(id)
      setOpen(false)
    } catch (reason) {
      setError(t(apiErrorMessage(reason)))
    } finally {
      setSaving(false)
    }
  }
  const name = actorId ? current?.id === actorId ? current.name : '…' : t('未选角')
  return <>
    <Button block className="mb-2" disabled={disabled || !!actorId && current?.id !== actorId} onClick={() => {
      setPage(1)
      setQuery('')
      setChoice(actorId ? current ?? null : null)
      setOpen(true)
    }}><span className="truncate" title={name}>{t('默认演员 · {{name}}', { name })}</span></Button>
    <Modal title={t('选择本项目演员')} open={open} onCancel={() => !saving && setOpen(false)}
      okText={characterId ? t('保存选角') : t('随建档保存')} confirmLoading={saving} onOk={save}
      okButtonProps={{ disabled: (choice?.id ?? null) === actorId || loading }}>
      <Space direction="vertical" className="w-full">
        <Input allowClear placeholder={t('搜索名称或描述')} disabled={saving} value={query} onChange={e => { setQuery(e.target.value); setPage(1) }} />
        {error && <Alert type="error" message={error} />}
        {loading ? <Spin /> : <Radio.Group value={choice?.id ?? null} disabled={saving}
          onChange={e => setChoice(actors.find(item => item.id === e.target.value) ?? null)}>
          <Space direction="vertical">
            {actors.map(item => <Radio key={item.id} value={item.id} className="break-all">{item.name}</Radio>)}
            {!actors.length && !error && <span>{t('暂无数据')}</span>}
            {actorId && <Radio value={null}>{t('解除选角')}</Radio>}
          </Space>
        </Radio.Group>}
        <Pagination simple hideOnSinglePage current={page} pageSize={8} total={total} onChange={setPage} disabled={saving} />
        {choice && <div className="break-all">{t('默认演员 · {{name}}', { name: choice.name })}</div>}
      </Space>
    </Modal>
  </>
}
