import { useEffect, useState } from 'react'
import { Alert, Button, Space, Spin } from 'antd'
import { useUiText } from '../../../../uiText'
import { StudioEntitiesApi } from '../../../../services/studioEntities'

type Role = { id: string; name: string; default_actor_id?: string | null }

export function ActingRoles({ projectId, actorId, onOpen }: {
  projectId: string; actorId: string; onOpen: (id: string) => void
}) {
  const t = useUiText()
  const [roles, setRoles] = useState<Role[]>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let stopped = false
    async function load() {
      setFailed(false)
      const matches = new Map<string, Role>()
      for (let page = 1; ; page++) {
        const { data } = await StudioEntitiesApi.list('character', {
          projectId, page, pageSize: 100, order: 'created_at', isDesc: true,
        })
        if (stopped) return
        if (!data) throw new Error()
        for (const role of data.items as Role[]) {
          if (role.default_actor_id === actorId) matches.set(role.id, role)
        }
        if (page * 100 >= data.pagination.total) break
      }
      setRoles([...matches.values()])
    }
    void load().catch(() => { if (!stopped) setFailed(true) })
    return () => { stopped = true }
  }, [projectId, actorId, retry])

  return <section aria-label={t('当前出演')}>
    <h3>{t('当前出演')}</h3>
    {failed ? <Alert type="error" message={t('读取出演角色失败')}
      action={<Button onClick={() => setRetry(value => value + 1)}>{t('重试')}</Button>} />
      : !roles ? <Spin size="small" /> : !roles.length ? <small>{t('暂无出演角色')}</small>
        : <Space wrap>{roles.map(role => <Button autoInsertSpace={false} key={role.id} onClick={() => onOpen(role.id)}>
          {role.name}
        </Button>)}</Space>}
  </section>
}
