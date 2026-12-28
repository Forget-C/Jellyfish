import { useEffect, useState } from 'react'
import { Alert, Button, Image } from 'antd'
import { StudioEntitiesService } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { resolveAssetUrl } from '../utils'
import { ASSET_FIELDS } from './AssetFactsFields'
import { ResourceCardMetadata } from './ResourceCardMetadata'
import type { Resource } from './ResourceEditorDrawer'

/** 只在主动查看时重新核权，不把已有演员带入当前表单。 */
export function ActorNameConflict({ id }: { id: string }) {
  const t = useUiText()
  const [visible, setVisible] = useState<string>()
  const [actor, setActor] = useState<Resource & { thumbnail?: string }>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (visible !== id) return
    let current = true
    void StudioEntitiesService.getEntityApiV1StudioEntitiesEntityTypeEntityIdGet({ entityType: 'actor', entityId: id })
      .then(({ data }) => { if (current) setActor(data as Resource) })
      .catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [visible, id])
  return <div className="break-all">
    <Button onClick={() => {
      setActor(undefined)
      setFailed(false)
      setVisible(visible === id ? undefined : id)
    }}>{t(visible === id ? '收起' : '查看同名演员')}</Button>
    {visible === id && (failed ? <Alert type="warning" message={t('无法查看已有演员')} /> : actor?.id === id && <>
      <strong>{actor.name}</strong> · <span>{actor.id}</span>
      <ResourceCardMetadata asset={actor} />
      {actor.origin === 'library' && actor.source_id && <div>{t('资产库')} · {actor.source_id}</div>}
      {actor.thumbnail && <Image width={112} preview={false} src={resolveAssetUrl(actor.thumbnail)} alt={actor.name} />}
      {ASSET_FIELDS.actor.map(({ key, label }) => actor[key] && <div key={key}>{t(label)} · <span>{actor[key]}</span></div>)}
      <div>{actor.supplementary_info}</div>
      <div>{actor.tags?.join(' · ')}</div><div>{actor.visual_style} {actor.style}</div>
    </>)}
  </div>
}
