import { useEffect, useState } from 'react'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { StudioEntitiesService } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export type Place = { id: string; name: string; description: string }

export function useProjectPlaces(projectId: string, needPlaces: boolean, setNotice: (text: string) => void) {
  const t = useUiText()
  const [places, setPlaces] = useState<Place[]>([])
  useEffect(() => {
    if (!needPlaces) return
    let active = true
    const load = async () => {
      const rows: Place[] = []
      for (let page = 1; active; page++) {
        const { data } = await StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
          projectId, entityType: 'scene', page, pageSize: 50,
        })
        if (!data) throw new Error(t('读取场所失败'))
        rows.push(...data.items.map(({ id, name, description }) => ({ id, name, description })))
        if (page >= data.pagination.max_page) break
      }
      if (active) setPlaces(rows)
    }
    void load().catch(error => { if (active) setNotice(apiErrorMessage(error)) })
    return () => { active = false }
  }, [needPlaces, projectId, setNotice, t])
  return places
}
