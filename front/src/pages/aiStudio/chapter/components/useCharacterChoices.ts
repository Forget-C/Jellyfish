import { useEffect, useState } from 'react'
import { StudioEntitiesService } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'

export type CharacterChoice = { id: string; name: string; description?: string }

/** 两个选择器使用同一项目角色列表，选中项和新建结果由各自入口管理。 */
export function useCharacterChoices(projectId: string, query: string, page: number, open = true) {
  const [choices, setChoices] = useState<CharacterChoice[]>()
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    setChoices(undefined)
    setError('')
    if (!open) return
    const request = StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
      entityType: 'character', projectId, q: query, page, pageSize: 8,
    })
    request.then(({ data }) => {
      if (request.isCancelled) return
      setChoices(data?.items as CharacterChoice[] ?? [])
      setTotal(data?.pagination.total ?? 0)
    }).catch(reason => { if (!request.isCancelled) setError(apiErrorMessage(reason)) })
    return () => request.cancel()
  }, [open, projectId, query, page])
  return { choices, total, error }
}
