import { useEffect, useState } from 'react'
import { Alert, Button, Space } from 'antd'
import { ApiError, StudioEntitiesService, type ActorNameSuggestion } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { ActorNameConflict } from './ActorNameConflict'

/** 先提交以找回可能已成功的回执。仅在冲突后查询建议，采用建议只修改草稿。 */
export function useActorNameConflict(name: string, setName: (value: string) => void, projectId?: string, excludeId?: string) {
  const t = useUiText()
  const [conflict, setConflict] = useState<ActorNameSuggestion>()
  useEffect(() => { setConflict(undefined) }, [name, projectId, excludeId])
  const check = async (cause: unknown) => {
    if (!(cause instanceof ApiError) || cause.status !== 409) return false
    const result = await StudioEntitiesService.suggestActorName({ name: name.trim(), projectId, excludeId })
      .catch(() => undefined)
    if (!result?.data?.conflict_id) return false
    setConflict(result.data)
    return true
  }
  const notice = conflict?.conflict_id && <Alert type="warning" showIcon className="break-all"
    message={t('已有演员使用「{{name}}」，建议使用「{{suggestion}}」。', { name: name.trim(), suggestion: conflict.suggestion })}
    description={<Space wrap align="start">
      <Button onClick={() => setName(conflict.suggestion)}>{t('使用建议名称')}</Button>
      <ActorNameConflict id={conflict.conflict_id} />
    </Space>} />
  return { check, notice, clear: () => setConflict(undefined) }
}
