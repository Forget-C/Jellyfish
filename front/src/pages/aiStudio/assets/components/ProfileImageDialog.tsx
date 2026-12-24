import { useState } from 'react'
import { Alert, Button, Image, Modal, Radio, Space } from 'antd'
import { StudioEntitiesService, type AssetPromptReference, type AssetViewAngle, type ProfileImageChoice } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'
import { views } from './AssetDetailPanels'
import { ResourceReferencePage, angleLabels } from './ResourceReferencePage'
import { LookReferences } from './LookReferences'

export type ProfileSelection = { source: ProfileImageChoice['source']; name: string; angle: AssetViewAngle }

/** 放大、切换参考和核对角度都不写档案，确认后再刷新角色图片。 */
export function ProfileImageDialog({ characterId, characterName, projectId, initial, references, onClose, onSaved, saving, setSaving }: {
  characterId: string
  characterName: string
  projectId?: string
  initial?: ProfileSelection
  references: AssetPromptReference[]
  onClose: () => void
  onSaved: () => Promise<void>
  saving: boolean
  setSaving: (value: boolean) => void
}) {
  const t = useUiText()
  const [choice, setChoice] = useState(initial)
  const [error, setError] = useState('')
  const choose = (source: AssetPromptReference) => {
    setError('')
    setChoice({ source, name: t('参考主体'), angle: source.view_angle ?? 'FRONT' })
  }
  const save = async () => {
    if (!choice || saving) return
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioEntitiesService.chooseCharacterProfileImage({
        entityId: characterId, requestBody: { source: choice.source, view_angle: choice.angle },
      })
      if (!data) throw new Error(t('结果不明，请用原请求重试'))
      await onSaved()
      onClose()
    } catch (e) {
      setError(apiErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }
  const saved = references.filter(ref => !['costume', 'prop'].includes(ref.role))
  if (!choice) return <Modal open centered width={760} className="asset-generation-dialog"
    title={t('从参考图补选')} maskClosable={false} footer={null} onCancel={onClose}>
    {error && <Alert type="error" message={error} />}
    {!!saved.length && <Space wrap className="max-h-28 overflow-auto">
      {saved.map((ref, index) => <Button key={index} className="h-auto" onClick={() => choose(ref)}>
        <img width={44} src={buildFileDownloadUrl(ref.file_id)} alt="" />
        {t('长期参考')} #{ref.source_image_id ?? index + 1}
      </Button>)}
    </Space>}
    <ResourceReferencePage explicitPictures generationAngles={[]} kind="character" purpose="subject"
      projectId={projectId} value={[]} returnLabel={t('取消补选')} onCancel={onClose}
      onApply={items => items.length === 1 ? choose(items[0]) : setError(t('请只选择一张参考图'))} />
  </Modal>
  const source = choice.source
  return <Modal open title={<span className="break-all">{characterName} · {t('补入档案照')}</span>}
    onCancel={() => { if (!saving) onClose() }} closable={!saving} keyboard={!saving} maskClosable={false}
    styles={{ body: { maxHeight: '55dvh', overflowY: 'auto' } }}
    footer={<Space wrap>
      <Button disabled={saving} onClick={onClose}>{t('取消补选')}</Button>
      <Button type="primary" loading={saving} onClick={save}>{t('确认补入档案')}</Button>
    </Space>}>
    {error && <Alert type="error" message={error} />}
    {'look_id' in source ? <Space className="break-all">
      <Image width={112} src={buildFileDownloadUrl(source.file_id)} alt={choice.name} />
      {t('定妆照')} · {choice.name}
    </Space> : <>
      <LookReferences value={[source]} />
      <p>{t('将独立复制所选图片，来源后续换图不会影响档案。')}</p>
    </>}
    <fieldset className="mt-3">
      <legend>{t('档案照视角')}</legend>
      <Radio.Group value={choice.angle} disabled={saving} onChange={e => setChoice({ ...choice, angle: e.target.value })}>
        {views.map(([value, label]) => <Radio key={value} value={value}>{t(label)}</Radio>)}
        {!views.some(([v]) => v === choice.angle) && <Radio value={choice.angle}>{t(angleLabels[choice.angle])}</Radio>}
      </Radio.Group>
    </fieldset>
  </Modal>
}
