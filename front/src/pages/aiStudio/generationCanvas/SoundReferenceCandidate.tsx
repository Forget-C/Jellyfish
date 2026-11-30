import { useUiText } from '../../../uiText'
import { useEffect, useRef, useState } from 'react'
import { Alert, Select, Space } from 'antd'
import type { CanvasResolvedOutput, DialogueCard, SoundArrangementCard } from '../../../services/generated'
import { pendingOutputLabel } from './associationSources'
import { sourceKey } from './promptRules'
import { useGraphRules } from './CanvasCatalogContext'
import { MediaPreview } from './MediaContentEditor'
import { DesignMediaReferenceSettings } from './DesignMediaReferenceSettings'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'

type SoundCard = DialogueCard | SoundArrangementCard
const rangeLabel = (start?: number | null, end?: number | null) => (start === null || start === undefined) ? '全片' : `${(start / 1000).toFixed(3)}–${((end || 0) / 1000).toFixed(3)} 秒`

/** 声音参考保留各自用途和区间，处理音轨按输出位置取当前文件。 */
export function SoundReferenceCandidate({ card, item, disabled, connected, onChange }: { card: SoundCard; item: CanvasResolvedOutput; disabled?: boolean; connected: boolean; onChange: (card: SoundCard) => void }) {
  const uiText = useUiText()
  const { cardDefinitions } = useGraphRules()
  const matches = (card.examples || []).filter(value => sourceKey(value.source) === sourceKey(item.source))
  const [selected, setSelected] = useState<string | undefined>(matches[0]?.id)
  const [failed, setFailed] = useState(false)
  const [duration, setDuration] = useState<number>()
  const owner = useRef<HTMLDivElement>(null)
  const example = matches.find(value => value.id === selected)
  const file = example?.file_id || item.file_id
  useEffect(() => { setFailed(false); setDuration(undefined) }, [file])
  const followsOutput = !!item.processing_status && item.modality === 'audio'
  const canAdopt = connected && (followsOutput || item.available !== false && !!item.file_id)
  const current = matches.find(value => followsOutput ? !value.file_id : value.file_id === item.file_id)
  const adopt = (additional = false) => {
    if (disabled || !canAdopt) return
    if (current && !additional) { setSelected(current.id); return }
    const settings = { id: crypto.randomUUID(), source: item.source, purpose: 'positive' as const }
    const next = followsOutput ? { ...settings, file_id: undefined } : { ...settings, file_id: item.file_id! }
    onChange({ ...card, examples: [...(card.examples || []), next] }); setSelected(next.id)
  }
  return <div ref={owner} className="design-media-reference-settings">
    <Select aria-label={uiText("本地参考")} value={example?.id || ''} options={[{ value: '', label: uiText("当前候选素材") }, ...matches.map((value, index) => ({ value: value.id, label: uiText("参考 {{value1}} · {{value2}}", { value1: index + 1, value2: rangeLabel(value.start_ms, value.end_ms) }) }))]} onChange={value => { setSelected(value) }} />
    <div key={file} onErrorCapture={() => setFailed(true)}>{file && <MediaPreview fileId={file} type={item.modality} onDuration={setDuration} />}</div>
    {followsOutput && !item.available && <p role="status">{pendingOutputLabel(item)}</p>}
    {failed && <Alert type="warning" message={uiText("原参考文件不可用，可取消本地参考。")} />}
    {!example && <WorkbenchButton disabled={disabled || !canAdopt} onClick={() => adopt()}>{uiText("设为本地参考")}</WorkbenchButton>}
    {example && <>
      <DesignMediaReferenceSettings key={example.id} example={example} fields={cardDefinitions[card.type!].fields} disabled={disabled} duration={duration} onChange={patch => onChange({ ...card, examples: card.examples?.map(value => value.id === example.id ? { ...value, ...patch } : value) })} />
      <Space wrap>
        <WorkbenchButton variant="quiet" disabled={!file || failed || (example.start_ms === null || example.start_ms === undefined)} onClick={() => { const media = owner.current?.querySelector<HTMLMediaElement>('audio, video'); if (media) { media.currentTime = (example.start_ms || 0) / 1000; void media.play().catch(() => {}) } }}>{uiText("从起点播放")}</WorkbenchButton>
        <WorkbenchButton variant="quiet" disabled={disabled || !canAdopt} onClick={() => adopt(true)}>{uiText("新增一份参考")}</WorkbenchButton>
        <WorkbenchButton variant="quiet" disabled={disabled} onClick={() => { onChange({ ...card, examples: card.examples?.filter(value => value.id !== example.id) }); setSelected('') }}>{uiText("取消本地参考")}</WorkbenchButton>
      </Space>
    </>}
  </div>
}
