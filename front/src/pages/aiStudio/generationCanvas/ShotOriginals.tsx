import { useState } from 'react'
import { Checkbox, Flex } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { StudioGenerationCanvasesService as Canvases, StudioFilesService as Files, type CanvasDocument } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { arrangedPositions, officialPositions, positionLabels, positionText } from './ShotPositions'
import { presentationShots } from './shotPresentation'

function originals(canvas: CanvasDocument, t: ReturnType<typeof useUiText>) {
  return presentationShots(canvas).flatMap((shot, index) => {
    const shotId = canvas.storyboard?.shots.find(row => row.card_id === shot.id)?.shot_id ?? shot.shot_id ?? shot.id
    const scene = canvas.storyboard?.scenes?.find(row => row.shot_ids.includes(shotId))
    const number = String(index + 1).padStart(3, '0')
    const official = officialPositions(shot)
    const other = arrangedPositions(shot).filter(item => !official.some(row => row.position_id === item.position_id))
    return [...official, ...other].map((item, i) => {
      const formal = i < official.length
      const fileId = item.selection?.file_id
      const purpose = t(positionLabels[item.purpose])
      const key = JSON.stringify([shot.id, item.position_id, fileId])
      const label = [number, shot.name || shot.id, t(formal ? '正式' : '备选'), positionText(t, item)].join(' · ')
      const stem = [number, purpose, String(i + 1).padStart(3, '0'), formal ? 'main' : 'alt', fileId?.slice(0, 8)].join('-')
      return { key, scene, shot, item, purpose, label, stem, formal, fileId }
    })
  })
}

type Entry = ReturnType<typeof originals>[number]
type Reviewed = Entry & { filename?: string }

/** 核对只查元数据。领取单件时由画布导出再次校验范围、文件身份和原件字节。 */
export function ShotOriginals({ canvas, projectId }: { canvas: CanvasDocument; projectId: string }) {
  const t = useUiText()
  const rows = originals(canvas, t)
  const [selected, setSelected] = useState(() => new Set(rows.filter(row => row.formal).map(row => row.key)))
  const [review, setReview] = useState<Reviewed[]>()
  const [busy, setBusy] = useState<string>()
  const chosen = rows.filter(row => selected.has(row.key))
  const group = (label: string, items: Entry[]) => {
    const count = items.filter(row => selected.has(row.key)).length
    return <Checkbox checked={count === items.length} indeterminate={!!count && count < items.length} disabled={!!busy}
      onChange={event => {
        const next = new Set(selected)
        for (const row of items) {
          if (event.target.checked) next.add(row.key)
          else next.delete(row.key)
        }
        setSelected(next)
      }}>{label}</Checkbox>
  }
  const prepare = async () => {
    setBusy('review')
    const available = new Set<string>()
    for (const fileId of new Set(chosen.map(row => row.fileId))) {
      if (!fileId) continue
      try {
        const { data } = await Files.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
        if (data && !data.deleted && !data.deletion_status) {
          available.add(fileId)
        }
      } catch { /* 无法核实的原件按缺项展示，不替换为其他结果。 */ }
    }
    setReview(chosen.map(row => ({ ...row, filename: row.fileId && available.has(row.fileId)
      ? row.stem : undefined })))
    setBusy(undefined)
  }
  const download = async ({ fileId, filename, key, stem }: Reviewed) => {
    if (!fileId || !filename) return
    setBusy(key)
    try {
      const scope = { canvasId: canvas.id, projectId }
      const { data } = await Canvases.canvasFilesExport({ ...scope, requestBody: { file_ids: [fileId] } })
      const downloadId = data?.download_path.split('?')[0].split('/').pop()
      if (!downloadId) throw new Error('Missing download')
      const blob = await Canvases.canvasFilesDownload({ ...scope, downloadId })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      const suffix: Record<string, string> = {
        'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm', 'video/x-matroska': '.mkv',
        'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif',
      }
      const actual = stem + (suffix[blob.type.split(';')[0]] ?? '')
      setReview(list => list?.map(row => row.key === key ? { ...row, filename: actual } : row))
      link.download = actual
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    } catch {
      setReview(list => list?.map(row => row.fileId === fileId ? { ...row, filename: undefined } : row))
    } finally { setBusy(undefined) }
  }
  const formal = rows.filter(row => row.formal)
  return <Flex vertical gap="small" role="region" aria-label={t('原件交接')} style={{ overflowY: 'auto', overflowWrap: 'anywhere' }}>
    {review ? <section aria-label={t('核对原件')}>
      <Button disabled={!!busy} onClick={() => setReview(undefined)}>{t('返回选择')}</Button>
      <p>{t('扩展名按下载时的原件格式确定。')}</p>
      {review.map(row => <article key={row.key}>
        <div>{row.label}</div>
        {row.fileId && review.filter(other => other.fileId === row.fileId).length > 1 && <strong>{t('重复使用')}</strong>}
        {row.filename ? <Flex wrap align="center" gap="small">{row.filename}
          <Button size="small" disabled={!!busy} loading={busy === row.key} onClick={() => download(row)}>{t('下载原件')}</Button>
        </Flex> : <strong>{t('缺项')}</strong>}
      </article>)}
    </section> : <>
      <Button disabled={!chosen.length} loading={!!busy} onClick={prepare}>{t('核对原件')}</Button>
      {!!formal.length && group(t('全部正式原件'), formal)}
      {canvas.storyboard?.scenes?.map(scene => {
        const items = formal.filter(row => row.scene === scene)
        return !!items.length && <div key={scene.scene_id}>{group(scene.title, items)}</div>
      })}
      <Flex wrap gap="small">{[...new Set(formal.map(row => row.purpose))].map(purpose =>
        <div key={purpose}>{group(purpose, formal.filter(row => row.purpose === purpose))}</div>)}</Flex>
      {[...new Set(rows.map(row => row.shot))].map(shot => <article key={shot.id}>
        {group(shot.name || shot.id, formal.filter(row => row.shot === shot))}
        {rows.filter(row => row.shot === shot).map(row => <div key={row.key}>
          {group(row.label, [row])} · {row.fileId?.slice(0, 8) || t('缺项')}
        </div>)}
      </article>)}
    </>}
  </Flex>
}
