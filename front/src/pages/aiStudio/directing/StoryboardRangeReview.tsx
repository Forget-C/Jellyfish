import { Alert, InputNumber, Modal, Space } from 'antd'
import { useState } from 'react'
import type { DraftScene, SourceSpan } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { sameSpan, sourceSlice } from './sourceSelection'

export type RangeEdit = { index: number; action: 'split' | 'merge' | 'remove' | 'range' | 'append'; selection?: SourceSpan }

export function invalidDivision(scenes: DraftScene[], chars: string[]) {
  if (!scenes.length) return '请至少划分一个场次'
  for (const [index, scene] of scenes.entries()) {
    const { start, end } = scene.span
    if (!scene.title.trim()) return '请填写全部场次名称'
    if (start < 0 || end > chars.length || end <= start) return '请选择有效原文范围'
    if (!chars.slice(start, end).join('').trim()) return '场次范围内须有正文'
    if (index && scenes[index - 1].span.end > start) return '选区与已有场次重叠'
  }
}

/** 字序从 1 开始，提交时转回同版 Unicode 字符的左闭右开区间。 */
export function StoryboardRangeReview({ scenes, raw, edit, onCancel, onApply, readOnly }: {
  readOnly: boolean
  scenes: DraftScene[]
  raw: string
  edit: RangeEdit
  onCancel: () => void
  onApply: (values: DraftScene[]) => void
}) {
  const uiText = useUiText()
  const { index, action, selection } = edit
  const scene = scenes[index]
  const next = scenes[index + 1]
  const { start, end } = scene.span
  const [first, setFirst] = useState<number | null>((selection?.start ?? start) + 1)
  const [last, setLast] = useState<number | null>(selection?.end ?? end)
  const [cut, setCut] = useState<number | null>((selection?.start ?? Math.floor((start + end) / 2)) + 1)
  const [id] = useState(() => crypto.randomUUID())
  const title = { range: '调整范围', append: '并入场次', split: '拆分场次', merge: '与后场合并', remove: '移除场次' }[action]
  let error = ''
  const values = [...scenes]
  const replace = (span: SourceSpan) => { values[index] = { ...scene, span } }
  if (action === 'remove') values.splice(index, 1)
  if (action === 'merge') {
    if (next?.span.start !== end) error = uiText("两场之间仍有未选原文，不能合并")
    else { replace({ start, end: next.span.end }); values.splice(index + 1, 1) }
  }
  if (action === 'append' && selection) {
    replace({ start: Math.min(start, selection.start), end: Math.max(end, selection.end) })
  }
  if (action === 'range') {
    const span = { start: (first ?? 0) - 1, end: last ?? 0 }
    if (sameSpan(span, scene.span)) error = uiText("请调整起止字序")
    replace(span)
  }
  if (action === 'split') {
    const at = (cut ?? 0) - 1
    if (at <= start || at >= end) error = uiText("拆分点须在场次内部")
    else {
      replace({ start, end: at })
      values.splice(index + 1, 0, { id, title: uiText("场次 {{n}}", { n: scenes.length + 1 }), span: { start: at, end }, selected: scene.selected, predecessor_id: scene.id })
    }
  }
  // 拆分与合并后，后场只跟随保留原前场结尾的场次。删除时不跨段重连。
  if (!error && (action === 'merge' || action === 'remove' || action === 'split')) {
    values.forEach((item, i) => {
      if (item.id === id || !item.predecessor_id) return
      let previous = item.predecessor_id
      if (previous === scene.id) previous = action === 'split' ? id : ''
      else if (action === 'merge' && previous === next.id) previous = scene.id
      if (previous !== item.predecessor_id) values[i] = {
        ...item, predecessor_id: previous || null, continuity_text: null, continuity_source: null, continuity_reason: null,
      }
    })
  }
  const invalid = values.length && invalidDivision(values, Array.from(raw))
  if (!error && invalid) error = uiText(invalid)
  const preview = (items: DraftScene[]) => items.map(item => <p key={item.id}>
    <strong>{item.title} · {item.span.start + 1}–{item.span.end}</strong> {sourceSlice(raw, item.span)}
  </p>)
  return <Modal open title={uiText(title)} onCancel={onCancel} cancelText={uiText("取消操作")}
    okText={uiText("确认应用")} okButtonProps={{ disabled: readOnly || !!error }} onOk={() => onApply(values)}>
    {action === 'range' && <Space wrap>
      <label>{uiText("起始字序")} <InputNumber disabled={readOnly} precision={0} value={first} onChange={setFirst} /></label>
      <label>{uiText("结束字序")} <InputNumber disabled={readOnly} precision={0} value={last} onChange={setLast} /></label>
    </Space>}
    {action === 'split' && <label>{uiText("后场起始字序")} <InputNumber disabled={readOnly} precision={0} value={cut} onChange={setCut} /></label>}
    <div className="storyboard-range-preview">
      <h4>{uiText("原范围")}</h4>
      {preview(scenes.slice(index, index + (action === 'merge' ? 2 : 1)))}
      {error ? <Alert type="warning" message={error} /> : <>
        <h4>{uiText("调整后")}</h4>
        {action === 'remove' ? uiText("本场移除，原文仍保留。") : preview(values.slice(index, index + (action === 'split' ? 2 : 1)))}
        <p>{uiText("范围变化的场次需要重新核对生成依据，关联后场需重新确认承接。")}</p>
      </>}
    </div>
  </Modal>
}
