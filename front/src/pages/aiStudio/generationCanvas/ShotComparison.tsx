import { useState } from 'react'
import { Flex, Input } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasCheckReportRead, CanvasDocument, CanvasRunRead, ShotDesignCard, CanvasSnapshot, ShotSelection } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { ShotContinuity } from './ShotContinuity'
import { HistoricalInput } from './HistoricalInput'
import { CheckReportDetails } from './CheckReportDetails'
import { RunInputReferences } from './RunPreview'
import { buildFileDownloadUrl } from '../assets/utils'

/** 试看身份由用户指定，后台发布只更新标记。每次重新打开都要重新读取原件。 */
export function ShotComparison({ revision, shot, outputs, pick, label, canvas, runs, latest, onChange }: {
  revision?: number
  shot: ShotDesignCard; outputs?: CanvasSnapshot['current_outputs']
  pick: ShotSelection; label: string; canvas: CanvasDocument; runs: CanvasRunRead[]
  latest: boolean; onChange?: (doc: CanvasDocument) => void
}) {
  const t = useUiText()
  const [attempt, setAttempt] = useState(() => crypto.randomUUID())
  const url = buildFileDownloadUrl(pick.file_id) + '?preview=' + attempt
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [reports, setReports] = useState<CanvasCheckReportRead[] | null>()
  const [opened, setOpened] = useState(false)
  const run = runs.find(row => row.id === pick.run_id)
  const basis = run?.nodes.find(node => node.card_id === pick.card_id &&
    node.outputs.some(output => output.file_id === pick.file_id && output.source.position === pick.position))?.basis
  const id = pick.file_id.slice(0, 8)
  const media = { src: url, 'data-preview-file-id': pick.file_id, onError: () => setState('failed'),
    style: { width: '100%', height: 170, objectFit: 'contain' as const } }
  const inspect = async () => {
    try {
      const history = await Promise.all((canvas.cards ?? []).filter(card => card.type === 'review.check')
        .map(card => Canvases.canvasCheckReports({ projectId: canvas.project_id || '', canvasId: canvas.id, cardId: card.id })))
      setReports(history.flatMap(response => response.data ?? []).filter(report =>
        report.content?.file_id === pick.file_id || [report.product, ...report.joint_products ?? []].some(product =>
          product?.file_id === pick.file_id && (!('run_id' in product) ||
            (product.run_id === pick.run_id && product.position === pick.position)))))
    } catch { setReports(null) }
  }
  if (state === 'failed') return <div style={{ flex: 1 }}>
    <span role="status">{t('选片原件读取失败')} · {label} · {id}</span>
    <Button size="small" onClick={() => { setReports(undefined); setAttempt(crypto.randomUUID()); setState('loading') }}>{t('重试原件')}</Button>
  </div>
  return <Flex vertical gap={4} style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
    {pick.modality === 'image'
      ? <img {...media} alt={label} onLoad={() => setState('ready')} />
      : <video {...media} controls playsInline preload="metadata" aria-label={label} onLoadedMetadata={() => setState('ready')} />}
    <small>{t('试看')} · {label} · {id}{latest && ' · ' + t('最新输出')}</small>
    {state === 'ready' && <>
      <Input.TextArea aria-label={t('素材备注') + ' · ' + id} readOnly={!onChange} maxLength={2000}
        placeholder={t('可用部分、保留理由、问题及后期建议')} value={canvas.material_notes?.[pick.file_id] ?? ''}
        onChange={event => {
          const notes = { ...canvas.material_notes }
          if (event.target.value) notes[pick.file_id] = event.target.value
          else delete notes[pick.file_id]
          onChange?.({ ...canvas, material_notes: Object.keys(notes).length ? notes : undefined })
        }} />
      <ShotContinuity revision={revision} shot={shot} outputs={outputs} canvas={canvas} fileId={pick.file_id} onChange={onChange} />
      <details onToggle={event => {
        setOpened(event.currentTarget.open)
        if (event.currentTarget.open) void inspect()
      }}>
        <summary>{t('原输入与依据')}</summary>
        {opened && <>
          {run ? <>
            <small>{run.id} · {basis?.model?.name}</small>
            <p style={{ whiteSpace: 'pre-wrap' }}>{basis?.input?.text}</p>
            <small>{Object.entries(basis?.model?.params ?? {}).map(([key, value]) =>
              key + ' ' + JSON.stringify(value)).join(' · ')}</small>
            {basis?.input && <RunInputReferences input={basis.input} />}
            {basis && onChange && <HistoricalInput canvas={canvas} cardId={pick.card_id} basis={basis} onChange={onChange} />}
          </> : t('外部成果')}
          <h5>{t('已有验收报告')}</h5>
          {reports === null ? t('报告读取失败') : reports === undefined ? t('加载中') :
            !reports.length ? t('暂无匹配报告') : reports.map(report => <div key={report.id} data-report-id={report.id}>
              <small>{report.created_at} · {report.check_card_id}</small>
              <CheckReportDetails report={report} showContext={false} />
            </div>)}
        </>}
      </details>
    </>}
  </Flex>
}
