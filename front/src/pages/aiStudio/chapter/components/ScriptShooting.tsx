import { ShootingPreparation } from './ShootingPreparation'
import { Button } from 'antd'
import { useEffect, useState } from 'react'
import { StudioChaptersService, type ChapterRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

/** 方案列表与剧本修订独立变化。离开前重读本章，不能以独立画布数或旧方案替代当前去向。 */
export function ScriptShooting({ chapter, dirty, disabled, save, canvases }: {
  chapter: ChapterRead
  dirty: boolean
  disabled: boolean
  save: (afterSave: () => void) => void
  canvases: () => void
}) {
  const t = useUiText()
  const [plans, setPlans] = useState(chapter.has_shooting_plan)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const [prepared, setPrepared] = useState<string>()
  const script = chapter.structured_script
  const confirmed = script?.identity_basis?.status === 'confirmed'
  useEffect(() => {
    if (!checking && typeof plans === 'boolean') return
    if (checking && dirty) { setChecking(false); return }
    const request = StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId: chapter.id })
    void request.then(({ data }) => {
      if (request.isCancelled) return
      if (!data || data.basis_version !== chapter.basis_version) {
        setError(t('正式章节已更新，请先核对差异。'))
        return
      }
      setPlans(data.has_shooting_plan)
      if (!checking) return
      if (data.has_shooting_plan) canvases()
      else if (data.has_shooting_plan === false && data.structured_script?.identity_basis?.status === 'confirmed') setPrepared(data.basis_version)
    }).catch(cause => {
      if (!request.isCancelled) setError(apiErrorMessage(cause))
    }).finally(() => { if (!request.isCancelled) setChecking(false) })
    return () => request.cancel()
  }, [chapter.id, chapter.basis_version, checking, dirty, plans, canvases, t])

  if (!script) return null
  const label = plans ? dirty ? t('保存并查看画布') : t('查看画布') : dirty ? t('保存并进入拍摄准备') : t('进入拍摄准备')
  const proceed = () => {
    setError('')
    if (dirty) save(() => setChecking(true))
    else setChecking(true)
  }
  return <>
    {typeof plans === 'boolean' && (plans || confirmed) && <Button aria-label={label} disabled={disabled} loading={checking} onClick={proceed}>
      {label}
    </Button>}
    {error && <p role="alert">{error}</p>}
    {prepared === chapter.basis_version && !dirty && confirmed && <ShootingPreparation onSaved={() => setPlans(true)}
      chapter={chapter} close={() => setPrepared(undefined)} />}
  </>
}
