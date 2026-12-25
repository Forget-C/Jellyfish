import { Button, Modal } from 'antd'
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
      if (data.has_shooting_plan !== plans) setError(t('拍摄方案已变化，请重新选择去向。'))
      else if (plans) canvases()
      else if (data.structured_script?.identity_basis?.status === 'confirmed') setPrepared(data.basis_version)
    }).catch(cause => {
      if (!request.isCancelled) setError(apiErrorMessage(cause))
    }).finally(() => { if (!request.isCancelled) setChecking(false) })
    return () => request.cancel()
  }, [chapter.id, chapter.basis_version, checking, dirty, plans, canvases, t])

  if (!script) return null
  const waits = new Set([
    ...script.conversion?.pending_participants?.map(row => row.target) ?? [],
    ...script.conversion?.fact_waits?.flatMap(row => row.targets) ?? [],
    ...script.recipient_edits?.flatMap(row => row.pending) ?? [],
  ])
  const proceed = () => {
    setError('')
    if (dirty) save(() => setChecking(true))
    else setChecking(true)
  }
  return <>
    {typeof plans === 'boolean' && (plans || confirmed) && <Button disabled={disabled} loading={checking} onClick={proceed}>
      {plans ? dirty ? t('保存并查看画布') : t('查看画布') : dirty ? t('保存并进入拍摄准备') : t('进入拍摄准备')}
    </Button>}
    {error && <p role="alert">{error}</p>}
    <Modal title={t('拍摄准备')} open={prepared === chapter.basis_version && !dirty && confirmed}
      onCancel={() => setPrepared(undefined)} footer={<Button onClick={() => setPrepared(undefined)}>{t('返回剧本')}</Button>}>
      <strong>{chapter.title} · {t('正式剧本')}</strong>
      <p>{t('仅核对本章已采用的剧本。尚未创建拍摄方案。')}</p>
      {script.scenes.map((scene, index) => <section key={scene.id}>
        <h4>{t('第 {{count}} 场', { count: index + 1 })} · {scene.heading}</h4>
        {scene.items.filter(item => waits.has(item.id)).map(item =>
          <p key={item.id}>{t('仅依赖未决判断的操作需等待')} · {item.text}</p>)}
      </section>)}
    </Modal>
  </>
}
