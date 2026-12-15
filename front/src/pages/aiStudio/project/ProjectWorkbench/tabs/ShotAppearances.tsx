import { Button, Modal, Radio, Space } from 'antd'
import { useState } from 'react'
import type { AdoptedObject, CandidateRevision, DraftRead, SceneRun } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

const story = (object: AdoptedObject) => object.story_id || object.id

export function ShotAppearances({ draft, run, index, downstream, disabled, onRevise }: {
  draft: DraftRead
  run: SceneRun
  index: number
  downstream: string[]
  disabled: boolean
  onRevise: (change: Omit<CandidateRevision, 'revision' | 'task_id'>) => void
}) {
  const uiText = useUiText()
  const [choice, setChoice] = useState<{ source: string; target?: string }>()
  const shot = run.shot_participation?.[index]
  const members = run.context?.objects ?? []
  if (!shot) return null
  const available = members.filter(item => !shot.object_ids.includes(item.id))
  const current = members.filter(item => shot.object_ids.includes(item.id) &&
    available.some(other => story(other) === story(item) && other.kind === item.kind))
  if (!current.length) return null
  const label = (item: AdoptedObject) => draft.appearances?.[story(item)]?.[item.appearance_id || 'default']?.name || uiText("默认形象")
  const source = current.find(item => item.id === choice?.source)
  const segments = shot.segments.filter(part => source && part.object_ids.includes(source.id))
  return <div>
    <Space wrap>
      <span>{uiText("镜头形象")}</span>
      {current.map(item => <Button key={item.id} size="small" disabled={disabled}
        onClick={() => setChoice({ source: item.id })}>
        {draft.story_names?.[story(item)] || item.name} · {label(item)}
      </Button>)}
    </Space>
    {source && <Modal open title={uiText("纠正镜头形象")} okText={uiText("保存形象修正")}
      okButtonProps={{ disabled: disabled || !choice?.target }} onCancel={() => setChoice(undefined)}
      onOk={() => {
        onRevise({ action: 'appearance', number: index + 1, shot_id: shot.shot_id,
          source_object_id: source.id, target_object_id: choice?.target })
        setChoice(undefined)
      }}>
      <p>{uiText("镜头 {{index}}", { index: index + 1 })} · {uiText("{{count}} 个制作片段", { count: segments.length })}</p>
      {!!downstream.length && <p>{uiText("末态变化时须重新核对")} · {downstream.join('、')}</p>}
      <p>{source.name} · {label(source)}</p>
      <Radio.Group value={choice?.target} onChange={event => setChoice({ source: source.id, target: event.target.value })}>
        <Space direction="vertical">
          {available.filter(item => story(item) === story(source) && item.kind === source.kind).map(item =>
            <Radio key={item.id} value={item.id}>
              <strong>{label(item)}</strong> · {item.name} · {item.image_file_id ? uiText("已绑定参考图") : uiText("纯文字")}
              {item.description && <div>{item.description}</div>}
            </Radio>)}
        </Space>
      </Radio.Group>
      <p>{uiText("仅替换本镜头的形象和对应参考图。已生成的结果保持原样，如需采用新形象，请重新生成对应片段。")}</p>
    </Modal>}
  </div>
}
