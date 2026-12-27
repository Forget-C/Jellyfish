import { useState } from 'react'
import { Button, Image, Modal, Space, Tag } from 'antd'
import type { AssetPromptReference } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'
import { ResourceReferencePage, angleLabels } from './ResourceReferencePage'
import { ResourceDetails } from './ResourceDetails'
import './assetGeneration.css'

const labels = { subject: '参考主体', costume: '参考服装', prop: '参考道具' }
const submittedRoles = {
  identity: '身份参考', design: '造型参考', costume: '参考服装', prop: '参考道具', layout: '构图参考', style: '风格参考',
}
type Purpose = keyof typeof labels

/** 选择只应用到套别草稿，正式保存前允许继续核对或取消。 */
export function LookReferences({ projectId, value = [], onChange, disabled, historicalNames, located }: {
  located?: AssetPromptReference
  historicalNames?: Record<string, string>
  projectId?: string
  value?: AssetPromptReference[]
  onChange?: (references: AssetPromptReference[]) => void
  disabled?: boolean
}) {
  const t = useUiText()
  const [purpose, setPurpose] = useState<Purpose>()
  return <>
    {onChange && <Space wrap>{(Object.keys(labels) as Purpose[]).map(key =>
      <Button key={key} disabled={disabled} onClick={() => setPurpose(key)}>{t(labels[key])}</Button>
    )}</Space>}
    {value.map((ref, i) => {
      const source = `${ref.source_kind}:${ref.source_id}`
      const label = t(historicalNames || ref === located ? submittedRoles[ref.role] : labels[ref.role === 'prop' || ref.role === 'costume' ? ref.role : 'subject'])
      const caption = label + ' · ' + t(angleLabels[ref.view_angle ?? ''] ?? '图片') +
        (ref.source_image_id ? ' #' + ref.source_image_id : '')
      return <div key={ref.file_id + ':' + ref.role} className="mt-2 flex items-center gap-2">
        <Image width={64} preview={{ actionsRender: actions => <><span className="actor-zoom-caption">{caption}</span>{actions}</> }} src={buildFileDownloadUrl(ref.file_id)} alt={label + ' #' + (ref.source_image_id ?? i + 1)} />
        <div className="min-w-0 break-all">
          {ref === located && <Tag color="blue">{t('文件定位')}</Tag>}
          {caption}
          {ref.source_kind && ref.source_id && <div>
            <ResourceDetails key={source} kind={ref.source_kind} id={ref.source_id} historicalName={historicalNames?.[source]}
              label={t(({ actor: '演员', character: '角色', costume: '服装', prop: '道具', scene: '场所' })[ref.source_kind])} />
          </div>}
        </div>
        {onChange && <Button disabled={disabled}
          aria-label={t('移除参考：{{referenceName}}', { referenceName: label + ' #' + (ref.source_image_id ?? i + 1) })}
          onClick={() => onChange(value.filter((_, index) => index !== i))}>{t('移除')}</Button>}
      </div>
    })}
    {purpose && onChange && <Modal open centered width={760} className="asset-generation-dialog"
      maskClosable={false} title={t(labels[purpose])} footer={null} onCancel={() => setPurpose(undefined)}>
      <ResourceReferencePage explicitPictures generationAngles={[]} kind="character" purpose={purpose}
        projectId={projectId} value={value} returnLabel={t('返回编辑')}
        onApply={next => { onChange(next); setPurpose(undefined) }} onCancel={() => setPurpose(undefined)} />
    </Modal>}
  </>
}
