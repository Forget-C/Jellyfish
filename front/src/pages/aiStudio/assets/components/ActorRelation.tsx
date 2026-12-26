import { Alert, Button, Image, Modal, Spin, Tag } from 'antd'
import { useEffect, useState } from 'react'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { useUiText } from '../../../../uiText'
import { resolveAssetUrl } from '../utils'
import { ASSET_FIELDS } from './AssetFactsFields'
import type { Resource } from './ResourceEditorDrawer'

/** 每次回查重新核权，只读展示正式资料，保留当前编辑器及草稿。 */
export function ActorRelation({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const t = useUiText()
  const [actor, setActor] = useState<(Resource & { thumbnail?: string }) | null>()
  useEffect(() => {
    let active = true
    void StudioEntitiesApi.get('actor', id).then(({ data }) => {
      if (active) setActor(data?.id === id ? data as Resource : null)
    }).catch(() => { if (active) setActor(null) })
    return () => { active = false }
  }, [id])
  const cover = resolveAssetUrl(actor?.thumbnail)
  return <Modal open title={title} onCancel={onClose} footer={<Button aria-label={t('返回')} onClick={onClose}>{t('返回')}</Button>}
    styles={{ body: { maxHeight: '55dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}>
    {actor === undefined ? <Spin /> : !actor ? <Alert type="info" message={t('暂时无法查看该演员。')} /> : <>
      <Tag>{actor.project_id ? t('项目资源') : t('资产库')}</Tag>
      <strong>{actor.name}</strong>
      {cover && <div><Image src={cover} width={120} alt={actor.name} /></div>}
      <dl>
        {ASSET_FIELDS.actor.map(({ key, label }) => actor[key] && <div key={key}>
          <dt>{t(label)}</dt><dd>{actor[key]}</dd>
        </div>)}
        {actor.supplementary_info && <><dt>{t('补充信息')}</dt><dd>{actor.supplementary_info}</dd></>}
      </dl>
    </>}
  </Modal>
}
