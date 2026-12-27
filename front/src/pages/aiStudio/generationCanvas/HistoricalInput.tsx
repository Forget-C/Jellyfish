import { useState } from 'react'
import { Checkbox, Flex } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasDocument, CanvasNodeRead, CanvasResolvedOutput, ImageModelCard, VideoModelCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'

// 位置不保证文件、正文或顺序相同。历史引用只允许沿用仍解析为原输入的绑定。
function sources(items: CanvasResolvedOutput[] = []) {
  return items.map(({ source, file_id, text, available }) =>
    [source.canvas_id, source.card_id, source.port_id, source.position, source.object_id, file_id, text, available !== false])
}

function bindings(card: ImageModelCard | VideoModelCard) {
  return card.input_bindings?.map(({ id, source, input_port, subject_name }) =>
    [id, source.canvas_id, source.card_id, source.port_id, source.position, source.object_id, input_port, subject_name]) ?? []
}

export function HistoricalInput({ canvas, cardId, basis, onChange }: {
  canvas: CanvasDocument; cardId: string; basis: CanvasNodeRead['basis']; onChange: (doc: CanvasDocument) => void
}) {
  const t = useUiText()
  const [mode, setMode] = useState<'copy' | 'retry'>()
  const [fields, setFields] = useState<string[]>([])
  const [warning, setWarning] = useState('')
  const [loading, setLoading] = useState(false)
  const card = canvas.cards?.find(item => item.id === cardId)
  const original: ImageModelCard | VideoModelCard = basis.card
  if (!card || !original || original.id !== cardId || original.type !== card.type ||
    !['model.image', 'model.video'].includes(card.type ?? '') || !('prompt' in card)) {
    return <p>{t('原生成卡已删除或不匹配，无法还原')}</p>
  }
  const retry = mode === 'retry'
  const open = async (action: 'copy' | 'retry') => {
    setMode(action)
    setFields(action === 'retry' ? ['prompt', 'model', 'config'] : [])
    setWarning('')
    setLoading(true)
    try {
      const { data } = await Canvases.canvasCompile({ canvasId: canvas.id, cardId, projectId: canvas.project_id ?? '' })
      if (!data || !basis.input || JSON.stringify(bindings(original)) !== JSON.stringify(bindings(card as ImageModelCard)) ||
        JSON.stringify(sources(data.used)) !== JSON.stringify(sources(basis.input.used)) ||
        JSON.stringify(sources(data.media)) !== JSON.stringify(sources(basis.input.media)) ||
        ('video_intent' in card && card.video_intent !== basis.card.video_intent)) {
        setWarning(t('原参考、用途或顺序无法还原，请先在生成卡修复并重新核对。'))
      }
    } catch {
      setWarning(t('无法核对原参考，请检查权限与来源后重试。'))
    } finally { setLoading(false) }
  }
  const options = [
    { value: 'prompt', label: t('正文'), disabled: !!warning || !original.prompt },
    { value: 'model', label: t('模型'), disabled: !basis.model?.id },
    { value: 'config', label: t('参数'), disabled: !basis.model?.params },
  ]
  const apply = () => {
    const next = { ...card,
      ...(fields.includes('prompt') && { prompt: original.prompt, prompt_basis: original.prompt_basis }),
      ...(fields.includes('model') && { model_id: basis.model.id }),
      ...(fields.includes('config') && { config: basis.model.params }),
    }
    onChange({ ...canvas, cards: canvas.cards?.map(item => item === card ? next : item) })
    setMode(undefined)
  }
  return <Flex wrap gap={4}>
    <Button size="small" disabled={loading} onClick={() => void open('copy')}>{t('复制原输入')}</Button>
    <Button size="small" disabled={loading} onClick={() => void open('retry')}>{t('按此结果再生成')}</Button>
    <WorkbenchModal open={!!mode} title={retry ? t('按此结果再生成') : t('复制原输入')} width={560}
      onCancel={() => setMode(undefined)} cancelText={t('取消')} okText={t('确认覆盖')} onOk={apply}
      okButtonProps={{ disabled: loading || !fields.length || options.some(option => option.disabled && fields.includes(option.value)) }}>
      <p>{t('只覆盖下列勾选项，保留当前参考和选片。')} · {cardId}</p>
      <Checkbox.Group disabled={retry || loading} value={fields} options={options} onChange={retry ? undefined : setFields} />
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{basis.input?.text}</p>
      <p style={{ overflowWrap: 'anywhere' }}>{basis.model?.name} · {JSON.stringify(basis.model?.params)}</p>
      {warning && <p role="alert">{warning}</p>}
      {(!basis.model?.id || !basis.model?.params || !original.prompt) && <p>{t('历史输入不完整，请手动补齐。')}</p>}
      <p>{t('确认只更新生成卡。请在原卡重新预检，核对模型、参数和参考，修复不可用项后重新授权。不保证重现。')}</p>
    </WorkbenchModal>
  </Flex>
}
