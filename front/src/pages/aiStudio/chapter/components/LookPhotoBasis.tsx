import { useEffect, useState } from 'react'
import { Button, Image, Modal, Space, Spin } from 'antd'
import { StudioCharacterLooksService, type CharacterLookRead, type FixedLookPhoto } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { LookReferences } from '../../assets/components/LookReferences'
import { LookSource } from '../../assets/components/LookSource'
import { ResourceDetails } from '../../assets/components/ResourceDetails'
import { buildFileDownloadUrl } from '../../assets/utils'
import { TaskResultDialog } from '../../components/TaskResultDialog'

/** 正式选图独立于编辑中的选择。只从同一成员和原件追溯获准读取的任务。 */
export function LookPhotoBasis({ photo, projectId, place, close }: {
  photo: FixedLookPhoto; projectId: string; place: string; close: () => void
}) {
  const t = useUiText()
  const [looks, setLooks] = useState<CharacterLookRead[]>()
  const [taskOpen, setTaskOpen] = useState(false)
  const { character_id: characterId, look_id: lookId, file_id: fileId } = photo
  useEffect(() => {
    let active = true
    void StudioCharacterLooksService.listCharacterLooks({ characterId, includePending: true }).then(({ data }) => {
      if (active) setLooks(data?.filter(row => row.character_id === characterId) ?? [])
    }).catch(() => { if (active) setLooks([]) })
    return () => { active = false }
  }, [characterId])
  const look = looks?.find(row => row.id === lookId)
  const image = look?.images.find(row => row.id === photo.look_image_id && row.file_id === fileId)
  const task = image?.source === 'adopted'
    ? looks?.flatMap(row => row.tasks ?? []).find(row => row.archived_file_id === fileId)
    : image?.source === 'generation' ? look?.tasks?.find(row => row.generation?.file_id === fileId) : undefined
  const generation = task?.generation
  return <Modal open centered title={t('选图依据') + ' · ' + place} onCancel={close}
    modalRender={node => <div onKeyDown={event => {
      // 入场动画中焦点可能还在上一级。Escape 只退一层，避免退出拍摄准备。
      if (event.key !== 'Escape' || event.nativeEvent.isComposing ||
        !(event.target instanceof Element && event.target.closest('.ant-modal-wrap'))) return
      event.stopPropagation()
      if (taskOpen) setTaskOpen(false)
      else if (event.currentTarget.contains(event.target)) close()
    }}>{node}</div>}
    styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
    footer={<Button onClick={close}>{t('返回选图')}</Button>}>
    <div className="break-all">{photo.purpose} · {t('参考顺序')} {photo.order}</div>
    {!looks ? <Spin /> : !look || !image ? <p>{t('来源已不可用')}</p> :
      <Space direction="vertical" className="w-full break-all">
        <Space wrap>
          <Image width={100} src={buildFileDownloadUrl(fileId)} alt={t('当时选图')} />
          {look.name}
          <ResourceDetails kind="character" id={characterId} label={t('当前角色')} />
          {image.actual_actor && <ResourceDetails kind="actor" id={image.actual_actor.id}
            label={t('演员')} performer={image.actual_actor.name} />}
        </Space>
        {look.derived_from && <LookSource projectId={projectId} origin={look.derived_from} images={[image]} />}
        {generation && task && <>
          <Button onClick={() => setTaskOpen(true)}>{t('生成参数与提示词')}</Button>
          <LookReferences value={generation.references} historicalNames={generation.reference_names} />
          {taskOpen && <TaskResultDialog taskId={task.task_id} onClose={() => setTaskOpen(false)} />}
        </>}
        {!!look.references?.length && <div>
          <strong>{t('当前套别参考')}</strong>
          <LookReferences value={look.references} />
        </div>}
      </Space>}
  </Modal>
}
