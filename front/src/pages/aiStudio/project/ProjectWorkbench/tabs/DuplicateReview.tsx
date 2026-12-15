import { Button, Image, Input, Modal, Radio, Space } from 'antd'
import { useState } from 'react'
import type { CrossSceneItem, DraftRead, DuplicateChoice, OrganizationEntry } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { buildFileDownloadUrl } from '../../../assets/utils'
import { useStoryboardImpact } from '../../../directing/useStoryboardImpact'

export function DuplicateReview({ entry, reportId, items, draft, close, disabled, save }: {
  entry: OrganizationEntry; reportId: string; items: CrossSceneItem[]; draft: DraftRead
  close: () => void; disabled: boolean; save: (body: DuplicateChoice) => void
}) {
  const uiText = useUiText()
  const impact = useStoryboardImpact(draft)
  const detail = !!entry.detail_of
  const owner = entry.detail_of ?? entry.duplicate_of!
  const pair = [owner, entry.id].map(key => items.find(item => item.candidate.id === key))
  const [baseline] = useState({ revision: draft.revision, reportId })
  const { revision } = baseline
  const [primary, keep] = useState(owner)
  const [description, edit] = useState(() => {
    const target = pair[0]?.candidate.description ?? ''
    const part = pair[1]?.candidate
    return detail && part ? [target, [part.name, part.description].filter(Boolean).join(' · ')].filter(Boolean).join('；') : target
  })
  const [reference, select] = useState(detail ? (pair[0]?.image_file_id ? owner : undefined) : pair.find(item => item?.image_file_id)?.candidate.id)
  const [action, setAction] = useState<DuplicateChoice['action']>('combine')
  const [appearance, setAppearance] = useState('')
  const changed = baseline.reportId !== reportId || revision !== draft.revision || pair.some(item => !item || item.read_only)
  const apply = async () => {
    if (action !== 'independent' && !await impact([entry.scene])) return
    save({ revision, report_id: reportId, member: entry.id, primary, action, description, reference, appearance,
      expected_impact: draft.object_impact ?? {} })
  }
  return <Modal open title={uiText(detail ? "核对收回到描述" : "核对重复对象")} onCancel={close} onOk={apply} width={660}
    okText={uiText(action === 'combine' ? "确认整合" : "保存修改")}
    okButtonProps={{ disabled: changed || disabled || (detail && action === 'combine' && (!description.trim() || description.length > 2000)) || (action === 'appearance' && !appearance.trim()) }}
    styles={{ body: { maxHeight: '63dvh', overflowY: 'auto' } }}>
    {detail && <p>{uiText("收回后不再单列该对象，保留原文出处，解除该项参考图关联，项目资源保留。")}</p>}
    <Radio.Group value={action} onChange={event => setAction(event.target.value)}>
      <Radio value="combine">{uiText(detail ? "收回到描述" : "整合对象")}</Radio>
      <Radio value="independent">{uiText("保持独立")}</Radio>
      {!detail && <Radio value="appearance">{uiText("区分形象")}</Radio>}
    </Radio.Group>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 230px), 1fr))', gap: 12, marginBlock: 16 }}>
      {pair.map((item, index) => item && <Space key={item.candidate.id} direction="vertical" style={{ overflowWrap: 'anywhere' }}>
        <strong>{item.candidate.name}</strong><span>{item.candidate.excerpt}</span><span>{item.candidate.description}</span>
        {!detail && action !== 'independent' && <Radio checked={primary === item.candidate.id}
          disabled={!item.adopted && pair.some(other => other?.adopted)} onChange={() => keep(item.candidate.id)}>
          {uiText("保留第 {{index}} 个对象", { index: index + 1 })}
        </Radio>}
        {!detail && action === 'combine' && <Button size="small" onClick={() => edit(item.candidate.description)}>{uiText("沿用描述")}</Button>}
        {item.image_file_id && <Image width={76} src={buildFileDownloadUrl(item.image_file_id)} alt={item.candidate.name} />}
        {!detail && action === 'combine' && item.image_file_id && <Radio checked={reference === item.candidate.id}
          onChange={() => select(item.candidate.id)}>{uiText("使用第 {{index}} 张参考图", { index: index + 1 })}</Radio>}
      </Space>)}
    </div>
    {action === 'combine' && <>
      {!detail && <Radio checked={!reference} onChange={() => select(undefined)}>{uiText("仅用文字")}</Radio>}
      <Input.TextArea aria-label={uiText("整合后描述")} value={description} onChange={event => edit(event.target.value)} maxLength={2000} />
    </>}
    {action === 'appearance' && <Input placeholder={uiText("新形象名称")} value={appearance} onChange={event => setAppearance(event.target.value)} maxLength={64} />}
    {changed && <p role="status">{uiText("请重新核对重复对象")}</p>}
  </Modal>
}
