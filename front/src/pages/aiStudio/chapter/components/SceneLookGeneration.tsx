import { Alert, Button } from 'antd'
import { useEffect, useState } from 'react'
import { StudioEntitiesService, type CharacterLookRead, type PlanActor } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { SceneLookRemake } from './SceneLookRemake'
import { ResourceEditorDrawer } from '../../assets/components/ResourceEditorDrawer'

/** 方案选角只用于对照，生成仍由人物流程确认本次演员，结果另行选用。 */
export function SceneLookGeneration({ projectId, look, actor, disabled, refresh, remake, editImage }: {
  projectId: string; look: CharacterLookRead; actor?: PlanActor; disabled: boolean; refresh: () => void; remake?: boolean
  editImage?: CharacterLookRead['images'][number]
}) {
  const t = useUiText()
  const [choosing, setChoosing] = useState(false)
  const [target, setTarget] = useState<CharacterLookRead>()
  return <>
    <Button disabled={disabled} onClick={() => remake ? setChoosing(true) : setTarget(look)}>{t(editImage ? '局部修改' : remake ? '前往重制' : look.images.length ? '原套补图' : '生成新造型')}</Button>
    {choosing && actor && <SceneLookRemake look={look} actor={actor} disabled={disabled}
      close={() => setChoosing(false)} configure={value => { setChoosing(false); setTarget(value) }} />}
    {target && <ResourceEditorDrawer open drawer kind="character" assetId={look.character_id} projectId={projectId}
      initialLook={target} initialEditImage={editImage} initialRemakeSource={remake ? look : undefined}
      initialTrialActorId={remake && target.id === look.id ? actor?.id : undefined}
      generationContext={(id, count) => <Review id={id} actor={actor} count={count} remake={remake} />}
      onClose={() => { setTarget(undefined); refresh() }} />}
  </>
}

function Review({ id, actor, count, remake }: { remake?: boolean; id?: string | null; actor?: PlanActor; count?: number }) {
  const t = useUiText()
  const [name, setName] = useState('')
  useEffect(() => {
    if (!id) return
    const request = StudioEntitiesService.getEntityApiV1StudioEntitiesEntityTypeEntityIdGet({ entityType: 'actor', entityId: id })
    request.then(({ data }) => setName(data?.name ?? '')).catch(() => setName(''))
    return () => request.cancel()
  }, [id])
  return <Alert type="info" message={<>
    <div>{t('项目默认演员')} · {id ? [name, id].filter(Boolean).join(' · ') : t('未选角')}</div>
    <div>{t(remake ? '本次出镜演员' : '本方案演员')} · {actor ? actor.name + ' · ' + actor.id : t('未选角')}</div>
    <div>{t('请预览提示词后确认生成。每个角度一张，共 {{count}} 张，费用按提供方计费，无法预估金额。结果需另行选用。', { count })}</div>
  </>} />
}
