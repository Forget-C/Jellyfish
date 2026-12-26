import { useState } from 'react'
import { Button, Image, Space } from 'antd'
import { StudioCharacterLooksService, type CharacterLookRead, type LookOrigin } from '../../../../services/generated'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'

/** 历史出处只作说明。展开时按角色、套、成员及文件重查当前可访问的原图。 */
export function LookSource({ origin, projectId, images }: {
  origin: LookOrigin
  projectId?: string
  images: CharacterLookRead['images']
}) {
  const t = useUiText()
  const [source, setSource] = useState<{ name: string; look: CharacterLookRead }>()
  const [loading, setLoading] = useState(false)
  const [missing, setMissing] = useState(false)
  const show = async () => {
    if (source) {
      setSource(undefined)
      return
    }
    setLoading(true)
    setMissing(false)
    try {
      const { data: role } = await StudioEntitiesApi.get('character', origin.character_id)
      if (projectId && role?.project_id === projectId && role.id === origin.character_id) {
        const { data } = await StudioCharacterLooksService.listCharacterLooks({ characterId: role.id })
        const look = data?.find(item => item.id === origin.look_id && item.character_id === role.id)
        if (look) {
          setSource({ name: role.name, look })
          return
        }
      }
      setMissing(true)
    } catch {
      setMissing(true)
    } finally {
      setLoading(false)
    }
  }
  return <div className="break-all">
    <span>{t('衍生自')} · {origin.character_name} · {origin.look_name}</span>
    {projectId && <Button type="link" loading={loading} onClick={show}>{t(source ? '收起明细' : '查看来源')}</Button>}
    {missing && <span>{t('来源已不可用')}</span>}
    {source && projectId && <div>
      <strong>{source.name} · {source.look.name}</strong>
      <Space wrap>
        {images.map(image => {
          const id = origin.source_images[image.id]
          if (!id) return null
          const original = source.look.images.find(row => row.id === id && row.file_id === image.file_id)
          if (!original) return <span key={id}>{t('来源已不可用')}</span>
          const params = new URLSearchParams({ look: origin.look_id, member: id, file: image.file_id })
          return <div key={id}>
            <Image width={72} alt={t('来源图片 {{id}}', { id })} src={buildFileDownloadUrl(image.file_id)} />
            <a target="_blank" rel="noreferrer"
              href={`/projects/${encodeURIComponent(projectId)}/roles/${encodeURIComponent(origin.character_id)}/edit?${params}`}>
              {t('定位原套')}
            </a>
          </div>
        })}
      </Space>
    </div>}
  </div>
}
